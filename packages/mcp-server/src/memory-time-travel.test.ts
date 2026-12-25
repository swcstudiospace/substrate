/**
 * MF20: `as_of` recall is a cut of the receipt log. Every port is an injected fake; no store, no network, no clock but `now`.
 */
import { describe, expect, test } from "bun:test";
import { answerMemoryRecall, recallAsOf, type AsOfCandidate, type AsOfDeps } from "./memory-time-travel.ts";
import type { LoggedReceipt } from "./memory-receipts-store.ts";
import type { MemoryCaller } from "./memory-policy.ts";

const CALLER: MemoryCaller = { surface: "cursor", repo: null };
const NOW_MS = Date.UTC(2026, 0, 2);

function at(hour: number, minute = 0): string {
	return new Date(Date.UTC(2026, 0, 1, hour, minute)).toISOString();
}

function hashOf(n: number): string {
	return n.toString(16).padStart(64, "0");
}

function receipt(overrides: Partial<LoggedReceipt> & { n: number; entry: string; recordedAt: string }): LoggedReceipt {
	const { n, entry, recordedAt, ...rest } = overrides;
	return {
		bank: "cursor",
		dedupe_key: `key-${n}`,
		event_hash: hashOf(n),
		anchor_period: null,
		recorded_at: recordedAt,
		entry_id: entry,
		entry_hash: hashOf(n),
		...rest,
	};
}

function candidate(id: string, overrides: Partial<AsOfCandidate> = {}): AsOfCandidate {
	return { plane: "index", id, text: `text of ${id}`, scope: "global", repo: null, supersession: { state: "none" }, ...overrides };
}

interface Fixture {
	log: LoggedReceipt[];
	candidates: AsOfCandidate[];
	/** The ledger digest per entry id; an entry not listed recomputes. */
	digests?: Record<string, boolean | null>;
}

function portsOf(fixture: Fixture, overrides: Partial<AsOfDeps> = {}): AsOfDeps {
	return {
		enabled: true,
		readReceiptLog: async () => fixture.log,
		searchCandidates: async () => fixture.candidates,
		ledgerDigest: async (entryId) => (fixture.digests !== undefined && entryId in fixture.digests ? (fixture.digests[entryId] ?? null) : true),
		now: () => NOW_MS,
		timeoutMs: 1_000,
		...overrides,
	};
}

describe("answerMemoryRecall flag and absence (MF20)", () => {
	test("as_of absent: the answer is absent and no port is read", async () => {
		const reads = { count: 0 };
		const deps = portsOf({ log: [], candidates: [] }, {
			readReceiptLog: async () => {
				reads.count += 1;
				return [];
			},
		});

		expect(await answerMemoryRecall({ query: "lease" }, CALLER, deps)).toEqual({ state: "absent" });
		expect(reads.count).toBe(0);
	});

	test("flag off: a present as_of is refused as-of-disabled with nothing read", async () => {
		const reads = { count: 0 };
		const deps = portsOf({ log: [], candidates: [] }, {
			enabled: false,
			readReceiptLog: async () => {
				reads.count += 1;
				return [];
			},
		});

		expect(await answerMemoryRecall({ query: "lease", as_of: at(12) }, CALLER, deps)).toEqual({ state: "rejected", reason: "as-of-disabled" });
		expect(reads.count).toBe(0);
	});

	test("the flag comes from deps, not the environment: off in deps refuses even when SUBSTRATE_RECALL_AS_OF is on in process.env", async () => {
		const previous = process.env.SUBSTRATE_RECALL_AS_OF;
		process.env.SUBSTRATE_RECALL_AS_OF = "on";
		try {
			const deps = portsOf({ log: [], candidates: [] }, { enabled: false });
			expect(await answerMemoryRecall({ query: "lease", as_of: at(12) }, CALLER, deps)).toEqual({ state: "rejected", reason: "as-of-disabled" });
		} finally {
			if (previous === undefined) delete process.env.SUBSTRATE_RECALL_AS_OF;
			else process.env.SUBSTRATE_RECALL_AS_OF = previous;
		}
	});

	test("flag on in deps: the same request reaches the log", async () => {
		const deps = portsOf({ log: [], candidates: [] });

		const answer = await answerMemoryRecall({ query: "lease", as_of: at(12) }, CALLER, deps);
		expect(answer).toMatchObject({ state: "answered", items: [], as_of_seq: 0, chain_head: null });
	});
});

