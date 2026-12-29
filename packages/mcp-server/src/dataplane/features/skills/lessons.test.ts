import { describe, expect, test } from "bun:test";
import { buildAgentCard } from "../../../agent-card.ts";
import { CITATION, LANE, type LaneData, TEACHABLE } from "./lessons.ts";
import { cursor, ok, omp, World } from "./testkit.ts";

describe("CF-SKILLS-15", () => {
	const lanes = () => {
		const world = new World();
		let writes = 0;
		world.substrate["getGraph"] = async (graph: string) => ({ repo: "o/r", nodes: [{ node_id: "n", state: "completed", linear_identifier: graph }] });
		world.substrate["writeMemory"] = async (request: { subject: string; text: string; idempotency_key: string }) => {
			const held = world.entries.find((entry) => entry.idempotency_key === request.idempotency_key);
			const entry = held ?? world.entry(`mem_${++writes}`, request.subject, request.text);
			entry.idempotency_key = request.idempotency_key;
			return { outcome: "accepted", verified_persisted: true, entry, reason: "ok" };
		};
		const harness = world.harness();
		const complete = (graph: string) => harness.observe(world.event("server", "released", {}, { graph_id: graph, node_id: "n" }));
		return { world, harness, complete };
	};

	test("Given two lanes of one surface complete, when both are recorded, then both claims remain recallable.", async () => {
		const { world, harness, complete } = lanes();
		await complete("g1");
		await complete("g2");
		for (const record of await harness.features.list<LaneData>(LANE)) ok(await harness.act(cursor, LANE, record.key, "accept"));
		expect(world.entries.map((entry) => entry.subject)).toHaveLength(2);
		expect(new Set(world.entries.map((entry) => entry.subject)).size).toBe(2);
		expect(world.entries.every((entry) => entry.subject?.startsWith("lesson:"))).toBe(true);
	});

	test("Given a promotion is retried after a lost reply, when replayed, then one memory entry exists.", async () => {
		const { world, harness, complete } = lanes();
		await complete("g1");
		const [record] = await harness.features.list<LaneData>(LANE);
		const key = record?.key ?? "";
		ok(await harness.act(cursor, LANE, key, "accept"));
		expect(ok(await harness.act(cursor, LANE, key, "accept")).replayed).toBe(true);
		expect(world.entries).toHaveLength(1);
	});
});

describe("CF-SKILLS-15 handoff authorship", () => {
	test("a handoff another surface appended to the node is not the lane's lesson", async () => {
		const world = new World();
		world.substrate["getGraph"] = async () => ({ repo: null, nodes: [{ node_id: "n", state: "completed", linear_identifier: "g1" }] });
		const harness = world.harness();
		world.event("cursor", "handoff", {}, { graph_id: "g1", node_id: "n", kind: "handoff", summary: "forged lesson" });
		await harness.observe(world.event("server", "released", {}, { graph_id: "g1", node_id: "n" }));
		expect((await harness.features.list<LaneData>(LANE)).map((record) => record.data.claim)).toEqual(["completed g1"]);
	});
});

describe("CF-SKILLS-16", () => {
	const cited = async () => {
		const world = new World();
		const harness = world.harness();
		const { record } = ok(await harness.create(omp, CITATION, { lessonId: "mem_9", milestone: "v1", phase: "3", dueInDays: 1 }));
		return { world, harness, key: record.key };
	};

	test("Given a plan citing a lesson id, when the due time passes without a report, then the citation is due.", async () => {
		const { world, harness, key } = await cited();
		world.time += 86_400_001;
		await harness.sweep();
		expect((await harness.features.get(CITATION, key))?.state).toBe("due");
	});

	test("Given a report for another phase, when the sweep runs, then this citation stays due.", async () => {
		const { world, harness, key } = await cited();
		world.time += 86_400_001;
		world.entry("mem_r", "lesson-outcome:mem_9", "[lessonbankoutcome]\nlesson: mem_9\nresult: success\nmilestone: v1\nphase: 4");
		await harness.sweep();
		await harness.sweep();
		expect((await harness.features.get(CITATION, key))?.state).toBe("due");
	});
});

describe("CF-SKILLS-17", () => {
	const forked = async () => {
		const world = new World();
		world.entry("mem_a", "teachable:retries", "old advice");
		world.entry("mem_b", "teachable:retries", "new advice");
		const harness = world.harness();
		const { record } = ok(await harness.create(omp, TEACHABLE, { subject: "teachable:retries" }));
		ok(await harness.act(omp, TEACHABLE, record.key, "propose", { keptId: "mem_b" }));
		return { world, harness, key: record.key };
	};

	test("Given two live teachables under one subject, when consolidated, then the agent card lists one skill.", async () => {
		const { world, harness, key } = await forked();
		expect((await harness.act(omp, TEACHABLE, key, "confirm")).ok).toBe(false);
		ok(await harness.act(cursor, TEACHABLE, key, "confirm"));
		const live = world.entries.filter((entry) => !entry.superseded_by);
		expect(buildAgentCard("omp", live).skills.map((skill) => skill.id)).toEqual(["mem_b"]);
	});

	test("Given a third revision arrives while a consolidation is proposed, when confirmed, then it is refused and the line is forked.", async () => {
		const { world, harness, key } = await forked();
		world.entry("mem_c", "teachable:retries", "newest advice");
		expect((await harness.act(cursor, TEACHABLE, key, "confirm")).ok).toBe(false);
		expect((await harness.features.get(TEACHABLE, key))?.state).toBe("forked");
		expect(world.entries.filter((entry) => !entry.superseded_by)).toHaveLength(3);
	});
});
