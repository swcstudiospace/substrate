import { describe, expect, test } from "bun:test";
import type { Substrate } from "../../../service.ts";
import { testHarness } from "../../engine/testing.ts";
import { priorGraph } from "./priorgraph.ts";
import { agent, clock, ledgerEvent } from "./testkit.ts";

const ID = "CF-SWARM-10";
const planner = agent("omp");
const input = { operation: "similarity", repo: "acme/app", goal: "migrate billing webhooks", limit: 3, repoHead: "abcdef1" };

function setup(down: boolean) {
	const index = {
		recentGraphs: async () => {
			if (down) throw new Error("plane down");
			return [{ graph_id: "g-old", repo: "acme/app" }];
		},
		getGraph: async () => ({ status: "completed", nodes: [] }),
	};
	const substrate = {
		index: index as unknown as Substrate["index"],
		graphTeachables: async () => [{ event_id: "evt-lesson", graph_id: "g-old", content_sha256: "", hour: null, tampered: false }],
	};
	return testHarness([priorGraph], { now: clock().now, substrate, ledger: [ledgerEvent("e1", { graph_id: "g-old", summary: "billing webhooks retried twice" })] });
}

async function plan(down: boolean) {
	const h = setup(down);
	const created = await h.create(planner, ID, input);
	if (!created.ok) throw new Error(created.error);
	await h.act(planner, ID, created.record.key, "plan");
	return h.features.get<{ degraded: boolean; hits: { graphId: string; lessonRefs: string[] }[] }>(ID, created.record.key);
}

describe(ID, () => {
	test("Given a similar past graph, when planning, then its lessons are cited by reference.", async () => {
		const record = await plan(false);
		expect(record?.state).toBe("served");
		expect(record?.data.hits[0]?.graphId).toBe("g-old");
		expect(record?.data.hits[0]?.lessonRefs).toEqual(["event:evt-lesson"]);
	});

	test("Given the plane is down, when planning, then a plan is still produced and marked degraded.", async () => {
		const record = await plan(true);
		expect(record?.state).toBe("degraded");
		expect(record?.data.degraded).toBe(true);
		expect(record?.data.hits).toEqual([]);
	});
});
