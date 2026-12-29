#!/usr/bin/env bun
/**
 * The hourly zk proof job (`substrate-zk.service`):
 *
 *   bun packages/mcp-server/src/zk-proof-run.ts
 *
 * One hour per run: the newest hour anchored in the last 72 hours that has no `anchors_zk` row, or one whose proof was
 * never sent. It reads the hour's leaves, refuses them unless they reproduce the anchored root and count, runs the
 * `ledger-root-zk` prover on this host (the leaves never leave it), stores the proof, sends it to the verifier program on
 * devnet and stores the signature. Exit 0 when a proof was verified or there was nothing to do, 1 on a failure, 2 on a
 * configuration that cannot run. With SUBSTRATE_ZK_PROOF off it does nothing and exits 0.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { hourIso, merkleRootHex } from "@substrate/ledger";
import { z } from "zod";
import { loadConfig } from "./config.ts";
import { GreptimeClient, type AnchorRow, type ZkAnchorRow } from "./greptime.ts";
import { redact } from "./redact.ts";
import { assertZkCluster, createZkChain, decodeZkProof, ZK_PROOF_BYTES, ZK_PROVER, zkPublicValues, type ZkChain } from "./zk-proof.ts";

const LOOKBACK_MS = 72 * 3_600_000;

export interface ZkProveInput {
	hour: string;
	count: number;
	root: string;
	leaves: string[];
}

export interface ZkProveOutput {
	proof: Buffer;
	publicValues: Buffer;
	proveMs: number;
}

export interface ZkJobDeps {
	ledger: Pick<GreptimeClient, "ensureZkAnchorsTable" | "anchorsBetween" | "zkAnchorsBetween" | "insertZkAnchor" | "hourLeaves">;
	chain: Pick<ZkChain, "getGenesisHash" | "send">;
	prove(input: ZkProveInput): Promise<ZkProveOutput>;
	programId: string;
	keypairJson: string;
	clock?: () => number;
}

function note(message: string): void {
	process.stderr.write(`[anchor-zk] ${redact(message).slice(0, 300)}\n`);
}

/** Proves (or re-sends the stored proof of) at most one hour. Returns the exit code; a failure throws. */
export async function runZkProofJob(deps: ZkJobDeps): Promise<number> {
	const { ledger, chain, programId } = deps;
	const clock = deps.clock ?? Date.now;
	const now = clock();
	await ledger.ensureZkAnchorsTable();
	const stored = new Map((await ledger.zkAnchorsBetween(now - LOOKBACK_MS, now)).map((row) => [row.period_start, row]));
	const todo = (await ledger.anchorsBetween(now - LOOKBACK_MS, now)).filter((anchor) => (stored.get(anchor.period_start)?.tx_sig ?? "") === "").reverse();
	let skipped = false;
	for (const anchor of todo) {
		let row = reusable(stored.get(anchor.period_start), anchor, programId);
		// A stored proof that does not decode is proved again: resending it could never succeed.
		let proof = row === null ? null : decodeZkProof(row.proof);
		if (row === null || proof === null) {
			const leaves = (await ledger.hourLeaves(Date.parse(anchor.period_start))).map((leaf) => leaf.hash);
			if (leaves.length === 0 || leaves.length !== anchor.event_count || merkleRootHex(leaves) !== anchor.root) {
				note(`${anchor.period_start} skipped: the ledger's leaves no longer reproduce the anchored root and count`);
				skipped = true;
				continue;
			}
			const hour = hourIso(Date.parse(anchor.period_start));
			const proved = await deps.prove({ hour, count: anchor.event_count, root: anchor.root, leaves });
			if (!proved.publicValues.equals(zkPublicValues(anchor.root, anchor.event_count))) throw new Error(`the prover's public values for ${hour} are not the anchored root and count`);
			if (proved.proof.length !== ZK_PROOF_BYTES) throw new Error(`the prover's proof for ${hour} is ${proved.proof.length} bytes, not ${ZK_PROOF_BYTES}`);
			proof = proved.proof;
			row = {
				period_start: anchor.period_start,
				root: anchor.root,
				event_count: anchor.event_count,
				program_id: programId,
				proof: proved.proof.toString("hex"),
				prover: ZK_PROVER,
				tx_sig: "",
				prove_ms: proved.proveMs,
				proved_at: new Date(clock()).toISOString(),
			};
			// Before the send: a failed send must not cost another proof.
			await ledger.insertZkAnchor(row);
		}
		await assertZkCluster(chain);
		const signature = await chain.send(proof, zkPublicValues(row.root, row.event_count), deps.keypairJson);
		await ledger.insertZkAnchor({ ...row, tx_sig: signature });
		process.stdout.write(`[anchor-zk] ${row.period_start} verified ${signature}\n`);
		return 0;
	}
	return skipped ? 1 : 0;
}

