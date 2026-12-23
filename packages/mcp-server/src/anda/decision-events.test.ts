import { describe, expect, test } from "bun:test";
import type { TransactionMemo } from "@substrate/ledger";
import { type DecisionEnvelope, type DecisionReadBack, decisionEnvelope } from "./decision-events.ts";
import { type DecisionOutcome, type LedgerDeps, type LedgerLink, decideAndLedger } from "./ledger-decision.ts";
import { SubmitUnknownError } from "./ledger-submit.ts";

const SIG = `${"5".repeat(87)}k`;
const SIGNER = "4Nd1mBQtrMJVYVfKf2PJy9NZUZdTAsp7D4xWLs4gDB4T";
const input = { space: "sub-muse", subject: "m1", score: 0.9, threshold: 0.5, payload: "p" };

/** A fake chain: what was submitted is what it reads back, changed by `alter`. */
function chain(options: { submit?: () => Promise<string>; alter?: Partial<TransactionMemo> | null; unreadable?: boolean; rpcUrl?: string; prior?: LedgerLink; seen?: () => Promise<LedgerLink | null> } = {}) {
	const submitted: string[] = [];
	let reads = 0;
	const deps: LedgerDeps = {
		rpcUrl: options.rpcUrl ?? "https://api.devnet.solana.com",
		now: () => 0,
		seen: options.seen ?? (async () => options.prior ?? null),
		record: async () => {},
		submit: async (memo) => {
			submitted.push(memo);
			return options.submit === undefined ? SIG : options.submit();
		},
	};
	const readBack: DecisionReadBack = {
		signer: SIGNER,
		transactionMemo: async () => {
			reads += 1;
			if (options.unreadable === true) throw new Error("https://rpc.example/key said no");
			if (options.alter === null) return null;
			return { memo: submitted[0] ?? null, payer: SIGNER, payerSigned: true, err: null, fee: 5000, slot: 1, blockTime: 1, program: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", ...options.alter } as TransactionMemo;
		},
	};
	return { deps, readBack, submitted, reads: () => reads };
}

async function settle(options: Parameters<typeof chain>[0] = {}, over: Partial<typeof input> = {}): Promise<{ envelope: DecisionEnvelope | null; outcome: DecisionOutcome; submits: number; reads: number }> {
	const c = chain(options);
	const outcome = await decideAndLedger({ ...input, ...over }, c.deps);
	return { envelope: await decisionEnvelope(outcome, c.readBack), outcome, submits: c.submitted.length, reads: c.reads() };
}

describe("decision envelopes (XFD-69)", () => {
	test("a ledgered decision is announced with its id and signature once the read-back confirms the memo", async () => {
		const { envelope, outcome, submits } = await settle();
		expect(envelope).toEqual({ subject: "fabric.anda.decision.ledgered", payload: { decision_id: outcome.idempotencyKey, tx_sig: SIG }, dedupeKey: `decision:${outcome.idempotencyKey}` });
		expect(submits).toBe(1);
	});
	test("another memo, another signer, an unsigned payer or a failed transaction is a mismatch, and the signature is kept", async () => {
		for (const alter of [{ memo: "anda:v1:other" }, { payer: "someone" }, { payerSigned: false }, { err: { code: 1 } }]) {
			const { envelope, submits } = await settle({ alter });
			expect(envelope).toMatchObject({ subject: "fabric.anda.decision.failed", payload: { tx_sig: SIG, reason: "read-back-mismatch" } });
			expect(submits).toBe(1);
		}
	});
	test("a null signer never confirms a read-back, even with a matching memo", async () => {
		const c = chain();
		const outcome: DecisionOutcome = { state: "ledgered", idempotencyKey: "k", payloadDigest: "d", txRef: SIG, memo: "anda:v1:d", statePath: ["idle", "loading", "ledgered"] };
		expect(await decisionEnvelope(outcome, { signer: null, transactionMemo: async () => ({ memo: "anda:v1:d", payer: "anyone", payerSigned: true, err: null, fee: 5000, slot: 1, blockTime: 1 }) })).toMatchObject({ subject: "fabric.anda.decision.failed", payload: { reason: "read-back-mismatch" } });
	});
	test("a read-back that throws or does not know the signature is unreadable, never confirmed, and nothing is sent again", async () => {
		for (const options of [{ unreadable: true }, { alter: null }]) {
			const { envelope, submits, reads } = await settle(options);
			expect(envelope?.payload).toMatchObject({ tx_sig: SIG, reason: "read-back-unreadable" });
			expect([submits, reads]).toEqual([1, 1]);
			expect(JSON.stringify(envelope)).not.toContain("rpc.example");
		}
	});
	test("a failed send, a send whose outcome is unknown, a failed lookup and a refused URL each have their own reason", async () => {
		const cases = [
			[{ submit: async () => { throw new Error("exit 1"); } }, "send-failed", 1],
			[{ submit: async () => { throw new SubmitUnknownError("timed out"); } }, "outcome-unknown", 1],
			[{ seen: async () => { throw new Error("store down"); } }, "lookup-failed", 0],
			[{ rpcUrl: "https://api.mainnet-beta.solana.com" }, "refused", 0],
		] as const;
		for (const [options, reason, sends] of cases) {
			const { envelope, submits, reads } = await settle(options);
			expect(envelope).toMatchObject({ subject: "fabric.anda.decision.failed", payload: { tx_sig: null, reason } });
			expect([submits, reads]).toEqual([sends, 0]);
		}
	});
	test("an error outcome that landed a transaction and lost its link is judged by read-back, not dropped", async () => {
		const c = chain();
		const outcome: DecisionOutcome = { state: "error", idempotencyKey: "k", payloadDigest: "d", txRef: SIG, memo: "anda:v1:d", statePath: ["idle", "loading", "degraded"], reason: "link_persist_failed" };
		expect(await decisionEnvelope(outcome, c.readBack)).toMatchObject({ subject: "fabric.anda.decision.failed", payload: { tx_sig: SIG, reason: "read-back-mismatch" } });
	});
	test("a reason merely containing link_persist_failed is refused, not judged by read-back", async () => {
		const c = chain();
		const outcome: DecisionOutcome = { state: "error", idempotencyKey: "k", payloadDigest: "d", txRef: SIG, memo: "anda:v1:d", statePath: ["idle", "loading", "degraded"], reason: "x_link_persist_failed_y" };
		expect(await decisionEnvelope(outcome, c.readBack)).toMatchObject({ subject: "fabric.anda.decision.failed", payload: { tx_sig: SIG, reason: "refused" } });
		expect(c.reads()).toBe(0);
	});
	test("a ledger-unknown with a known signature that read-back confirms is ledgered, never outcome-unknown", async () => {
		const c = chain();
		const outcome: DecisionOutcome = { state: "ledger-unknown", idempotencyKey: "k", payloadDigest: "d", txRef: SIG, memo: "anda:v1:d", statePath: ["idle", "loading", "degraded"] };
		const rb: DecisionReadBack = { signer: SIGNER, transactionMemo: async () => ({ memo: "anda:v1:d", payer: SIGNER, payerSigned: true, err: null, fee: 5000, slot: 1, blockTime: 1, program: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr" }) };
		expect(await decisionEnvelope(outcome, rb)).toMatchObject({ subject: "fabric.anda.decision.ledgered", payload: { tx_sig: SIG } });
		const noFee: DecisionReadBack = { signer: SIGNER, transactionMemo: async () => ({ memo: "anda:v1:d", payer: SIGNER, payerSigned: true, err: null, fee: null, slot: 1, blockTime: 1, program: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr" }) };
		expect(await decisionEnvelope(outcome, noFee)).toMatchObject({ subject: "fabric.anda.decision.failed", payload: { reason: "read-back-mismatch" } });
	});
	test("a decision below its threshold and a replay publish nothing", async () => {
		expect((await settle({}, { score: 0.1 })).envelope).toBeNull();
		const prior: LedgerLink = { idempotencyKey: "k", payloadDigest: "d", memo: "m", txRef: SIG, at: "2026-12-22T00:00:00.000Z" };
		expect(await settle({ prior })).toMatchObject({ envelope: null, submits: 0, reads: 0 });
	});
});
