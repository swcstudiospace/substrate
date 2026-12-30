import { describe, expect, test } from "bun:test";
import type { EventFacts, FlagFacts } from "./sources.ts";
import { gone, NOW, ok, run } from "./testkit.ts";

async function answer(...args: Parameters<typeof run>) {
	const result = await run(...args);
	if (!result.ok) throw new Error(result.problem);
	return result;
}

const ago = (hours: number): string => new Date(NOW - hours * 3_600_000).toISOString();
const event = (over: Partial<EventFacts> = {}): EventFacts => ({
	ts: ago(1), surface: "omp", kind: "note", session_id: "s1", graph_id: null, node_id: null, repo: "o/r", summary: "",
	action: null, outcome: null, tool: null, duration_ms: null, recall5: null, ...over,
});
const flag = (name: string, over: Partial<FlagFacts> = {}): FlagFacts => ({ name, plane: "cache", default: "off", read_by: "service", set: false, policy: false, registered: true, ...over });

describe("batch 5 insights", () => {
	test("denial hotspots rank refusals and share each within its gate and dimension", async () => {
		const result = await answer("audit-denial-hotspots", {
			denials: () => ok([
				{ gate: "repo-scope", dimension: "reason", name: "not-granted", count: 3 },
				{ gate: "repo-scope", dimension: "reason", name: "no-repo", count: 1 },
				{ gate: "repo-scope", dimension: "route", name: "brief", count: 4 },
			]),
		});
		expect(result.rows.map((row) => [row["name"], row["share"]])).toEqual([["brief", 1], ["not-granted", 0.75], ["no-repo", 0.25]]);
		expect(result.summary).toStartWith("4 refusals");
		expect(await answer("audit-denial-hotspots", { denials: () => gone("repo-scope.off") })).toMatchObject({ state: "unavailable", reason: "denials: repo-scope.off" });
	});

	test("token inventory is joined to each surface's events", async () => {
		const tokenInventory = () => ok([{ surface: "omp", tokens: 2, operator_tokens: 1 }, { surface: "codex", tokens: 1, operator_tokens: 0 }]);
		const result = await answer("token-inventory-vs-usage", { tokenInventory, events: () => ok([event(), event({ session_id: "s2", ts: ago(3) })]) });
		expect(result.rows).toMatchObject([
			{ surface: "codex", events: 0, unused: true },
			{ surface: "omp", tokens: 2, events: 2, sessions: 2, last_event_at: ago(1), unused: false },
		]);
		const cut = await answer("token-inventory-vs-usage", { tokenInventory, events: () => Promise.resolve({ ok: true, data: [event()], partial: "window-full" }) });
		expect(cut.state).toBe("partial");
		expect(cut.rows.find((row) => row["surface"] === "codex")?.["unused"]).toBeNull();
		const blind = await answer("token-inventory-vs-usage", { tokenInventory, events: () => gone("all-repos-not-granted") });
		expect(blind.state).toBe("partial");
		expect(blind.rows[0]).toMatchObject({ events: null, unused: null });
	});

	test("surface adoption counts sessions, tools and share per surface", async () => {
		const result = await answer("surface-adoption-map", {
			events: () => ok([event({ tool: "brief" }), event({ tool: "brief", session_id: "s2" }), event({ tool: "retain" }), event({ surface: "codex", ts: ago(30) })]),
		});
		expect(result.rows).toMatchObject([
			{ surface: "omp", events: 3, share: 0.75, sessions: 2, tool_calls: 3, distinct_tools: 2, top_tool: "brief" },
			{ surface: "codex", events: 1, tool_calls: 0, top_tool: null },
		]);
		expect(await answer("surface-adoption-map", { events: () => gone("all-repos-not-granted") })).toMatchObject({ state: "unavailable", reason: "events: all-repos-not-granted" });
	});

	test("collector gaps join presence to the newest event of each surface", async () => {
		const events = () => ok([event(), event({ surface: "codex", ts: ago(48) })]);
		const result = await answer("collector-gap-detector", { events, presence: () => ok([{ surface: "codex" }, { surface: "grok" }, { surface: "omp" }]) });
		expect(result.rows.map((row) => [row["surface"], row["status"]])).toEqual([["codex", "present-silent"], ["grok", "present-silent"], ["omp", "reporting"]]);
		const blind = await answer("collector-gap-detector", { events, presence: () => gone("presence.off") });
		expect(blind.state).toBe("partial");
		expect(blind.rows[0]).toMatchObject({ surface: "codex", status: "quiet", present: null });
		const cut = await answer("collector-gap-detector", { events: () => Promise.resolve({ ok: true, data: [event()], partial: "window-full" }), presence: () => ok([{ surface: "grok" }]) });
		expect(cut.rows[0]).toMatchObject({ surface: "grok", status: "unseen-in-window" });
	});

	test("canary readings count the applied deploys since the previous one", async () => {
		const canaries = [event({ ts: ago(10), recall5: 0.6 }), event({ ts: ago(30), recall5: 0.9 })];
		const deploys = [event({ ts: ago(20), outcome: "applied" }), event({ ts: ago(15), outcome: "refused" })];
		const result = await answer("canary-trend-vs-deploy", { events: (window) => ok(window.action === "docs.canary" ? canaries : deploys) });
		expect(result.rows).toMatchObject([
			{ at: ago(10), change: -0.3, deploys_since_previous: 1, last_deploy_at: ago(20) },
			{ at: ago(30), change: null, deploys_since_previous: null, last_deploy_at: null },
		]);
		const blind = await answer("canary-trend-vs-deploy", { events: (window) => (window.action === "docs.canary" ? ok(canaries) : gone("timeout")) });
		expect(blind.state).toBe("partial");
		expect(blind.rows[0]).toMatchObject({ recall5: 0.6, deploys_since_previous: null });
	});

	test("config drift lists set flags and unregistered variables only", async () => {
		const result = await answer("config-drift-flag-registry", {
			flags: () => ok([flag("A"), flag("B", { set: true }), flag("SUBSTRATE_X", { plane: "unknown", set: true, registered: false })]),
		});
		expect(result.rows.map((row) => [row["name"], row["drift"]])).toEqual([["SUBSTRATE_X", "unregistered"], ["B", "set"]]);
		expect(await answer("config-drift-flag-registry", { flags: () => gone("timeout") })).toMatchObject({ state: "unavailable", reason: "flags: timeout" });
	});

	test("flag blast radius joins the flag's plane to its health", async () => {
		const flags = () => ok([flag("A", { plane: "recall" }), flag("B", { plane: "recall", set: true }), flag("C")]);
		const planes = () => ok([{ plane: "hindsight", ok: true, breaker: "closed", last_error_at: null }, { plane: "lightrag", ok: false, breaker: "open", last_error_at: NOW }]);
		const result = await answer("flag-blast-radius", { flags, planes }, { ref: "A" });
		expect(result.rows).toMatchObject([
			{ name: "A", relation: "named", plane_ok: false, breaker: "open", last_error_at: ago(0) },
			{ name: "B", relation: "same-plane", set: true, plane_ok: false },
		]);
		const blind = await answer("flag-blast-radius", { flags, planes: () => gone("timeout") }, { ref: "cache" });
		expect(blind.state).toBe("partial");
		expect(blind.rows).toMatchObject([{ name: "C", relation: "in-plane", plane_ok: null }]);
		expect(await answer("flag-blast-radius", { flags, planes })).toMatchObject({ state: "unavailable", reason: "ref: name a flag or a plane" });
	});
});