/** A stored, unsent proof of exactly the anchored root and count, made for this verifier program. */
function reusable(row: ZkAnchorRow | undefined, anchor: AnchorRow, programId: string): ZkAnchorRow | null {
	return row !== undefined && row.program_id === programId && row.root === anchor.root && row.event_count === anchor.event_count ? row : null;
}

const hexBytes = z
	.string()
	.regex(/^(0x)?(?:[0-9a-fA-F]{2})+$/)
	.transform((text) => Buffer.from(text.startsWith("0x") ? text.slice(2) : text, "hex"));
const proverOutput = z.object({ proof: hexBytes, public_values: hexBytes, prove_ms: z.number().int().nonnegative() });

/** `ledger-root-zk prove <hour.json> <out.json>`, on this CPU only, without the store credentials in its environment. */
async function runProver(binary: string, input: ZkProveInput): Promise<ZkProveOutput> {
	// TMPDIR points into the prover's home, which may not hold it yet.
	await mkdir(tmpdir(), { recursive: true });
	const scratch = await mkdtemp(join(tmpdir(), "ledger-zk-"));
	try {
		const hourFile = join(scratch, "hour.json");
		const outFile = join(scratch, "proof.json");
		await writeFile(hourFile, JSON.stringify(input));
		const passed = Object.entries(process.env).filter(([name, value]) => value !== undefined && /^(PATH|HOME|TMPDIR|RUST_LOG|RAYON_NUM_THREADS|SP1_.*)$/.test(name)) as [string, string][];
		// Never the network prover: the leaves stay on this host.
		const child = Bun.spawn([binary, "prove", hourFile, outFile], { env: { ...Object.fromEntries(passed), SP1_PROVER: "cpu" }, stdout: "inherit", stderr: "inherit" });
		const code = await child.exited;
		if (code !== 0) throw new Error(`the prover exited ${code} for ${input.hour}`);
		const output = proverOutput.parse(JSON.parse(await readFile(outFile, "utf8")));
		return { proof: output.proof, publicValues: output.public_values, proveMs: output.prove_ms };
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
}

async function main(): Promise<number> {
	const config = loadConfig();
	const zk = config.zkProof;
	if (zk === null) return 0;
	const { rpcUrl, keypairPath, pubkey, problem } = config.solana;
	const usage = (message: string): number => {
		note(`not usable: ${message}`);
		return 2;
	};
	if (!config.greptime) return usage("GREPTIME_URL is not set");
	if (problem !== null) return usage(problem);
	if (!keypairPath || !pubkey) return usage("SOLANA_ANCHOR_KEYPAIR and SOLANA_ANCHOR_PUBKEY must be set");
	if (zk.programId === null) return usage(zk.problem ?? "SUBSTRATE_ZK_PROGRAM_ID is unset");
	const { prover, programId } = zk;
	if (prover === null || !isAbsolute(prover)) return usage("SUBSTRATE_ZK_PROVER must be the absolute path of the ledger-root-zk binary");
	try {
		return await runZkProofJob({
			ledger: new GreptimeClient(config.greptime),
			chain: createZkChain({ rpcUrl, programId, payer: pubkey }),
			prove: (input) => runProver(prover, input),
			programId,
			keypairJson: await readFile(keypairPath, "utf8"),
		});
	} catch (cause) {
		note(cause instanceof Error ? cause.message : String(cause));
		return 1;
	}
}

if (import.meta.main) process.exit(await main());
