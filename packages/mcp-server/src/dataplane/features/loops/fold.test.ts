import { describe, expect, test } from "bun:test";
import { foldLoopHealth, usageSampleOf } from "../../../loop-health.ts";
import { stampedTransitions } from "../../../loop-state-as-of.ts";
import { FOLD, type FoldData, foldedHealth, foldModule } from "./fold.ts";
import { checkpointLoop, MANIFEST, manifestModule, resumeLoop, SEGMENT_ACTION } from "./checkpoint.ts";
import { anomalyModule } from "./integrity.ts";
import { graph, world } from "./loops.testkit.ts";

describe("CF-LOOPS-07", () => {
	test("Given a loop of 4000 events, when the sweep has caught up, then loop_health answers instead of too-large and equals a full fold.", async () => {
		const w = world([foldModule]);
		w.graphs.set("g1", graph("g1", [{}]));
		for (let seq = 1; seq <= 4000; seq += 1) {
			w.transition("g1", `n${seq % 20}`, seq, "PHASE_PLANNED", seq % 7 === 0 ? "PHASE_MERGED" : "PHASE_EXECUTING");
			w.advance(1);
		}
		await w.harness.features.create(FOLD, { graphId: "g1" });
		await w.harness.sweep();
		const folded = await foldedHealth(await w.server(), "g1", null);
		const events = w.ledger.map((event) => ({ ...event, ts: Date.parse(event.ts) }));
		const full = foldLoopHealth("g1", stampedTransitions(events, null).events, w.ledger.flatMap((event) => usageSampleOf(event) ?? []), w.now().getTime(), folded?.health.policy);
		expect(folded?.current).toBe(true);
		expect(folded?.health).toEqual(full);
	});

	test("Given a late event behind the cursor, when it is stored, then the accumulator is invalidated rather than silently missing it.", async () => {
		const w = world([foldModule]);
		w.graphs.set("g1", graph("g1", [{}]));
		w.advance(100);
		w.transition("g1", "n1", 2, "PHASE_PLANNED", "PHASE_EXECUTING");
		await w.harness.features.create(FOLD, { graphId: "g1" });
		await w.harness.sweep();
		const late = w.append({ graph_id: "g1", ts: new Date(w.now().getTime() - 50_000).toISOString(), payload: {} });
		await w.harness.observe(late);
		expect((await w.harness.features.get(FOLD, "g1"))?.state).toBe("invalid");
		await w.harness.sweep();
		const record = await w.harness.features.get<FoldData>(FOLD, "g1");
		expect(record?.state).toBe("current");
		expect(record?.data.eventsFolded).toBe(2);
	});
});

const wide = () => {
	const w = world([manifestModule, anomalyModule]);
	const ids = Array.from({ length: 400 }, (_, index) => `node-${String(index).padStart(3, "0")}`);
	w.graphs.set("g1", graph("g1", ids.map((node_id) => ({ node_id }))));
	ids.forEach((id, index) => {
		w.transition("g1", id, index + 1, "PHASE_QUEUED", "PHASE_DISCUSSED");
	});
	// Segment notes go to the same ledger the module reads.
	return w;
};

describe("CF-LOOPS-08", () => {
	test("A transition numbered below the checkpoint that lands after it is in the resumed state.", async () => {
		const w = world([manifestModule, anomalyModule]);
		w.graphs.set("g1", graph("g1", [{ node_id: "a" }, { node_id: "b" }]));
		w.transition("g1", "a", 1, "PHASE_QUEUED", "PHASE_DISCUSSED");
		w.transition("g1", "b", 3, "PHASE_QUEUED", "PHASE_DISCUSSED");
		const context = await w.server();
		await checkpointLoop(context, "g1");
		w.transition("g1", "a", 2, "PHASE_DISCUSSED", "PHASE_PLANNED");
		const resume = await resumeLoop(context, "g1");
		expect(resume.nodes.find((node) => node.node_id === "a")?.state).toBe("PHASE_PLANNED");
	});

	test("A loop record cannot be planted for a graph under a repository that is not the graph's.", async () => {
		const w = world([foldModule]);
		w.graphs.set("g1", graph("g1", [{}], "o/private"));
		expect((await w.harness.features.create(FOLD, { graphId: "g1", repo: null })).ok).toBe(false);
		expect((await w.harness.features.create(FOLD, { graphId: "missing" })).ok).toBe(false);
	});
	test("Given a 400 node loop, when it transitions, then resume returns all 400 nodes from a complete manifest.", async () => {
		const w = wide();
		await w.harness.observe(w.transition("g1", "node-000", 401, "PHASE_DISCUSSED", "PHASE_PLANNED"));
		const resume = await resumeLoop(await w.server(), "g1");
		expect(resume.manifest).not.toBeNull();
		expect(resume.nodes).toHaveLength(400);
		expect(resume.complete).toBe(true);
	});

	test("Given a crash after two of three segments, when resume runs, then the partial manifest is ignored and the previous complete one is used.", async () => {
		const w = wide();
		const context = await w.server();
		await checkpointLoop(context, "g1");
		const [previous] = await w.harness.features.list(MANIFEST);
		w.transition("g1", "node-000", 401, "PHASE_DISCUSSED", "PHASE_PLANNED");
		let segments = 0;
		const emit = context.deps.substrate.emit.bind(context.deps.substrate);
		context.deps.substrate.emit = async (input, options) => {
			if (input.payload?.["action"] === SEGMENT_ACTION && ++segments === 3) throw new Error("crash");
			return emit(input, options);
		};
		await expect(checkpointLoop(context, "g1")).rejects.toThrow("crash");
		const resume = await resumeLoop(context, "g1");
		expect(resume.manifest).toBe(previous?.key ?? "");
		expect(resume.nodes).toHaveLength(400);
		expect(resume.through_seq).toBe(401);
	});
});
