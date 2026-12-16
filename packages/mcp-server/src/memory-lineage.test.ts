import { describe, expect, test } from "bun:test";
import { type LineageEntry, type LineageReaders, type ReceiptAnswer, buildLineage } from "./memory-lineage.ts";

const e = (id: string, extra: Partial<LineageEntry> = {}): LineageEntry => ({ id, scope: "global", kind: "fact", writer: "omp", created: "2026-12-01T00:00:00Z", source_event: `evt_${id}`, ...extra });
const readers = (entries: LineageEntry[], receipt: ReceiptAnswer = { state: "verified", anchor_period: "2026-12-01T10" }): LineageReaders => ({
	entry: async (id) => entries.find((x) => x.id === id) ?? null,
	receipt: async () => receipt,
});
const status = (l: Awaited<ReturnType<typeof buildLineage>>, stage: string) => l.stages.find((s) => s.stage === stage)?.status;

describe("buildLineage (NF25)", () => {
	test("a verified, anchored, sourced entry is complete, with outbox and cdc named rather than hidden", async () => {
		const l = await buildLineage("a", readers([e("a")]));
		expect(l.complete).toBe(true);
		expect(l.stages.map((s) => [s.stage, s.status])).toEqual([["entry", "present"], ["supersession", "present"], ["receipt", "present"], ["source-event", "present"], ["anchor", "present"], ["outbox", "not-applicable"], ["cdc", "not-recorded"]]);
	});
	test("an unanchored receipt is pending, not present; a missing source event is absent and breaks completeness", async () => {
		const pending = await buildLineage("a", readers([e("a")], { state: "verified", anchor_period: null }));
		expect(status(pending, "anchor")).toBe("pending");
		expect(pending.complete).toBe(true);
		const nosrc = await buildLineage("a", readers([e("a", { source_event: undefined })]));
		expect(status(nosrc, "source-event")).toBe("absent");
		expect(nosrc.complete).toBe(false);
	});
	test("an absent or hidden entry is the same answer, and nothing else is read into it", async () => {
		const l = await buildLineage("ghost", readers([]));
		expect(l).toEqual({ id: "ghost", stages: [{ stage: "entry", status: "absent" }], versions: [], complete: false });
	});
	test("supersession is walked both ways, nearest first, bounded, and a cycle is a failure", async () => {
		const chain = [e("a", { supersedes: "z", superseded_by: "b" }), e("z", { supersedes: "y" }), e("y"), e("b", { superseded_by: "c" }), e("c")];
		const l = await buildLineage("a", readers(chain));
		expect(l.versions).toEqual([{ id: "z", relation: "supersedes" }, { id: "y", relation: "supersedes" }, { id: "b", relation: "superseded-by" }, { id: "c", relation: "superseded-by" }]);
		const cyc = await buildLineage("a", readers([e("a", { superseded_by: "b" }), e("b", { superseded_by: "a" })]));
		expect(status(cyc, "supersession")).toBe("failed");
		const capped = await buildLineage("a", readers([e("a", { supersedes: "b" }), e("b", { supersedes: "c" }), e("c", { supersedes: "d" }), e("d")]), { maxHops: 2 });
		expect(capped.versions).toHaveLength(2);
		expect(capped.stages[1]?.detail).toContain("stopped after 2 hops");
	});
	test("a failed or unavailable receipt is named and the anchor is not guessed; a rejecting reader leaves its stage unknown", async () => {
		const failed = await buildLineage("a", readers([e("a")], { state: "failed", reason: "hash-mismatch" }));
		expect(failed.stages.find((s) => s.stage === "receipt")).toEqual({ stage: "receipt", status: "failed", detail: "hash-mismatch" });
		expect(status(failed, "anchor")).toBe("unknown");
		expect(failed.complete).toBe(false);
		const off = await buildLineage("a", readers([e("a")], { state: "unavailable", reason: "receipts off" }));
		expect(status(off, "receipt")).toBe("unknown");
		const boom = await buildLineage("a", { entry: async (id) => (id === "a" ? e("a") : null), receipt: async () => { throw new Error("pg down"); } });
		expect(status(boom, "receipt")).toBe("unknown");
		const gone = await buildLineage("a", { entry: async () => { throw new Error("pg down"); }, receipt: async () => ({ state: "not_found" }) });
		expect(gone.stages).toEqual([{ stage: "entry", status: "unknown" }]);
	});
});
