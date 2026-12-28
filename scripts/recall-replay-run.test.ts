import { describe, expect, test } from "bun:test";
import { REDPANDA_MAX_POLL, RedpandaPlane, createFakeRedpandaPort } from "../packages/mcp-server/src/planes/redpanda.ts";
import { RECALL_REPLAY_TOPIC } from "../packages/mcp-server/src/recall-replay-producer.ts";
import { type ReplayRunDeps, runRecallReplay } from "./recall-replay-run.ts";

const ARGV = ["--baseline", '{"x":2,"y":1}', "--candidate", '{"x":1,"y":2}', "--k", "1"];
const ENV = { SUBSTRATE_REDPANDA: "enforce", SUBSTRATE_PG_URL: "postgres://db.test.invalid/substrate" };

function harness() {
	const port = createFakeRedpandaPort();
	const out: string[] = [];
	const err: string[] = [];
	const asked: string[] = [];
	const deps: ReplayRunDeps = {
		openStream: async () => new RedpandaPlane({ mode: "enforce", port }),
		openStore: () => ({
			feedbackForRecalls: async (ids) => {
				asked.push(...ids);
				const row = { recallId: "r0", intent: "general", createdAt: "2026-01-01T00:00:00.000Z" };
				return [
					{ ...row, itemKey: "a", source: "x", outcome: "ignored" },
					{ ...row, itemKey: "b", source: "y", outcome: "used" },
				];
			},
			close: async () => {},
		}),
		out: (text) => void out.push(text),
		err: (text) => void err.push(text),
	};
	return { port, out, err, asked, deps };
}

describe("recall-replay-run", () => {
	test("reads every batch once, joins the verdicts, reports, and produces nothing", async () => {
		const h = harness();
		const total = REDPANDA_MAX_POLL + 1;
		const hits = [
			{ key: "a", ranks: { x: 1 } },
			{ key: "b", ranks: { y: 1 } },
		];
		await h.port.produce(
			RECALL_REPLAY_TOPIC,
			Array.from({ length: total }, (_, i) => ({ key: `r${i}`, dedupeKey: `r${i}`, value: JSON.stringify({ recallId: `r${i}`, hits }) })),
		);
		// A redelivered record and a value that is not JSON.
		await h.port.produce(RECALL_REPLAY_TOPIC, [
			{ key: "r0", dedupeKey: "r0", value: JSON.stringify({ recallId: "r0", hits }) },
			{ key: "bad", dedupeKey: "bad", value: "{" },
		]);
		const sizes = () => [...h.port.log.values()].map((list) => list.length);
		const before = sizes();

		expect(await runRecallReplay(ARGV, ENV, h.deps)).toBe(0);

		expect(JSON.parse(h.out.join(""))).toEqual({ recalls: total, skipped: 1, topChanged: total, hitRate: { baseline: 0, candidate: 1, judged: 1 }, k: 1 });
		expect(h.asked).toHaveLength(total);
		expect(sizes()).toEqual(before);
	});

	test("exits 2 naming the variable when Redpanda or the database is unset", async () => {
		for (const name of ["SUBSTRATE_REDPANDA", "SUBSTRATE_PG_URL"] as const) {
			const h = harness();
			expect(await runRecallReplay(ARGV, { ...ENV, [name]: undefined }, h.deps)).toBe(2);
			expect(h.err.join("")).toContain(name);
			expect(h.port.calls).toBe(0);
		}
	});

	test("an unreadable broker exits 1 without a report", async () => {
		const h = harness();
		h.port.failNext(1);
		expect(await runRecallReplay(ARGV, ENV, h.deps)).toBe(1);
		expect(h.out).toEqual([]);
	});
});
