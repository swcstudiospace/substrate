/** The `zk` and `soon` sections of verification: what each may and may not do to `status`. Fake ledger and RPCs only. */
import { describe, expect, test } from "bun:test";
import { formatMemo, HOUR_MS, merkleRootHex, type Rpc, type TransactionMemo } from "@substrate/ledger";
import { DEVNET_GENESIS_HASH } from "./anchor.ts";
import { verifyEventRef, type AnchorVerifyPorts } from "./anchor-verify-deps.ts";
import { eventHash } from "./event.ts";
import type { AnchorRow, SoonAnchorRow, ZkAnchorRow } from "./greptime.ts";
import { PlaneBreaker } from "./planes/plane-kit.ts";
import { rowToEvent } from "./service/event-query.ts";
import type { SubstrateEvent } from "./types.ts";
import { ZK_PROOF_BYTES, zkPublicValues } from "./zk-proof.ts";

const H = Date.UTC(2026, 9, 20, 10);
const SIGNER = "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo";
const PROGRAM = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";
const SOON_GENESIS = "7n1t7w5w44YAJTWFqrGZmnw3mt4hFYYsEN4pXe5ncxPt";
const SIGNATURE = `5${"a".repeat(87)}`;

const base: Omit<SubstrateEvent, "hash"> = {
	id: "evt_witness",
	ts: new Date(H + 60_000).toISOString(),
	surface: "claude-code",
	session_id: "sess",
	graph_id: null,
	node_id: null,
	linear_identifier: null,
	step: null,
	repo: null,
	branch: null,
	actor: "agent",
	kind: "note",
	summary: "a note",
	payload: {},
	prev: null,
};
const EVENT: SubstrateEvent = { ...base, hash: eventHash(base) };
const ROOT = merkleRootHex([EVENT.hash]);
const MEMO = formatMemo({ periodStartMs: H, rootHex: ROOT, count: 1 });
const OTHER_MEMO = formatMemo({ periodStartMs: H, rootHex: "ab".repeat(32), count: 1 });

const transaction = (memo: string): TransactionMemo => ({ memo, payer: SIGNER, payerSigned: true, err: null, fee: 5000, slot: 9, blockTime: (H + 2 * HOUR_MS) / 1000 });
const rpcOf = (genesis: string, memo: string): Rpc => ({
	transactionMemo: async () => transaction(memo),
	getGenesisHash: async () => genesis,
	addressMemos: async () => [],
	balance: async () => 0,
});

const row: AnchorRow = {
	period_start: new Date(H).toISOString(),
	period_end: new Date(H + HOUR_MS).toISOString(),
	root: ROOT,
	event_count: 1,
	memo: MEMO,
	tx_sig: SIGNATURE,
	signer: SIGNER,
	cluster: "devnet",
	slot: 9,
	anchored_at: new Date(H + 2 * HOUR_MS).toISOString(),
	stale_hashes: null,
};

function ports(over: { devnetRow?: AnchorRow | null } & Partial<AnchorVerifyPorts> = {}): AnchorVerifyPorts {
	const { devnetRow = row, ...rest } = over;
	return {
		ledger: {
			eventsByIds: async () => [{ ...EVENT, ts: Date.parse(EVENT.ts), payload: "{}" }],
			cursorPosition: async (id: string) => ({ id, ingestedAt: H + 60_000 }),
			queryEvents: async () => [],
			hourLeaves: async () => [{ event_id: EVENT.id, ingested_at: H + 60_000, hash: EVENT.hash }],
			anchorForPeriod: async () => devnetRow,
		},
		rowToEvent,
		rpc: () => rpcOf(DEVNET_GENESIS_HASH, MEMO),
		solana: { pubkey: SIGNER, problem: null },
		operatorSurfaces: new Set<string>(),
		nowMs: () => H + 6 * HOUR_MS,
		...rest,
	};
}

const zkRow: ZkAnchorRow = {
	period_start: row.period_start,
	root: ROOT,
	event_count: 1,
	program_id: PROGRAM,
	proof: "07".repeat(ZK_PROOF_BYTES),
	prover: "sp1-6.10.0",
	tx_sig: "zksig",
	prove_ms: 1,
	proved_at: row.anchored_at,
};

