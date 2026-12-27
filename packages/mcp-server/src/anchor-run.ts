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
 * With `SUBSTRATE_NATS` not off the job also publishes one `fabric.ledger.anchor.*`
 * envelope per hour (XFD-66), straight to the plane: it holds no outbox, so an
 * envelope the broker did not take is logged and lost, and the anchors row stays
 * the record. An unreachable broker never stops an anchor.
 */
import { createEvmRpc, createRpc, execFileRunner, isClosed } from "@substrate/ledger";
import { ANCHOR_USAGE, UsageError, anchorPlaneOptions, parseAnchorArgs, runAnchorJob } from "./anchor.ts";
import type { AnchorCliOptions } from "./anchor.ts";
import { loadConfig } from "./config.ts";
import { EVM_RPC_TIMEOUT_MS, runEvmAnchorJob } from "./evm-anchor.ts";
import { GreptimeClient, INGEST_LAG_MS } from "./greptime.ts";
import { startNatsPlane } from "./planes/nats.ts";
import { PlaneBreaker } from "./planes/plane-kit.ts";
import { Substrate } from "./service.ts";

/** Devnet reads: one slow call each, three tries, room to breathe between. */
const RPC_TIMEOUT_MS = 15_000;
const RPC_ATTEMPTS = 3;
const RPC_BACKOFF_MS = 2_000;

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

const planeOptions = anchorPlaneOptions(config.fabricDataplane);
const plane = flags.dryRun === true ? null : await startNatsPlane(planeOptions).catch(() => null);
if (plane === null && planeOptions.mode !== "off" && flags.dryRun !== true) process.stderr.write("[anchor] NATS unreachable: anchoring without fabric events\n");

let result: Awaited<ReturnType<typeof runAnchorJob>>;
try {
	result = await runAnchorJob({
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
		...(plane !== null ? { publish: (subject, payload, dedupeKey) => plane.publish(subject, payload, { dedupeKey }) } : {}),
	});
} catch {
	await plane?.close().catch(() => undefined);
	process.stderr.write("[anchor] job failed before completing\n");
	process.exit(1);
}
await plane?.close().catch(() => undefined);
// Chain B (SUBSTRATE_EVM_ANCHOR) follows chain A's rows. Its outcome never changes the exit code.
const evm = config.evmAnchor;
if (evm !== null && flags.dryRun !== true) {
	try {
		if (evm.problem !== null) process.stderr.write(`[anchor-evm] not usable: ${evm.problem}\n`);
		else await runEvmAnchorJob({ ledger: greptime, rpc: createEvmRpc({ url: evm.rpcUrl, timeoutMs: EVM_RPC_TIMEOUT_MS }), runner: execFileRunner, config: evm, breaker: new PlaneBreaker() });
	} catch {
		process.stderr.write("[anchor-evm] job failed before completing\n");
	}
}
process.exit(result.code);
