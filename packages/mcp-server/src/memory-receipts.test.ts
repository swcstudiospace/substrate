import { describe, expect, test } from "bun:test";
import { merkleProofHex, merkleRootHex } from "@substrate/ledger";
import { sha256Hex } from "./event.ts";
import {
	recordAcceptedReceipt,
	verifyReceipt,
	type MemoryReceipt,
	type MemoryReceiptStore,
	type MemoryReceiptWiring,
	type ReceiptAnchors,
	type ReceiptChain,
	type ReceiptChainEntry,
	type ReceiptCommitment,
} from "./memory-receipts.ts";
import type { MemoryEntry, MemoryWriteResult } from "./types.ts";

const LEAVES = [0, 1, 2, 3].map((i) => sha256Hex(`ledger-leaf-${i}`));
const EVENT = LEAVES[2] as string;
const OTHER_EVENT = LEAVES[1] as string;
const PERIOD = "2026-09-30T01:00:00.000Z";
const KEY = "write-key-1";
const BANK = "sub-claude";

/** A chain holding one write under (bank, key) with the given hash and anchor period. */
function chainHolding(entry: ReceiptChainEntry, bank = BANK, key = KEY): ReceiptChain {
	return {
		async entryFor(b, k) {
			return b === bank && k === key ? entry : null;
		},
	};
}

/** Anchors that hold one commitment for `EVENT` in `PERIOD`, and nothing else. */
function anchorsHolding(commitment: ReceiptCommitment | null): ReceiptAnchors {
	return {
		async commitmentFor(eventHash, period) {
			return eventHash === EVENT && period === PERIOD ? commitment : null;
		},
	};
}

/** The commitment a real four-leaf hourly root gives for `EVENT` (index 2). */
function realCommitment(): ReceiptCommitment {
	return { rootHex: merkleRootHex(LEAVES), count: LEAVES.length, proof: merkleProofHex(LEAVES, 2) };
}

function unanchoredReceipt(overrides: Partial<MemoryReceipt> = {}): MemoryReceipt {
	return { event_hash: EVENT, bank: BANK, dedupe_key: KEY, anchor_period: null, ...overrides };
}

function anchoredReceipt(overrides: Partial<MemoryReceipt> = {}): MemoryReceipt {
	return { event_hash: EVENT, bank: BANK, dedupe_key: KEY, anchor_period: PERIOD, ...overrides };
}

describe("verifyReceipt", () => {
	test("a valid unanchored receipt verifies against the chain", async () => {
		const verdict = await verifyReceipt(unanchoredReceipt(), {
			chain: chainHolding({ event_hash: EVENT, anchor_period: null }),
			anchors: anchorsHolding(null),
		});
		expect(verdict).toEqual({ ok: true });
	});

	test("a valid anchored receipt verifies against its Merkle root", async () => {
		const verdict = await verifyReceipt(anchoredReceipt(), {
			chain: chainHolding({ event_hash: EVENT, anchor_period: PERIOD }),
			anchors: anchorsHolding(realCommitment()),
		});
		expect(verdict).toEqual({ ok: true });
	});

	test.each([
		["event_hash", { event_hash: OTHER_EVENT }, "hash-mismatch"],
		["bank", { bank: "sub-other" }, "chain-broken"],
		["dedupe_key", { dedupe_key: "write-key-2" }, "chain-broken"],
		["anchor_period (unanchored to anchored)", { anchor_period: PERIOD }, "proof-invalid"],
	] as const)("altering %s on an unanchored receipt fails with %s", async (_field, overrides, reason) => {
		const verdict = await verifyReceipt(unanchoredReceipt(overrides), {
			chain: chainHolding({ event_hash: EVENT, anchor_period: null }),
			anchors: anchorsHolding(null),
		});
		expect(verdict).toEqual({ ok: false, reason });
	});

	test.each([
		["event_hash", { event_hash: OTHER_EVENT }, "hash-mismatch"],
		["bank", { bank: "sub-other" }, "chain-broken"],
		["dedupe_key", { dedupe_key: "write-key-2" }, "chain-broken"],
		["anchor_period (changed)", { anchor_period: "2026-09-30T02:00:00.000Z" }, "proof-invalid"],
		["anchor_period (dropped)", { anchor_period: null }, "proof-invalid"],
	] as const)("altering %s on an anchored receipt fails with %s", async (_field, overrides, reason) => {
		const verdict = await verifyReceipt(anchoredReceipt(overrides), {
			chain: chainHolding({ event_hash: EVENT, anchor_period: PERIOD }),
			anchors: anchorsHolding(realCommitment()),
		});
		expect(verdict).toEqual({ ok: false, reason });
	});

	test("an anchored receipt whose root does not hold the event is proof-invalid", async () => {
		const wrongRoot = merkleRootHex([LEAVES[0] as string, LEAVES[1] as string, LEAVES[3] as string, LEAVES[3] as string]);
		const verdict = await verifyReceipt(anchoredReceipt(), {
			chain: chainHolding({ event_hash: EVENT, anchor_period: PERIOD }),
			anchors: anchorsHolding({ ...realCommitment(), rootHex: wrongRoot }),
		});
		expect(verdict).toEqual({ ok: false, reason: "proof-invalid" });
	});

	test("an anchored receipt whose commitment count differs from the proof size is proof-invalid", async () => {
		const verdict = await verifyReceipt(anchoredReceipt(), {
			chain: chainHolding({ event_hash: EVENT, anchor_period: PERIOD }),
			anchors: anchorsHolding({ ...realCommitment(), count: LEAVES.length + 1 }),
		});
		expect(verdict).toEqual({ ok: false, reason: "proof-invalid" });
	});
});

