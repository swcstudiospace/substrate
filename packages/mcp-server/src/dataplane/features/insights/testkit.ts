import type { SubstrateEvent, Surface } from "../../../types.ts";
import type { InsightAnswer } from "../../../insights/registry.ts";
import type { Actor, FeatureId, TestHarness, TestHarnessOptions } from "../../engine/types.ts";
import { testHarness } from "../../engine/testing.ts";
import { insightsModules } from "./index.ts";
import type { InsightsPorts } from "./ports.ts";
import type { Registered } from "./unregistered.ts";
import type { Row } from "./watch.ts";

export const omp: Actor = { surface: "omp", isOperator: false, isServer: false };
export const codex: Actor = { surface: "codex", isOperator: false, isServer: false };
export const operator: Actor = { surface: "claude-code", isOperator: true, isServer: false };

export const answer = (rows: readonly Row[], state: "ok" | "partial" | "unavailable" = "ok"): InsightAnswer => ({
	ok: true,
	id: "stale-leases",
	title: "stale leases",
	sources: [],
	state,
	...(state === "ok" ? {} : { reason: "source down" }),
	columns: ["graph_id", "node_id", "age_s"],
	rows: [...rows],
	summary: "",
	truncated: false,
});

export interface Kit extends TestHarness {
	clock: number;
	advance(ms: number): void;
	readonly ledger: SubstrateEvent[];
	/** Replaceable port behaviour. */
	readonly ports: { -readonly [K in keyof InsightsPorts]: InsightsPorts[K] };
}

export function kit(options: { registered?: Registered; substrate?: TestHarnessOptions["substrate"]; start?: string } = {}): Kit {
	const ledger: SubstrateEvent[] = [];
	const state = { clock: Date.parse(options.start ?? "2026-03-02T00:00:00.000Z") };
	const ports: Kit["ports"] = {
		catalog: () => [
			{ id: "stale-leases", requires: "surface" },
			{ id: "loop-cost", requires: "surface" },
		],
		run: async () => answer([]),
		graphs: async () => ({ ok: true, graphs: [] }),
		runOnGraphs: async (_deps, _caller, _insight, _args, graphs) => ({ answer: answer(graphs.map((graph) => ({ graph_id: graph.graph_id }))), perGraph: true }),
		memoryHealth: async () => null,
		objectives: async () => null,
		objectiveHistory: async () => null,
		fabric: async () => null,
		cacheCounters: async () => null,
		digestEntries: async () => [],
		rollupCount: async () => 0,
		writeRollup: async () => true,
	};
	const harness = testHarness(insightsModules(ports, options.registered), {
		now: () => new Date(state.clock),
		ledger,
		substrate: { memoryScopeView: () => ({ registry: new Map(), grants: [] }), ...options.substrate },
	});
	return {
		...harness,
		ledger,
		ports,
		get clock() {
			return state.clock;
		},
		set clock(value: number) {
			state.clock = value;
		},
		advance(ms) {
			state.clock += ms;
		},
	};
}

export function event(at: number, fields: Partial<SubstrateEvent> & { surface?: Surface } = {}): SubstrateEvent {
	return { id: `evt_${at}_${Math.random()}`, ts: new Date(at).toISOString(), surface: "omp", session_id: null, graph_id: null, node_id: null, linear_identifier: null, step: null, repo: null, branch: null, actor: "agent", kind: "note", summary: "", payload: {}, hash: "", prev: null, ...fields };
}

export async function stateOf(h: TestHarness, feature: FeatureId, key: string): Promise<string | undefined> {
	return (await h.features.get(feature, key))?.state;
}

export function must<T>(value: T | null | undefined): T {
	if (value === null || value === undefined) throw new Error("expected a value");
	return value;
}
