import { describe, expect, test } from "bun:test";
import { recallIdFor } from "./recall-feedback.ts";
import { parseRecallRecord, replayRecalls } from "./recall-replay.ts";
import { publishRecordedRecall, RECALL_REPLAY_TOPIC, recordedRecallOf } from "./recall-replay-producer.ts";
import { createFakeRedpandaPort, type RedpandaRecord, RedpandaPlane } from "./planes/redpanda.ts";

const AT = Date.parse("2026-12-16T12:00:00.000Z");
const QUERY = "ZZ-private-deploy-question";

describe("recordedRecallOf (NF21)", () => {
	test("ranks a served order by place when no enhancer ran, and names the recall by the id the feedback door issues", () => {
		const record = recordedRecallOf({ query: QUERY, caller: "omp", atMs: AT, entries: [{ id: "e1" }, { id: "e2" }], derived: [{ id: "d1" }], ranks: null });
		expect(record).toEqual({
			recallId: recallIdFor({ query: QUERY, caller: "omp", atMs: AT, itemKeys: ["e1", "e2", "d1"] }),
			hits: [
				{ key: "e1", ranks: { index: 1 } },
				{ key: "e2", ranks: { index: 2 } },
			],
		});
	});

	test("carries each entry's per-source ranks when the enhancer fused the answer", () => {
		const ranks = new Map([
			["e1", { index: 1, vector: 2 }],
			["e2", { vector: 1 }],
		]);
		const record = recordedRecallOf({ query: QUERY, caller: "omp", atMs: AT, entries: [{ id: "e1" }, { id: "e2" }], derived: [], ranks });
		expect(record?.hits).toEqual([
			{ key: "e1", ranks: { index: 1, vector: 2 } },
			{ key: "e2", ranks: { vector: 1 } },
		]);
	});

	test("the record holds ids and ranks only, and a recall that served nothing records nothing", () => {
		const record = recordedRecallOf({ query: QUERY, caller: "omp", atMs: AT, entries: [{ id: "e1" }], derived: [], ranks: null });
		expect(JSON.stringify(record)).not.toContain(QUERY);
		expect(recordedRecallOf({ query: QUERY, caller: "omp", atMs: AT, entries: [], derived: [{ id: "d1" }], ranks: null })).toBeNull();
	});

	test("a produced record is what the replay reads: a vector-heavy candidate changes the top it would have served", () => {
		const record = recordedRecallOf({
			query: QUERY,
			caller: "omp",
			atMs: AT,
			entries: [{ id: "a" }, { id: "b" }],
			derived: [],
			ranks: new Map([
				["a", { index: 1, vector: 2 }],
				["b", { index: 2, vector: 1 }],
			]),
		});
		const wire: unknown = JSON.parse(JSON.stringify(record));
		expect(parseRecallRecord(wire)).not.toBeNull();
		expect(replayRecalls([wire], { index: 1, vector: 1 }, { index: 0.5, vector: 2 }, { k: 1 })).toMatchObject({ recalls: 1, skipped: 0, topChanged: 1 });
	});
});

describe("publishRecordedRecall (NF21)", () => {
	test("publishes the record to the recall CDC topic, keyed and deduplicated by its recall id", async () => {
		const port = createFakeRedpandaPort();
		const plane = new RedpandaPlane({ mode: "shadow", port, deadlineMs: 50 });
		const record = recordedRecallOf({ query: QUERY, caller: "omp", atMs: AT, entries: [{ id: "e1" }, { id: "e2" }], derived: [], ranks: null });
		if (record === null) throw new Error("a served recall must produce a record");
		expect(await publishRecordedRecall(plane, record)).toBe("published");
		const landed: RedpandaRecord[] = [...port.log.entries()].filter(([where]) => where.startsWith(`${RECALL_REPLAY_TOPIC}/`)).flatMap(([, rows]) => rows);
		expect(landed).toHaveLength(1);
		expect(landed[0]?.key).toBe(record.recallId);
		expect(parseRecallRecord(JSON.parse(landed[0]?.value ?? "null"))).toEqual(record);
	});
});
