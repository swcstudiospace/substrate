#!/usr/bin/env bun
/**
 * One-shot hourly anchor job entry point (`backfill-run.ts` precedent).
 *
 *   bun packages/mcp-server/src/anchor-run.ts [--period <hour>] [--dry-run]
 *
 * Builds the job's ports from `loadConfig()` and the `SOLANA_*` env and exits
 * with the job's code: 0 when every candidate anchored or was adopted (or
 * there was nothing to do), 1 otherwise. Missing config exits 2 with usage
 * and sends nothing — the keypair is only ever a path on a CLI argv. A
 * `SOLANA_RPC_URL` the devnet guard refuses exits 2 the same way.
 *
 * With `SUBSTRATE_EVM_ANCHOR` on, chain B runs after chain A. A chain B send or
 * read failure leaves the exit code alone; a configuration chain B refuses makes
 * a run that would otherwise exit 0 exit 1, after chain A has finished. With
 * `auto`, chain B is skipped with one `waiting:` line until an endpoint
 * answers; a genesis that no longer matches the pinned one is refused.
 *
 * With `SUBSTRATE_SOON_ANCHOR` on, the SOON witness runs last. Like chain B, a
 * refused configuration or genesis makes the run exit 1; a send or read failure
 * leaves the exit code alone.
 *
 * With `SUBSTRATE_NATS` not off the job also publishes one `fabric.ledger.anchor.*`
 * envelope per hour (XFD-66), straight to the plane: it holds no outbox, so an
 * envelope the broker did not take is logged and lost, and the anchors row stays
 * the record. An unreachable broker never stops an anchor.
 */
import { createEvmRpc, createRpc, execFileRunner, isClosed } from "@substrate/ledger";
import { ANCHOR_USAGE, UsageError, parseAnchorArgs, runAnchorJob, runOnAnchorPlane, startAnchorPlane } from "./anchor.ts";
import type { AnchorCliOptions } from "./anchor.ts";
import { loadConfig, readEvmAnchor } from "./config.ts";
import { EVM_RPC_TIMEOUT_MS, evmToggleWarning, preflightAutoEvm, runEvmAnchorJob, type EvmAnchorConfig } from "./evm-anchor.ts";
import { GreptimeClient, INGEST_LAG_MS } from "./greptime.ts";
import { startNatsPlane } from "./planes/nats.ts";
import { PlaneBreaker } from "./planes/plane-kit.ts";
import { Substrate } from "./service.ts";
import { runSoonAnchorJob } from "./soon-anchor.ts";

/** Devnet reads: one slow call each, three tries, room to breathe between. */
const RPC_TIMEOUT_MS = 15_000;
const RPC_ATTEMPTS = 3;
const RPC_BACKOFF_MS = 2_000;
/** The SOON chain is on loopback: a slow answer means it is down. */
const SOON_RPC_TIMEOUT_MS = 5_000;

function exitUsage(message: string): never {
	process.stderr.write(`${message}\n${ANCHOR_USAGE}`);
	process.exit(2);
}

let flags: AnchorCliOptions;
try {
	flags = parseAnchorArgs(process.argv.slice(2));
} catch (cause) {
	exitUsage(cause instanceof UsageError ? cause.message : String(cause));
}

const config = loadConfig();
if (!config.greptime) exitUsage("GREPTIME_URL is not set");
// Before any CLI or request: a refused URL (mainnet/testnet host, userinfo, non-http scheme) never anchors.
if (config.solana.problem) exitUsage(config.solana.problem);
const { rpcUrl, keypairPath, pubkey, cli } = config.solana;
if (!keypairPath || !pubkey) exitUsage("SOLANA_ANCHOR_KEYPAIR and SOLANA_ANCHOR_PUBKEY must be set");
if (flags.onlyPeriodMs !== undefined && !isClosed(flags.onlyPeriodMs, Date.now(), INGEST_LAG_MS)) {
	exitUsage("that hour is not closed yet");
}