describe("recallAsOf validation (MF20)", () => {
	test("an instant after the clock is rejected as-of-future and no port is read", async () => {
		const reads = { count: 0 };
		const deps = portsOf({ log: [], candidates: [] }, {
			now: () => Date.UTC(2026, 0, 1, 10),
			readReceiptLog: async () => {
				reads.count += 1;
				return [];
			},
		});

		expect(await recallAsOf({ asOf: at(11), query: "x", caller: CALLER }, deps)).toEqual({ state: "rejected", reason: "as-of-future" });
		expect(reads.count).toBe(0);
	});

	test("a date without a time, or an empty query, is rejected", async () => {
		const deps = portsOf({ log: [], candidates: [] });

		expect(await recallAsOf({ asOf: "2026-01-01", query: "x", caller: CALLER }, deps)).toEqual({ state: "rejected", reason: "as-of-invalid" });
		expect(await recallAsOf({ asOf: at(11), query: "  ", caller: CALLER }, deps)).toEqual({ state: "rejected", reason: "query-missing" });
	});
});

describe("visibility by receipt time and supersession (MF20)", () => {
	const fixture: Fixture = {
		log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10) }), receipt({ n: 2, entry: "mem_b", recordedAt: at(11) })],
		// mem_a was superseded at 12:00, the created instant of the entry that replaced it.
		candidates: [candidate("mem_a", { supersession: { state: "at", at: at(12) } }), candidate("mem_b")],
	};

	test("a superseded entry is visible before its supersession time", async () => {
		const answer = await recallAsOf({ asOf: at(11, 30), query: "text", caller: CALLER }, portsOf(fixture));
		expect(answer).toMatchObject({ state: "answered", as_of_seq: 2, chain_head: hashOf(2) });
		if (answer.state !== "answered") throw new Error("expected an answer");
		expect(answer.items.map((item) => item.id)).toEqual(["mem_a", "mem_b"]);
	});

	test("a superseded entry is hidden at its supersession time", async () => {
		const answer = await recallAsOf({ asOf: at(12), query: "text", caller: CALLER }, portsOf(fixture));
		if (answer.state !== "answered") throw new Error("expected an answer");
		expect(answer.items.map((item) => item.id)).toEqual(["mem_b"]);
	});

	test("a receipt recorded after the instant is not visible and its link is not checked", async () => {
		const broken: Fixture = {
			log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10) }), receipt({ n: 2, entry: null as unknown as string, recordedAt: at(13), entry_id: null, entry_hash: null })],
			candidates: [candidate("mem_a")],
		};
		const answer = await recallAsOf({ asOf: at(11), query: "text", caller: CALLER }, portsOf(broken));
		expect(answer).toMatchObject({ state: "answered", as_of_seq: 1, chain_head: hashOf(1) });
	});

	test("receipts recorded at the same instant are ordered by seq", async () => {
		const sameInstant: Fixture = {
			log: [
				receipt({ n: 1, entry: "mem_a", recordedAt: at(10), bank: "b", dedupe_key: "k1" }),
				receipt({ n: 2, entry: "mem_b", recordedAt: at(10), bank: "b", dedupe_key: "k2" }),
				receipt({ n: 3, entry: "mem_c", recordedAt: at(10, 30) }),
			],
			candidates: [candidate("mem_a"), candidate("mem_b"), candidate("mem_c")],
		};
		const answer = await recallAsOf({ asOf: at(10), query: "text", caller: CALLER }, portsOf(sameInstant));
		if (answer.state !== "answered") throw new Error("expected an answer");
		expect(answer.items.map((item) => [item.id, item.seq])).toEqual([
			["mem_a", 1],
			["mem_b", 2],
		]);
		expect(answer.as_of_seq).toBe(2);
		expect(answer.chain_head).toBe(hashOf(2));
	});

	test("an instant before the first receipt answers an empty log at seq 0", async () => {
		const answer = await recallAsOf({ asOf: at(9), query: "text", caller: CALLER }, portsOf(fixture));
		expect(answer).toMatchObject({ state: "answered", items: [], as_of_seq: 0, chain_head: null });
	});

	test("an entry another caller may not read is not returned", async () => {
		const scoped: Fixture = {
			log: [receipt({ n: 1, entry: "mem_private", recordedAt: at(10) })],
			candidates: [candidate("mem_private", { scope: "agent:other" })],
		};
		const answer = await recallAsOf({ asOf: at(11), query: "text", caller: CALLER }, portsOf(scoped));
		if (answer.state !== "answered") throw new Error("expected an answer");
		expect(answer.items).toEqual([]);
	});
});