function zk(stored: ZkAnchorRow | null, answer: "accepted" | "rejected" | "down") {
	const seen: Buffer[] = [];
	const port: NonNullable<AnchorVerifyPorts["zk"]> = {
		programId: PROGRAM,
		chain: () => ({
			simulate: async (_proof, values) => {
				seen.push(Buffer.from(values));
				if (answer === "down") throw new Error("fetch failed");
				return answer;
			},
		}),
		readRow: async () => stored,
		breaker: new PlaneBreaker(),
	};
	return { port, seen };
}

describe("zk section", () => {
	test("an accepted proof is verified against the chain memo's root and count", async () => {
		const { port, seen } = zk(zkRow, "accepted");
		const result = await verifyEventRef(ports({ zk: port }), EVENT.id);
		expect(result.status).toBe("anchored");
		expect("zk" in result && result.zk?.status).toBe("verified");
		expect(seen).toEqual([zkPublicValues(ROOT, 1)]);
	});

	test("a rejected proof, or a row proving another root, makes the result a mismatch", async () => {
		for (const { port } of [zk(zkRow, "rejected"), zk({ ...zkRow, root: "cd".repeat(32) }, "accepted")]) {
			const result = await verifyEventRef(ports({ zk: port }), EVENT.id);
			expect(result.status).toBe("mismatch");
			expect("zk" in result && result.zk?.status).toBe("mismatch");
		}
	});

	test("a rejected proof that was made for another program, or never sent, is only unverified", async () => {
		for (const stored of [{ ...zkRow, program_id: SIGNER }, { ...zkRow, tx_sig: "" }]) {
			const { port } = zk(stored, "rejected");
			const result = await verifyEventRef(ports({ zk: port }), EVENT.id);
			expect(result.status).toBe("anchored");
			expect("zk" in result && result.zk?.status).toBe("unverified");
		}
	});

	test("no proof yet is pending and an unreachable devnet is unverified; neither changes an anchored status", async () => {
		for (const [{ port }, expected] of [
			[zk(null, "accepted"), "pending"],
			[zk(zkRow, "down"), "unverified"],
		] as const) {
			const result = await verifyEventRef(ports({ zk: port }), EVENT.id);
			expect(result.status).toBe("anchored");
			expect("zk" in result && result.zk?.status).toBe(expected);
		}
	});
});

describe("soon witness", () => {
	const soonRow = (memo: string): SoonAnchorRow => ({ period_start: row.period_start, genesis: SOON_GENESIS, memo, tx_sig: SIGNATURE, signer: SIGNER, anchored_at: row.anchored_at });
	const soon = (memo: string, rpc: Rpc): NonNullable<AnchorVerifyPorts["soon"]> => ({
		genesis: SOON_GENESIS,
		problem: null,
		rpc: () => rpc,
		readRow: async () => soonRow(memo),
		breaker: new PlaneBreaker(),
	});

	test("an anchored SOON copy never upgrades an hour devnet has no anchor for", async () => {
		const result = await verifyEventRef(ports({ devnetRow: null, soon: soon(MEMO, rpcOf(SOON_GENESIS, MEMO)) }), EVENT.id);
		expect(result.status).toBe("unanchored");
		expect("soon" in result && result.soon).toMatchObject({ status: "anchored", trust: "operator-run" });
	});

	test("a SOON mismatch is reported and does not change an anchored devnet result", async () => {
		const result = await verifyEventRef(ports({ soon: soon(OTHER_MEMO, rpcOf(SOON_GENESIS, OTHER_MEMO)) }), EVENT.id);
		expect(result.status).toBe("anchored");
		expect("soon" in result && result.soon?.status).toBe("mismatch");
		expect(result.reasons.filter((reason) => reason.startsWith("soon: "))).toHaveLength(1);
	});

	test("another genesis than the pin, or a down chain, is only unverified", async () => {
		const down: Rpc = { ...rpcOf(SOON_GENESIS, MEMO), getGenesisHash: async () => Promise.reject(new Error("connection refused")) };
		for (const rpc of [rpcOf(DEVNET_GENESIS_HASH, MEMO), down]) {
			const result = await verifyEventRef(ports({ soon: soon(MEMO, rpc) }), EVENT.id);
			expect(result.status).toBe("anchored");
			expect("soon" in result && result.soon?.status).toBe("unverified");
		}
	});
});