const greptime = new GreptimeClient(config.greptime);
const substrate = new Substrate(config, { greptime });
const rpc = createRpc({ url: rpcUrl, timeoutMs: RPC_TIMEOUT_MS, attempts: RPC_ATTEMPTS, backoffMs: RPC_BACKOFF_MS });

const plane = await startAnchorPlane(config.fabricDataplane, flags.dryRun === true, startNatsPlane);
if (plane === null && config.fabricDataplane.nats !== "off" && flags.dryRun !== true) process.stderr.write("[anchor] NATS unreachable: anchoring without fabric events\n");

let result: Awaited<ReturnType<typeof runAnchorJob>>;
try {
	result = await runOnAnchorPlane(plane, (publish) =>
		runAnchorJob({
			greptime,
			substrate,
			runner: execFileRunner,
			rpc,
			env: { rpcUrl, keypairPath, pubkey, cli },
			options: flags,
			// C12: after a fresh anchor lands, export the governed-memory capsule and ledger its note.
			onAnchored: async () => {
				await substrate.exportMemoryCapsule();
			},
			...(publish !== undefined ? { publish } : {}),
		}),
	);
} catch {
	process.stderr.write("[anchor] job failed before completing\n");
	process.exit(1);
}
// Chain B (SUBSTRATE_EVM_ANCHOR) follows chain A's rows. A refused configuration fails the run once chain A is done, so the
// unit does not stay green while chain B silently never sends; a send or read failure does not (the next run retries it).
const toggleWarning = evmToggleWarning(process.env.SUBSTRATE_EVM_ANCHOR);
if (toggleWarning !== null) process.stderr.write(`[anchor-evm] ${toggleWarning}\n`);
let exitCode: number = result.code;
// At quorum 1 the boot view hides `auto` before a genesis is pinned; this job is what pins it.
const evm = config.evmAnchor ?? readEvmAnchor(process.env);
if (evm !== null && flags.dryRun !== true) {
	try {
		if (evm.problem !== null) {
			process.stderr.write(`[anchor-evm] not usable: ${evm.problem}\n`);
			exitCode ||= 1;
		} else {
			let usable: EvmAnchorConfig | null = evm;
			if (evm.auto !== undefined) {
				const preflight = await preflightAutoEvm(evm);
				usable = preflight.state === "ready" ? preflight.config : null;
				if (preflight.state === "waiting") process.stderr.write(`[anchor-evm] waiting: ${preflight.reason}\n`);
				if (preflight.state === "refused") {
					process.stderr.write(`[anchor-evm] ${evm.network} ${preflight.reason}\n`);
					exitCode ||= 1;
				}
			}
			if (usable !== null) {
				const chainB = await runEvmAnchorJob({ ledger: greptime, rpc: createEvmRpc({ url: usable.rpcUrl, timeoutMs: EVM_RPC_TIMEOUT_MS }), runner: execFileRunner, config: usable, breaker: new PlaneBreaker() });
				if (chainB.refused) exitCode ||= 1;
			}
		}
	} catch {
		process.stderr.write("[anchor-evm] job failed before completing\n");
	}
}
// The SOON witness (SUBSTRATE_SOON_ANCHOR) mirrors chain A's rows onto our own chain.
const soon = config.soonAnchor;
if (soon !== null && flags.dryRun !== true) {
	try {
		if (soon.problem !== null) {
			process.stderr.write(`[anchor-soon] not usable: ${soon.problem}\n`);
			exitCode ||= 1;
		} else {
			const mirrored = await runSoonAnchorJob({
				ledger: greptime,
				rpc: createRpc({ url: soon.rpcUrl, timeoutMs: SOON_RPC_TIMEOUT_MS, attempts: 2, backoffMs: 500 }),
				runner: execFileRunner,
				config: soon,
				env: { cli, keypairPath, pubkey },
			});
			if (mirrored.refused) exitCode ||= 1;
		}
	} catch {
		process.stderr.write("[anchor-soon] job failed before completing\n");
	}
}
process.exit(exitCode);
