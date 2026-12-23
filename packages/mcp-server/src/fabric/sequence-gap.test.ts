/**
 * Per-aggregate ordering and sequence-gap detection (v1.19 phase 129, XFD-05): gap injection.
 */
import { describe, expect, test } from "bun:test";
import { SEQUENCE_GAP_SUBJECT, SequenceGapDetector, type SequenceGapAlert, flushSequenceGapAlert } from "./sequence-gap.ts";
import { isRegisteredSubject, subjectClass } from "./subjects.ts";

describe("SequenceGapDetector", () => {
	test("first, in-order, gap and late verdicts per aggregate", () => {
		const d = new SequenceGapDetector({ now: () => 0 });
		expect(d.observe("graph-a", 1)).toEqual({ status: "first" });
		expect(d.observe("graph-a", 2)).toEqual({ status: "in-order" });
		expect(d.observe("graph-a", 5)).toEqual({ status: "gap", missing: 2 });
		expect(d.observe("graph-a", 4)).toEqual({ status: "late" });
		expect(d.observe("graph-a", 6)).toEqual({ status: "in-order" });
		expect(d.observe("graph-b", 10)).toEqual({ status: "first" });
	});

	test("a late arrival does not move the baseline back", () => {
		const d = new SequenceGapDetector();
		d.observe("a", 10);
		d.observe("a", 3);
		expect(d.observe("a", 11)).toEqual({ status: "in-order" });
	});

	test("bad sequences are refused", () => {
		const d = new SequenceGapDetector();
		expect(() => d.observe("a", -1)).toThrow(RangeError);
		expect(() => d.observe("a", 1.5)).toThrow(RangeError);
	});

	test("commitAlert removes peeked aggregates while gaps arriving after the peek stay pending (F-2)", () => {
		const d = new SequenceGapDetector({ now: () => 0 });
		d.observe("a", 1);
		d.observe("a", 4);
		const peeked = d.peekAlert();
		expect(peeked).toMatchObject({ gaps: 1, missing: 2, aggregates: 1 });
		d.observe("b", 1);
		d.observe("b", 3);
		d.commitAlert(peeked as SequenceGapAlert);
		expect(d.peekAlert()).toMatchObject({ gaps: 1, missing: 1, aggregates: 1 });
	});

	test("repeated peeks at the same now() keep distinct snapshots: committing the first subtracts only its split (F-4)", () => {
		const d = new SequenceGapDetector({ now: () => 0 });
		d.observe("a", 1);
		d.observe("a", 3);
		const first = d.peekAlert();
		d.observe("b", 1);
		d.observe("b", 3);
		const second = d.peekAlert();
		expect(second).toMatchObject({ gaps: 2, missing: 2, aggregates: 2 });
		d.commitAlert(first as SequenceGapAlert);
		// Only a's peeked gap is gone; b's later gap stays pending whole.
		expect(d.peekAlert()).toMatchObject({ gaps: 1, missing: 1, aggregates: 1 });
	});

	test("a fallback commit consumes whole per-aggregate pairs, never splitting one gap across aggregates (F-5)", () => {
		const d = new SequenceGapDetector({ now: () => 0 });
		d.observe("a", 1);
		d.observe("a", 3);
		d.observe("b", 1);
		d.observe("b", 11);
		// a: gaps 1/missing 1, b: gaps 1/missing 9. Covering 1 gap + 1 missing takes a's pair whole; b intact.
		d.commitAlert({ gaps: 1, missing: 1, aggregates: 1, window_start_ms: 0, window_end_ms: 0 });
		expect(d.peekAlert()).toMatchObject({ gaps: 1, missing: 9, aggregates: 1 });
	});

	test("a partial fallback commit subtracts missing from pending entries, not only gaps (F-3)", () => {
		const d = new SequenceGapDetector({ now: () => 0 });
		d.observe("a", 1);
		d.observe("a", 3);
		d.observe("a", 6);
		// Totals are gaps 2 / missing 3; a fallback alert covering one gap and one missing leaves gaps 1 / missing 2.
		d.commitAlert({ gaps: 1, missing: 1, aggregates: 1, window_start_ms: 0, window_end_ms: 0 });
		expect(d.peekAlert()).toMatchObject({ gaps: 1, missing: 2, aggregates: 1 });
	});

	test("a fallback commit that cannot cover an entry whole leaves it intact, never a gaps=0 orphan (F-4)", () => {
		const d = new SequenceGapDetector({ now: () => 0 });
		d.observe("a", 1);
		d.observe("a", 11);
		d.commitAlert({ gaps: 1, missing: 1, aggregates: 1, window_start_ms: 0, window_end_ms: 0 });
		expect(d.peekAlert()).toMatchObject({ gaps: 1, missing: 9, aggregates: 1 });
	});

	test("evicted aggregates leave the pending-gap identifiers but keep totals (F-3)", () => {
		const d = new SequenceGapDetector({ maxAggregates: 2, now: () => 0 });
		d.observe("a", 1);
		d.observe("a", 4);
		d.observe("b", 1);
		d.observe("b", 4);
		d.observe("c", 1);
		expect(d.peekAlert()).toMatchObject({ gaps: 2, missing: 4, aggregates: 2 });
	});

	test("an evicted aggregate that re-gaps keeps its totals unattributed, with no raw id retained (F-4/F-2)", () => {
		const d = new SequenceGapDetector({ maxAggregates: 2, now: () => 0 });
		d.observe("a", 1);
		d.observe("a", 4);
		d.observe("b", 1);
		d.observe("b", 4);
		d.observe("c", 1);
		d.observe("a", 1);
		d.observe("a", 4);
		// aggregates is an upper bound here: the re-gapped evicted aggregate counts in both the
		// unattributed total and the pending entries, since no evicted id is retained to dedupe against.
		expect(d.peekAlert()).toMatchObject({ gaps: 3, missing: 6, aggregates: 3 });
	});

	test("memory is bounded: the least recently seen aggregate is forgotten", () => {
		const d = new SequenceGapDetector({ maxAggregates: 2 });
		d.observe("a", 1);
		d.observe("b", 1);
		d.observe("a", 2);
		d.observe("c", 1);
		expect(d.tracked).toBe(2);
		expect(d.observe("b", 9)).toEqual({ status: "first" });
	});
});