/** An in-memory receipt store that keeps the first row under (bank, dedupe_key), as `ON CONFLICT DO NOTHING` does. */
class ReceiptStoreFake implements MemoryReceiptStore {
	readonly rows = new Map<string, MemoryReceipt>();
	finds = 0;
	inserts = 0;

	async find(bank: string, dedupeKey: string): Promise<MemoryReceipt | null> {
		this.finds += 1;
		return this.rows.get(`${bank}\u0000${dedupeKey}`) ?? null;
	}

	async insert(receipt: MemoryReceipt): Promise<void> {
		this.inserts += 1;
		const key = `${receipt.bank}\u0000${receipt.dedupe_key}`;
		if (!this.rows.has(key)) this.rows.set(key, receipt);
	}
}

function wiring(store: MemoryReceiptStore, enabled = true, deadlineMs?: number): MemoryReceiptWiring {
	return { enabled, store, bankFor: (writer) => `sub-${writer}`, ...(deadlineMs === undefined ? {} : { deadlineMs }) };
}

/** An accepted, verified reply as the gate returns it, for the entry hashed to `entryHash`. */
function accepted(entryHash = EVENT, key = KEY, writer = "claude"): MemoryWriteResult {
	return {
		outcome: "accepted",
		reason: "",
		remedy: "",
		verified_persisted: true,
		idempotency_key: key,
		writer,
		entry: { entry_hash: entryHash } as MemoryEntry,
	};
}

describe("recordAcceptedReceipt", () => {
	test("with the flag off the write path makes zero receipt-store calls", async () => {
		const store = new ReceiptStoreFake();
		const outcome = await recordAcceptedReceipt(wiring(store, false), accepted());
		expect(outcome).toBe("off");
		expect(store.finds + store.inserts).toBe(0);
		expect(await recordAcceptedReceipt(undefined, accepted())).toBe("off");
	});

	test("a write that is not accepted and verified is not receipted", async () => {
		const store = new ReceiptStoreFake();
		const { entry: _accepted, ...notAccepted } = accepted();
		const refused: MemoryWriteResult = { ...notAccepted, outcome: "denied", verified_persisted: false };
		expect(await recordAcceptedReceipt(wiring(store), refused)).toBe("skipped");
		expect(store.finds + store.inserts).toBe(0);
	});

	test("a repeated write with the same dedupe_key records one receipt", async () => {
		const store = new ReceiptStoreFake();
		const first = await recordAcceptedReceipt(wiring(store), accepted());
		const second = await recordAcceptedReceipt(wiring(store), accepted());
		expect(first).toBe("recorded");
		expect(second).toBe("already-recorded");
		expect(store.rows.size).toBe(1);
		expect(store.inserts).toBe(1);
		expect([...store.rows.values()][0]).toEqual({ event_hash: EVENT, bank: "sub-claude", dedupe_key: KEY, anchor_period: null });
	});

	test("a receipt store that fails does not throw: the outcome is failed", async () => {
		const failing: MemoryReceiptStore = {
			async find() {
				throw new Error("connection refused");
			},
			async insert() {
				throw new Error("connection refused");
			},
		};
		expect(await recordAcceptedReceipt(wiring(failing), accepted())).toBe("failed");
	});

	test("a receipt store that never answers is cut off at the deadline and does not hang the write", async () => {
		const hanging: MemoryReceiptStore = {
			find: () => Promise.withResolvers<MemoryReceipt | null>().promise,
			insert: () => Promise.withResolvers<void>().promise,
		};
		expect(await recordAcceptedReceipt(wiring(hanging, true, 5), accepted())).toBe("failed");
	});

	test("a receipt insert that hangs is cut off at the deadline and does not hang the write", async () => {
		const hangingInsert: MemoryReceiptStore = {
			find: async () => null,
			insert: () => Promise.withResolvers<void>().promise,
		};
		expect(await recordAcceptedReceipt(wiring(hangingInsert, true, 5), accepted())).toBe("failed");
	});
});
