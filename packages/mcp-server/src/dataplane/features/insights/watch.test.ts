import { expect, test } from "bun:test";
import { answer, kit, type Kit, must, omp, stateOf } from "./testkit.ts";
import type { Row } from "./watch.ts";

const A: Row = { graph_id: "g1", node_id: "a", age_s: 10 };
const B: Row = { graph_id: "g1", node_id: "b", age_s: 20 };

async function watching(h: Kit): Promise<string> {
	const made = await h.create(omp, "CF-INSIGHTS-01", { insightId: "stale-leases", everySeconds: 60 });
	if (!made.ok) throw new Error(made.error);
	return made.record.key;
}

async function capture(h: Kit, rows: readonly Row[], state: "ok" | "partial" | "unavailable" = "ok"): Promise<void> {
	h.ports.run = async () => answer(rows, state);
	h.advance(61_000);
	await h.sweep();
}

test("Given two captures with one row added between them, when the diff is queried, then exactly that row is reported as added.", async () => {
	const h = kit();
	const key = await watching(h);
	await capture(h, [A]);
	await capture(h, [{ ...A, age_s: 71 }, B]);
	const diff = await h.query(omp, "CF-INSIGHTS-01", "diff", { key });
	expect(diff.ok && diff.result).toMatchObject({ added: [B], removed: [] });
});

test("Given a source that is down, when the capture runs, then the watch is degraded and no row is reported as removed.", async () => {
	const h = kit();
	const key = await watching(h);
	await capture(h, [A, B]);
	await capture(h, [], "unavailable");
	expect(await stateOf(h, "CF-INSIGHTS-01", key)).toBe("degraded");
	const diff = await h.query(omp, "CF-INSIGHTS-01", "diff", { key });
	expect(diff.ok && diff.result).toMatchObject({ removed: [] });
});

async function finding(h: Kit) {
	return must((await h.features.list("CF-INSIGHTS-02"))[0]);
}

test("Given a dismissed finding still present, when the next snapshot is taken, then it stays dismissed and is not reported as new.", async () => {
	const h = kit();
	await watching(h);
	await capture(h, [A]);
	await h.act(omp, "CF-INSIGHTS-02", (await finding(h)).key, "dismiss", { reason: "known" });
	const before = h.emitted.filter((entry) => entry.action === "insights.finding.opened").length;
	await capture(h, [A]);
	expect((await finding(h)).state).toBe("dismissed");
	expect(h.emitted.filter((entry) => entry.action === "insights.finding.opened").length).toBe(before);
});

test("Given a partial snapshot that omits an accepted finding's row, when findings are reconciled, then the finding stays accepted.", async () => {
	const h = kit();
	await watching(h);
	await capture(h, [A]);
	await h.act(omp, "CF-INSIGHTS-02", (await finding(h)).key, "accept");
	await capture(h, [], "partial");
	expect((await finding(h)).state).toBe("accepted");
	await capture(h, []);
	expect((await finding(h)).state).toBe("resolved");
});

async function rule(h: Kit, consecutive: number): Promise<string> {
	const made = await h.create(omp, "CF-INSIGHTS-03", { insightId: "stale-leases", column: "age_s", comparator: "gt", threshold: 100, consecutive });
	if (!made.ok) throw new Error(made.error);
	return made.record.key;
}

test("Given a rule needing two consecutive breaches, when only one snapshot breaches, then nothing fires.", async () => {
	const h = kit();
	await watching(h);
	const key = await rule(h, 2);
	await capture(h, [{ ...A, age_s: 500 }]);
	expect(await stateOf(h, "CF-INSIGHTS-03", key)).toBe("pending");
	await capture(h, [A]);
	expect(await stateOf(h, "CF-INSIGHTS-03", key)).toBe("armed");
	expect(h.emitted.some((entry) => entry.action === "insights.threshold.fired")).toBe(false);
});

test("Given a firing rule, when the insight turns unavailable, then no cleared event is emitted.", async () => {
	const h = kit();
	await watching(h);
	const key = await rule(h, 1);
	await capture(h, [{ ...A, age_s: 500 }]);
	await capture(h, [], "unavailable");
	expect(await stateOf(h, "CF-INSIGHTS-03", key)).toBe("firing");
	expect(h.emitted.some((entry) => entry.action === "insights.threshold.cleared")).toBe(false);
});