describe("flushSequenceGapAlert", () => {
	test("injected gaps produce exactly one counts-only alert, and later events still process", async () => {
		let clock = 1_000;
		const d = new SequenceGapDetector({ now: () => clock });
		const processed: number[] = [];
		const stream: [string, number][] = [
			["session-secret-a", 1],
			["session-secret-a", 2],
			["session-secret-a", 6],
			["session-secret-b", 1],
			["session-secret-b", 3],
			["session-secret-a", 7],
		];
		for (const [aggregate, seq] of stream) {
			d.observe(aggregate, seq);
			processed.push(seq);
		}
		expect(processed).toHaveLength(stream.length);
		clock = 2_000;
		const sent: { subject: string; payload: SequenceGapAlert; key: string }[] = [];
		const alert = await flushSequenceGapAlert(d, async (subject, payload, key) => {
			sent.push({ subject, payload, key });
		});
		expect(alert).toEqual({ gaps: 2, missing: 4, aggregates: 2, window_start_ms: 1_000, window_end_ms: 2_000 });
		expect(sent).toHaveLength(1);
		expect(sent[0]?.subject).toBe(SEQUENCE_GAP_SUBJECT);
		expect(JSON.stringify(sent)).not.toContain("session-secret");
		// The window reset: a quiet window sends nothing.
		expect(await flushSequenceGapAlert(d, async () => { throw new Error("must not publish"); })).toBeNull();
	});

	test("a rejected publish keeps the alert for a retried flush", async () => {
		let clock = 1_000;
		const d = new SequenceGapDetector({ now: () => clock });
		d.observe("a", 1);
		d.observe("a", 4);
		clock = 2_000;
		await expect(
			flushSequenceGapAlert(d, async () => {
				throw new Error("enqueue down");
			}),
		).rejects.toThrow("enqueue down");
		const sent: SequenceGapAlert[] = [];
		const alert = await flushSequenceGapAlert(d, async (_subject, payload) => {
			sent.push(payload);
		});
		expect(alert).toEqual({ gaps: 1, missing: 2, aggregates: 1, window_start_ms: 1_000, window_end_ms: 2_000 });
		expect(sent).toHaveLength(1);
		expect(await flushSequenceGapAlert(d, async () => { throw new Error("must not publish"); })).toBeNull();
	});

	test("successive alerts in the same millisecond get distinct dedupe keys, a retry reuses its key (F-2)", async () => {
		const d = new SequenceGapDetector({ now: () => 1_000 });
		d.observe("a", 1);
		d.observe("a", 3);
		const keys: string[] = [];
		await expect(
			flushSequenceGapAlert(d, async (_subject, _payload, key) => {
				keys.push(key);
				throw new Error("enqueue down");
			}),
		).rejects.toThrow("enqueue down");
		await flushSequenceGapAlert(d, async (_subject, _payload, key) => {
			keys.push(key);
		});
		expect(keys[1]).toBe(keys[0]);
		d.observe("a", 5);
		await flushSequenceGapAlert(d, async (_subject, _payload, key) => {
			keys.push(key);
		});
		expect(keys).toHaveLength(3);
		expect(keys[2]).not.toBe(keys[0]);
		expect(keys[2]?.startsWith("seqgap:1000:1000:")).toBe(true);
	});

	test("drainAlert clears the uncommitted alert: new gaps peek fresh counts, not the drained alert", () => {
		const d = new SequenceGapDetector({ now: () => 0 });
		d.observe("a", 1);
		d.observe("a", 4);
		const uncommitted = d.peekUncommittedAlert();
		expect(uncommitted).toMatchObject({ gaps: 1, missing: 2 });
		expect(d.drainAlert()).toMatchObject({ gaps: 1, missing: 2 });
		d.observe("b", 1);
		d.observe("b", 3);
		const next = d.peekUncommittedAlert();
		expect(next).not.toBe(uncommitted);
		expect(next).toMatchObject({ gaps: 1, missing: 1, aggregates: 1 });
	});

	test("the alert subject is registered and derived", () => {
		expect(isRegisteredSubject(SEQUENCE_GAP_SUBJECT)).toBe(true);
		expect(subjectClass(SEQUENCE_GAP_SUBJECT)).toBe("derived");
	});
});
