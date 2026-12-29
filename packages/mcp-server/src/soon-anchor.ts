/**
 * The SOON witness (SUBSTRATE_SOON_ANCHOR): each hour's devnet anchor memo, byte for byte, sent again to the private SOON
 * testnet by the same key, one `anchors_soon` row per (genesis, hour). We run that chain's only validator and hold its
 * keys, so it is a second copy that survives a devnet outage or reset, never third-party evidence: it counts toward no
 * quorum. A resend after a crash only duplicates a memo on our own chain, so nothing is adopted.
 */
import { AMOUNT_ZERO, parseSignature, transferMemoArgv, type Rpc, type Runner } from "@substrate/ledger";
import type { SoonAnchorConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { redact } from "./redact.ts";

const LOOKBACK_MS = 7 * 24 * 3_600_000;
const MAX_HOURS_PER_RUN = 24;
const MIN_BALANCE_LAMPORTS = 1_000_000_000;
const AIRDROP_SOL = "5";

export interface SoonJobDeps {
	ledger: Pick<GreptimeClient, "ensureSoonAnchorsTable" | "anchorsBetween" | "soonAnchorsBetween" | "insertSoonAnchor">;
	rpc: Pick<Rpc, "getGenesisHash" | "balance">;
	runner: Runner;
	config: SoonAnchorConfig;
	env: { cli: string; keypairPath: string; pubkey: string };
	clock?: () => number;
}

export interface SoonJobResult {
	anchored: number;
	failed: number;
	/** Set when the configuration or the chain's genesis does not let the job send: no later run gets past it. */
	refused?: true;
}

function note(message: string): void {
	process.stderr.write(`[anchor-soon] ${redact(message).slice(0, 300)}\n`);
}

/** Mirrors the devnet anchors of the last seven days that SOON lacks or holds an older memo for. Never throws; a failure stops the run. */
export async function runSoonAnchorJob(deps: SoonJobDeps): Promise<SoonJobResult> {
	const { ledger, rpc, runner, config, env } = deps;
	const clock = deps.clock ?? Date.now;
	const result: SoonJobResult = { anchored: 0, failed: 0 };
	if (config.problem !== null) {
		note(`not usable: ${config.problem}`);
		return { ...result, failed: 1, refused: true };
	}
	try {
		if ((await rpc.getGenesisHash()) !== config.genesis) {
			note("the genesis hash is not SUBSTRATE_SOON_GENESIS (wrong or reset chain); nothing was sent");
			return { ...result, failed: 1, refused: true };
		}
		await ledger.ensureSoonAnchorsTable();
		const now = clock();
		const sent = new Map((await ledger.soonAnchorsBetween(now - LOOKBACK_MS, now, config.genesis)).map((row) => [row.period_start, row.memo]));
		// A memo that differs from the devnet row's is a re-anchored hour: it is sent again.
		const todo = (await ledger.anchorsBetween(now - LOOKBACK_MS, now)).filter((hour) => sent.get(hour.period_start) !== hour.memo).slice(0, MAX_HOURS_PER_RUN);
		if (todo.length === 0) return result;
		if ((await rpc.balance(env.pubkey)) < MIN_BALANCE_LAMPORTS) {
			// The faucet of our own chain. A refusal is not fatal: the balance may still pay the fees.
			const airdrop = await runner([env.cli, "airdrop", AIRDROP_SOL, env.pubkey, "--url", config.rpcUrl]);
			if (airdrop.code !== 0) note(`airdrop failed: ${airdrop.stderr}`);
		}
		for (const hour of todo) {
			const run = await runner(transferMemoArgv({ cli: env.cli, pubkey: env.pubkey, memo: hour.memo, rpcUrl: config.rpcUrl, keypairPath: env.keypairPath, amountSol: AMOUNT_ZERO }));
			if (run.code !== 0) throw new Error(`send for ${hour.period_start} failed: ${run.stderr}`);
			const signature = parseSignature(run.stdout);
			await ledger.insertSoonAnchor({ period_start: hour.period_start, genesis: config.genesis, memo: hour.memo, tx_sig: signature, signer: env.pubkey, anchored_at: new Date(clock()).toISOString() });
			result.anchored += 1;
			process.stdout.write(`[anchor-soon] ${hour.period_start} anchored ${signature}\n`);
		}
	} catch (cause) {
		result.failed += 1;
		note(cause instanceof Error ? cause.message : String(cause));
	}
	return result;
}