describe("verification fails closed (MF20)", () => {
	test("a visible receipt with no ledger write refuses the whole answer as chain-broken", async () => {
		const broken: Fixture = {
			log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10) }), receipt({ n: 2, entry: "mem_b", recordedAt: at(10, 30), entry_id: null, entry_hash: null })],
			candidates: [candidate("mem_a"), candidate("mem_b")],
		};
		expect(await recallAsOf({ asOf: at(11), query: "text", caller: CALLER }, portsOf(broken))).toEqual({ state: "refused", reason: "chain-broken" });
	});

	test("a visible receipt whose entry is gone refuses as chain-broken", async () => {
		const gone: Fixture = { log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10) })], candidates: [candidate("mem_a")], digests: { mem_a: null } };
		expect(await recallAsOf({ asOf: at(11), query: "text", caller: CALLER }, portsOf(gone))).toEqual({ state: "refused", reason: "chain-broken" });
	});

	test("a receipt whose entry no longer recomputes refuses as receipt-unverified, never a partial answer", async () => {
		const tampered: Fixture = {
			log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10) }), receipt({ n: 2, entry: "mem_b", recordedAt: at(10, 30) })],
			candidates: [candidate("mem_a"), candidate("mem_b")],
			digests: { mem_b: false },
		};
		expect(await recallAsOf({ asOf: at(11), query: "text", caller: CALLER }, portsOf(tampered))).toEqual({ state: "refused", reason: "receipt-unverified" });
	});

	test("a receipt whose ledger hash differs from its own refuses as receipt-unverified", async () => {
		const mismatch: Fixture = {
			log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10), entry_hash: hashOf(9) })],
			candidates: [candidate("mem_a")],
		};
		expect(await recallAsOf({ asOf: at(11), query: "text", caller: CALLER }, portsOf(mismatch))).toEqual({ state: "refused", reason: "receipt-unverified" });
	});

	test("a visible item whose supersession cannot be established refuses the whole answer as supersession-unknown", async () => {
		const tombstoned: Fixture = {
			log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10) }), receipt({ n: 2, entry: "mem_b", recordedAt: at(10, 30) })],
			candidates: [candidate("mem_a", { supersession: { state: "unknown" } }), candidate("mem_b")],
		};
		expect(await recallAsOf({ asOf: at(11), query: "text", caller: CALLER }, portsOf(tombstoned))).toEqual({
			state: "refused",
			reason: "supersession-unknown",
		});
	});

	test("an unknown supersession never shown to the caller, or recorded after the instant, does not refuse", async () => {
		const hidden: Fixture = {
			log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10) }), receipt({ n: 2, entry: "mem_late", recordedAt: at(13) })],
			candidates: [
				candidate("mem_a"),
				candidate("mem_private", { scope: "agent:other", supersession: { state: "unknown" } }),
				candidate("mem_late", { supersession: { state: "unknown" } }),
			],
		};
		const answer = await recallAsOf({ asOf: at(11), query: "text", caller: CALLER }, portsOf(hidden));
		if (answer.state !== "answered") throw new Error("expected an answer");
		expect(answer.items.map((item) => item.id)).toEqual(["mem_a"]);
	});

	test("a forgotten entry is hidden at an instant before its forget, and no refusal is raised", async () => {
		const forgotten: Fixture = {
			log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10) }), receipt({ n: 2, entry: "mem_b", recordedAt: at(10, 30) })],
			candidates: [candidate("mem_a", { supersession: { state: "forgotten" } }), candidate("mem_b")],
		};
		// mem_a was recorded at 10:00 and forgotten at an unknown later time: it is hidden at 10:15 (before any forget could be
		// known) and at 11:00. mem_b is recorded at 10:30, so it is not yet visible at 10:15.
		const before = await recallAsOf({ asOf: at(10, 15), query: "text", caller: CALLER }, portsOf(forgotten));
		const after = await recallAsOf({ asOf: at(11), query: "text", caller: CALLER }, portsOf(forgotten));
		if (before.state !== "answered" || after.state !== "answered") throw new Error("expected answers, not refusals");
		expect(before.items).toEqual([]);
		expect(after.items.map((item) => item.id)).toEqual(["mem_b"]);
	});

	test("a superseded entry whose successor the caller may not read is hidden at every instant", async () => {
		const hiddenSuccessor: Fixture = {
			log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10) })],
			candidates: [candidate("mem_a", { supersession: { state: "hidden" } })],
		};
		const before = await recallAsOf({ asOf: at(10, 15), query: "text", caller: CALLER }, portsOf(hiddenSuccessor));
		const after = await recallAsOf({ asOf: at(11), query: "text", caller: CALLER }, portsOf(hiddenSuccessor));
		if (before.state !== "answered" || after.state !== "answered") throw new Error("expected answers, not refusals");
		expect(before.items).toEqual([]);
		expect(after.items).toEqual([]);
		expect(before.as_of_seq).toBe(0);
		expect(before.chain_head).toBeNull();
	});

	test("as_of_seq and chain_head ignore private receipts and leak no private hash or volume", async () => {
		const mixed: Fixture = {
			log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10) }), receipt({ n: 2, entry: "mem_private", recordedAt: at(11) })],
			candidates: [candidate("mem_a"), candidate("mem_private", { scope: "agent:other" })],
		};
		const answer = await recallAsOf({ asOf: at(12), query: "text", caller: CALLER }, portsOf(mixed));
		if (answer.state !== "answered") throw new Error("expected an answer");
		expect(answer.as_of_seq).toBe(1);
		expect(answer.chain_head).toBe(hashOf(1));
		expect(JSON.stringify(answer)).not.toContain(hashOf(2));
	});

	test("item seq and as_of_seq are gapless over caller-visible receipts when a caller-invisible receipt sits between visible ones", async () => {
		const gapped: Fixture = {
			log: [
				receipt({ n: 1, entry: "mem_a", recordedAt: at(10) }),
				receipt({ n: 2, entry: "mem_private", recordedAt: at(11) }),
				receipt({ n: 3, entry: "mem_c", recordedAt: at(12) }),
			],
			candidates: [candidate("mem_a"), candidate("mem_private", { scope: "agent:other" }), candidate("mem_c")],
		};
		const answer = await recallAsOf({ asOf: at(12), query: "text", caller: CALLER }, portsOf(gapped));
		if (answer.state !== "answered") throw new Error("expected an answer");
		expect(answer.items.map((item) => [item.id, item.seq])).toEqual([
			["mem_a", 1],
			["mem_c", 2],
		]);
		expect(answer.as_of_seq).toBe(2);
		expect(answer.chain_head).toBe(hashOf(3));
		expect(JSON.stringify(answer)).not.toContain(hashOf(2));
	});

	test("a private receipt the query does not match does not advance the head or leak its hash", async () => {
		const mixed: Fixture = {
			log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10) }), receipt({ n: 2, entry: "mem_private", recordedAt: at(11) })],
			candidates: [candidate("mem_a")],
		};
		const answer = await recallAsOf({ asOf: at(12), query: "text", caller: CALLER }, portsOf(mixed));
		if (answer.state !== "answered") throw new Error("expected an answer");
		expect(answer.as_of_seq).toBe(1);
		expect(answer.chain_head).toBe(hashOf(1));
		expect(JSON.stringify(answer)).not.toContain(hashOf(2));
	});

	test("a broken receipt the query does not match refuses, so the head never advances past an unverified link", async () => {
		const broken: Fixture = {
			log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10) }), receipt({ n: 2, entry: "mem_other", recordedAt: at(11), entry_id: null, entry_hash: null })],
			candidates: [candidate("mem_a")],
		};
		expect(await recallAsOf({ asOf: at(12), query: "text", caller: CALLER }, portsOf(broken))).toEqual({ state: "refused", reason: "chain-broken" });
	});

	test("a broken receipt superseded before the instant still refuses", async () => {
		const broken: Fixture = {
			log: [receipt({ n: 1, entry: "mem_a", recordedAt: at(10) }), receipt({ n: 2, entry: "mem_b", recordedAt: at(10, 30), entry_id: null, entry_hash: null })],
			candidates: [candidate("mem_a"), candidate("mem_b", { supersession: { state: "at", at: at(11) } })],
		};
		expect(await recallAsOf({ asOf: at(12), query: "text", caller: CALLER }, portsOf(broken))).toEqual({ state: "refused", reason: "chain-broken" });
	});

	test("a port that throws is unavailable, not a partial answer", async () => {
		const deps = portsOf({ log: [], candidates: [] }, {
			readReceiptLog: async () => {
				throw new Error("receipt store down");
			},
		});
		expect(await recallAsOf({ asOf: at(11), query: "text", caller: CALLER }, deps)).toEqual({ state: "unavailable", reason: "receipt store down" });
	});

	test("a port that misses its deadline is unavailable", async () => {
		const deps = portsOf({ log: [], candidates: [] }, {
			timeoutMs: 5,
			readReceiptLog: () => new Promise<LoggedReceipt[]>(() => {}),
		});
		const answer = await recallAsOf({ asOf: at(11), query: "text", caller: CALLER }, deps);
		expect(answer.state).toBe("unavailable");
	});
});
