import { describe, expect, test } from "bun:test";
import { classifyRecord, enumerateBacklog, type BacklogRecord } from "./backlog-enumerate.ts";

/** Fixed "now" so due/not-due boundaries are deterministic. */
const NOW = 1_700_000_000_000;

function record(partial: Partial<BacklogRecord> & { docId: string }): BacklogRecord {
	return {
		corpus: "corpus-docs",
		dueAtTsMs: NOW - 3_600_000,
		arrivedTsMs: NOW - 1_800_000,
		provenance: "real-model",
		accepted: true,
		...partial,
	};
}

describe("enumerateBacklog", () => {
	test("healthy counts reconcile: due = degraded + neverArrived + healthy", () => {
		const rows = enumerateBacklog(
			[
				record({ docId: "ok-1" }),
				record({ docId: "ok-2" }),
				record({ docId: "miss-1", arrivedTsMs: null }),
				record({ docId: "deg-1", provenance: "bypass" }),
			],
			NOW,
		);
		expect(rows).toHaveLength(1);
		const [row] = rows;
		if (row === undefined) throw new Error("row missing");
		expect(row.counts).toEqual({ total: 4, notDue: 0, due: 4, degraded: 1, neverArrived: 1, healthy: 2 });
		expect(row.due).toBe(row.counts.degraded + row.counts.neverArrived + row.counts.healthy);
	});

	test("bypass-accepted counts as degraded, not healthy", () => {
		expect(classifyRecord(record({ docId: "b1", provenance: "bypass" }), NOW)).toBe("degraded");
		const [row] = enumerateBacklog([record({ docId: "b1", provenance: "bypass" })], NOW);
		if (row === undefined) throw new Error("row missing");
		expect(row.degraded).toBe(1);
		expect(row.healthy).toBe(0);
		expect(row.due).toBe(1);
	});

	test("arrived with null provenance is counted due (pre-provenance damage is in the ledger)", () => {
		// Documents indexed while the bypass served carry no provenance in the current record.
		expect(classifyRecord(record({ docId: "n1", provenance: null }), NOW)).toBe("degraded");
		const [row] = enumerateBacklog([record({ docId: "n1", provenance: null })], NOW);
		if (row === undefined) throw new Error("row missing");
		expect({ due: row.due, degraded: row.degraded, neverArrived: row.neverArrived, healthy: row.healthy }).toEqual({
			due: 1,
			degraded: 1,
			neverArrived: 0,
			healthy: 0,
		});
	});

	test("empty input zeroes", () => {
		expect(enumerateBacklog([], NOW)).toEqual([]);
	});

	test("never-arrived and not-due split correctly; not-due stays out of the due ledger", () => {
		const rows = enumerateBacklog(
			[
				record({ docId: "miss", arrivedTsMs: null }),
				record({ docId: "future", dueAtTsMs: NOW + 3_600_000, arrivedTsMs: null }),
				record({ docId: "future-ok", dueAtTsMs: NOW + 3_600_000 }),
			],
			NOW,
		);
		const [row] = rows;
		if (row === undefined) throw new Error("row missing");
		expect(row.counts).toEqual({ total: 3, notDue: 2, due: 1, degraded: 0, neverArrived: 1, healthy: 0 });
		expect(row.due).toBe(row.counts.degraded + row.counts.neverArrived + row.counts.healthy);
	});

	test("grouped per corpus, sorted, and arrived-but-unaccepted counts as degraded", () => {
		const rows = enumerateBacklog(
			[
				record({ docId: "a", corpus: "corpus-planning", accepted: false }),
				record({ docId: "b", corpus: "corpus-docs" }),
			],
			NOW,
		);
		expect(rows.map((r) => r.corpus)).toEqual(["corpus-docs", "corpus-planning"]);
		const planning = rows[1];
		if (planning === undefined) throw new Error("planning row missing");
		expect({ degraded: planning.degraded, healthy: planning.healthy, due: planning.due }).toEqual({
			degraded: 1,
			healthy: 0,
			due: 1,
		});
	});
});
