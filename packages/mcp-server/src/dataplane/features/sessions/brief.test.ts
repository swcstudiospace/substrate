import { describe, expect, test } from "bun:test";
import { briefReceiptMisses, noteBriefServed, receiptKey, type DeltaData, type ReceiptData, type ServedBrief } from "./brief.ts";
import { clock, harness, omp } from "./testkit.ts";

const brief = (traceId: string, memoryIds: readonly string[], extra: Partial<ServedBrief> = {}): ServedBrief => ({
	traceId,
	surface: "omp",
	sessionId: "s1",
	repo: null,
	etag: `etag-${traceId}`,
	sections: [{ id: "memory", lines: memoryIds.map((id) => `- warning ${id}`), omitted: 3, memoryIds }],
	failed: [],
	...extra,
});

function world(sql?: unknown) {
	const time = clock();
	const h = harness({ now: time.now, ...(sql === undefined ? {} : { sql: sql as never }) });
	const serve = async (value: ServedBrief) => {
		time.advance(1);
		noteBriefServed({ features: h.features, lock: h.lock } as never, value);
		await Bun.sleep(5);
	};
	return { h, serve };
}

describe("brief receipts", () => {
	test("Given a brief with a warning, when its trace id is looked up, then the receipt lists that memory id and the number of lines omitted.", async () => {
		const w = world();
		await w.serve(brief("t1", ["mem_1"]));
		const receipt = await w.h.features.get<ReceiptData>("CF-SESSIONS-09", receiptKey("omp", "s1", "t1"));
		expect(receipt?.data.memoryIds).toEqual(["mem_1"]);
		expect(receipt?.data.sections[0]?.omitted).toBe(3);
	});

	test("Given the receipt store is down, when a brief is requested, then it is served in the same time budget with no receipt.", () => {
		const before = briefReceiptMisses();
		let asked = false;
		const down = {
			features: {
				create: () => {
					asked = true;
					throw new Error("the receipt store is down");
				},
			},
		};
		expect(noteBriefServed(down as never, brief("t2", []))).toBeUndefined();
		expect(asked).toBe(true);
		expect(briefReceiptMisses()).toBe(before + 1);
	});
});

describe("resume delta", () => {
	const successors = ((_strings: TemplateStringsArray, id: string) => Promise.resolve(id === "mem_old" ? [{ superseded_by: "mem_new" }] : [])) as unknown;
	const delta = async (w: ReturnType<typeof world>, etag: string) => {
		const made = await w.h.create<DeltaData>(omp, "CF-SESSIONS-10", { session_id: "s1", base_trace_id: "t1", current_etag: etag });
		if (!made.ok) throw new Error(made.error);
		return made.record.data;
	};

	test("Given a decision was superseded since the base brief, when the delta is requested, then it names both the old and new ids.", async () => {
		const w = world(successors);
		await w.serve(brief("t1", ["mem_old"]));
		await w.serve(brief("t2", ["mem_new"]));
		const found = await delta(w, "etag-t2");
		expect(found.changed).toContain("memory:mem_old->mem_new");
		expect(found.added).toEqual([]);
		expect(found.removed).toEqual([]);
	});

	test("Given a failed source during compose, when the delta is computed, then nothing from that source is reported as removed.", async () => {
		const w = world();
		await w.serve(brief("t1", ["mem_1"]));
		await w.serve(brief("t2", [], { sections: [], failed: ["memory"] }));
		expect((await delta(w, "etag-t2")).removed).toEqual([]);
		expect((await w.h.create(omp, "CF-SESSIONS-10", { session_id: "s1", base_trace_id: "unknown", current_etag: "etag-t2" })).ok).toBe(false);
	});
});

describe("resume delta limits", () => {
	test("a decision still in force that fell out of the brief is not reported removed", async () => {
		const w = world(() => Promise.resolve([{ superseded_by: null }]));
		await w.serve(brief("t1", ["mem_1"]));
		await w.serve(brief("t2", ["mem_2"]));
		const made = await w.h.create<DeltaData>(omp, "CF-SESSIONS-10", { session_id: "s1", base_trace_id: "t1", current_etag: "etag-t2" });
		expect(made.ok && made.record.data.removed).toEqual([]);
	});

	test("another session's receipt is not a base", async () => {
		const w = world();
		await w.serve(brief("t1", ["mem_1"], { sessionId: "s2" }));
		await w.serve(brief("t2", ["mem_1"]));
		expect((await w.h.create(omp, "CF-SESSIONS-10", { session_id: "s1", base_trace_id: "t1", current_etag: "etag-t2" })).ok).toBe(false);
	});
});
