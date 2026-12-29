import { expect, test } from "bun:test";
import { loadConfig } from "../../../config.ts";
import type { ServerContext } from "../../engine/types.ts";
import { composeFindingNotices } from "./notices.ts";
import type { ScanData } from "./scan.ts";
import { answer, event, kit, type Kit, omp, stateOf } from "./testkit.ts";
import { fingerprintOf, type Row, type WatchData } from "./watch.ts";

async function watching(h: Kit): Promise<string> {
	const made = await h.create(omp, "CF-INSIGHTS-01", { insightId: "stale-leases", everySeconds: 60 });
	if (!made.ok) throw new Error(made.error);
	return made.record.key;
}

async function capture(h: Kit, rows: readonly Row[], state: "ok" | "partial" = "ok"): Promise<void> {
	h.ports.run = async () => answer(rows, state);
	h.advance(61_000);
	await h.sweep();
}

test("partial captures of ever new rows keep the watch record storable", async () => {
	const h = kit();
	const key = await watching(h);
	const wide = (node: string): Row => ({ graph_id: "g1", node_id: node, ...Object.fromEntries(Array.from({ length: 10 }, (_, column) => [`c${column}`, "x".repeat(400)])) });
	for (let round = 0; round < 3; round += 1) await capture(h, Array.from({ length: 50 }, (_, index) => wide(`${round}-${index}`)), "partial");
	expect(await stateOf(h, "CF-INSIGHTS-01", key)).toBe("active");
	const data = (await h.features.get<WatchData>("CF-INSIGHTS-01", key))?.data;
	expect(data?.history).toHaveLength(3);
});

test("a capture the record refuses degrades the watch instead of leaving it capturing", async () => {
	const h = kit();
	const key = await watching(h);
	await capture(h, [{ graph_id: "x".repeat(500) }]);
	expect(await stateOf(h, "CF-INSIGHTS-01", key)).toBe("degraded");
});

test("a finding with no repository is offered to no one but its watch owner", async () => {
	const h = kit();
	await watching(h);
	await capture(h, [{ graph_id: "g1", node_id: "a", age_s: 5 }]);
	const context: ServerContext = { features: h.features, lock: h.lock, deps: { now: () => new Date(h.clock), config: loadConfig({}) } as unknown as ServerContext["deps"] };
	expect((await composeFindingNotices(context, { surface: "codex", sessionId: "s2", graphId: "g1" }, h.ports)).lines).toEqual([]);
	expect((await composeFindingNotices(context, { surface: "omp", sessionId: "s1" }, h.ports)).lines).toHaveLength(1);
});

test("a row whose status or severity changes is the same finding", () => {
	const row = { graph_id: "g1", severity: "low", convergence: "moving" };
	const later = { graph_id: "g1", severity: "high", convergence: "stalled" };
	expect(fingerprintOf("htil-backlog-stall", later)).toBe(fingerprintOf("htil-backlog-stall", row));
	expect(fingerprintOf("unlisted", later)).toBe(fingerprintOf("unlisted", row));
});

test("the cache layer, which nothing can count, gets no rollup", async () => {
	const h = kit();
	await h.sweep();
	expect((await h.features.list("CF-INSIGHTS-12")).map((record) => record.key).sort()).toEqual(["index", "ledger"]);
});

test("rows a full scan record dropped keep the scan incomplete after a retry", async () => {
	const h = kit();
	const graphs = Array.from({ length: 20 }, (_, index) => ({ graph_id: `g${index}`, repo: "acme/app" }));
	h.ports.graphs = async () => ({ ok: true, graphs });
	let broken = true;
	h.ports.runOnGraphs = async (_deps, _caller, _insight, _args, part) => {
		const first = part.some((graph) => graph.graph_id === "g0");
		if (!first && broken) throw new Error("down");
		const rows = first ? Array.from({ length: 50 }, () => ({ graph_id: "x".repeat(4_000) })) : [];
		return { answer: answer(rows), perGraph: true };
	};
	const made = await h.create(omp, "CF-INSIGHTS-05", { insightId: "loop-cost" });
	if (!made.ok) throw new Error(made.error);
	await h.sweep();
	broken = false;
	await h.act(omp, "CF-INSIGHTS-05", made.record.key, "retry");
	await h.sweep();
	expect(await stateOf(h, "CF-INSIGHTS-05", made.record.key)).toBe("incomplete");
	expect((await h.features.get<ScanData>("CF-INSIGHTS-05", made.record.key))?.data.listGaps).toHaveLength(1);
});

test("an event the data plane announced is not filed as an unregistered action", async () => {
	const h = kit({ registered: () => false });
	await h.observe(event(h.clock, { action: "memory.forget.complete", payload: { substrate_writer: "server" } }));
	expect(await h.features.list("CF-INSIGHTS-15")).toEqual([]);
});
