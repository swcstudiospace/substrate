import { expect, test } from "bun:test";
import type { ScanData } from "./scan.ts";
import { kit, type Kit, omp, stateOf } from "./testkit.ts";

const graphs = Array.from({ length: 40 }, (_, index) => ({ graph_id: `g${index}`, repo: "acme/app" }));

async function scan(h: Kit): Promise<string> {
	h.ports.graphs = async () => ({ ok: true, graphs });
	const made = await h.create(omp, "CF-INSIGHTS-05", { insightId: "loop-cost" });
	if (!made.ok) throw new Error(made.error);
	return made.record.key;
}

test("Given 40 granted graphs, when a loop-cost scan finishes, then 40 rows are stored and no capped-at gap is reported.", async () => {
	const h = kit();
	const key = await scan(h);
	await h.sweep();
	expect(await stateOf(h, "CF-INSIGHTS-05", key)).toBe("complete");
	const data = (await h.features.get<ScanData>("CF-INSIGHTS-05", key))?.data;
	expect(data?.chunks.flatMap((chunk) => chunk.rows)).toHaveLength(40);
	expect([...(data?.listGaps ?? []), ...(data?.chunks.flatMap((chunk) => chunk.gaps) ?? [])]).toEqual([]);
});

test("Given a restart halfway, when the sweep resumes, then no graph is folded twice.", async () => {
	const h = kit();
	const folded: string[] = [];
	h.ports.runOnGraphs = async (_deps, _caller, _insight, _args, part) => {
		folded.push(...part.map((graph) => graph.graph_id));
		return { answer: { ok: true, id: "loop-cost", title: "", sources: [], state: "ok", columns: [], rows: [], summary: "", truncated: false }, perGraph: true };
	};
	const key = await scan(h);
	await h.features.act("CF-INSIGHTS-05", key, "start");
	await h.features.act("CF-INSIGHTS-05", key, "step");
	await h.features.act("CF-INSIGHTS-05", key, "step");
	await h.sweep();
	expect(folded).toEqual(graphs.map((graph) => graph.graph_id));
});
