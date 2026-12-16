import { describe, expect, test } from "bun:test";
import type { NexusPort, NexusResult, ObserveInput, RecallOutput } from "./anda/port.ts";
import { CognitionRuntime, type CognitionDeps } from "./cognition-runtime.ts";
import { loadCognitionSettings } from "./cognition-settings.ts";
import { classifyMemory } from "./memory-class.ts";
import { PlaneConfigError } from "./planes/plane-kit.ts";
import type { MemoryEntry } from "./types.ts";

const NOW = Date.parse("2026-12-16T00:00:00Z");
const entry = (id: string, writer: string, text: string, kind = "fact", created = "2026-12-15T00:00:00Z"): MemoryEntry =>
	({ id, scope: "global", kind, text, writer, actor: "agent", trust: "verified", ttl: "forever", created, version: 1, entry_hash: `h${id}`, needs_reverification: false }) as unknown as MemoryEntry;

function rig(env: Record<string, string>, recent: MemoryEntry[] = [], over: Partial<CognitionDeps> = {}) {
	const observed: ObserveInput[] = [];
	let recalls = 0;
	const port = {
		observe: async (i: ObserveInput) => { observed.push(i); return { ok: true, value: { receiptId: "r", formed: 1 } } as NexusResult<{ receiptId: string; formed: number }>; },
		recall: async () => { recalls += 1; return { ok: true, value: { hits: [{ concept: "SPE-1 plan", text: "Claimed and finished with a handoff", score: 0.8, actor: null, provenance: "r1" }], briefing: null } } as NexusResult<RecallOutput>; },
	} as unknown as NexusPort;
	const deps: CognitionDeps = {
		settings: loadCognitionSettings(env),
		port,
		recentEntries: async () => recent,
		embed: async (texts) => texts.map((t) => (t.startsWith("deploy") ? [1, 0.01 * t.length] : [0, 1])),
		kindClasses: async () => new Map([["decision", { halfLifeS: 30 * 86400, utility: 0.9 }]]),
		spaceFor: (w) => (w === "nobody" ? null : `sub-${w}`),
		now: () => NOW,
		...over,
	};
	return { rt: new CognitionRuntime(deps), observed, get recalls() { return recalls; } };
}

describe("settings", () => {
	test("everything off by default; a bad mode names the variable", () => {
		expect(loadCognitionSettings({})).toEqual({ retainClass: "off", consolidate: "off", planHint: false, calibration: false, reinforce: false });
		expect(() => loadCognitionSettings({ SUBSTRATE_CONSOLIDATE: "on" })).toThrow(PlaneConfigError);
		expect(() => loadCognitionSettings({ SUBSTRATE_RETAIN_CLASS: "maybe" })).toThrow("SUBSTRATE_RETAIN_CLASS");
	});
});

describe("plan hint (NF18)", () => {
	test("off: no recall is made; on: the hint carries the Nexus assertion and the counters move", async () => {
		const off = rig({});
		expect(await off.rt.hintFor("sub-omp", { linear_identifier: "SPE-1", node_id: "n" })).toBeNull();
		expect(off.recalls).toBe(0);
		const on = rig({ SUBSTRATE_PLAN_HINT: "on" });
		const hint = await on.rt.hintFor("sub-omp", { linear_identifier: "SPE-1", node_id: "n" });
		expect(hint?.similar[0]?.concept).toBe("SPE-1 plan");
		expect(on.rt.stats().planHint).toEqual({ requests: 1, hinted: 1 });
	});
});

describe("calibration (NF19) and retain class tally (NF16)", () => {
	test("verdicts only count when the switch is on", () => {
		const off = rig({});
		off.rt.observeVerdict("lightrag", 0.9, 0);
		expect(off.rt.stats().calibration).toEqual([]);
		const on = rig({ SUBSTRATE_CALIBRATION: "on" });
		on.rt.observeVerdict("lightrag", 0.9, 0);
		expect(on.rt.stats().calibration[0]).toMatchObject({ source: "lightrag", samples: 1, brier: expect.closeTo(0.81, 10), verdict: "unknown" });
	});
	test("class verdicts are tallied", () => {
		const { rt } = rig({ SUBSTRATE_RETAIN_CLASS: "shadow" });
		rt.noteClass(classifyMemory({ kind: "fact", text: "careful, this breaks" }));
		expect(rt.stats().retainClass).toMatchObject({ mode: "shadow", total: 1, disagreements: 1, counts: { gotcha: 1 } });
	});
});

describe("consolidation round (NF17)", () => {
	const recent = [entry("1", "omp", "deploy step one"), entry("2", "omp", "deploy step two"), entry("3", "omp", "deploy step 3"), entry("4", "omp", "unrelated thing"), entry("5", "nobody", "deploy a"), entry("6", "nobody", "deploy b"), entry("7", "nobody", "deploy c")];
	test("off runs nothing, shadow plans and writes nothing, enforce observes into the writer's own space only", async () => {
		const off = rig({}, recent);
		expect(await off.rt.consolidationRound()).toBeNull();
		const shadow = rig({ SUBSTRATE_CONSOLIDATE: "shadow" }, recent);
		expect(await shadow.rt.consolidationRound()).toMatchObject({ groups: 1, planned: 1, observed: 0 });
		expect(shadow.observed).toEqual([]);
		const enforce = rig({ SUBSTRATE_CONSOLIDATE: "enforce" }, recent);
		expect(await enforce.rt.consolidationRound()).toMatchObject({ planned: 1, observed: 1 });
		expect(enforce.observed).toHaveLength(1);
		expect(enforce.observed[0]).toMatchObject({ space: "sub-omp" });
		expect(enforce.observed[0]?.text).toContain("[sources: 1, 2, 3]");
		expect(enforce.rt.stats().consolidation).toMatchObject({ mode: "enforce", rounds: 1, observed: 1 });
	});
	test("embedding down or a throwing read never throws and writes nothing", async () => {
		const down = rig({ SUBSTRATE_CONSOLIDATE: "enforce" }, recent, { embed: async () => null });
		expect(await down.rt.consolidationRound()).toMatchObject({ planned: 0 });
		const boom = rig({ SUBSTRATE_CONSOLIDATE: "enforce" }, recent, { recentEntries: async () => { throw new Error("pg down"); } });
		expect(await boom.rt.consolidationRound()).toMatchObject({ planned: 0 });
		expect(down.observed.length + boom.observed.length).toBe(0);
	});
});

describe("reinforcement (NF20)", () => {
	const old = (id: string, days: number) => entry(id, "omp", "x", "decision", new Date(NOW - days * 86_400_000).toISOString());
	test("off lists nothing; on lists slipping high-utility entries once per cooldown and never writes", async () => {
		const off = rig({}, [old("a", 20)]);
		expect(await off.rt.reinforcementDue()).toEqual([]);
		const on = rig({ SUBSTRATE_REINFORCE: "on" }, [old("a", 20), old("fresh", 0), old("gone", 9000)]);
		const first = await on.rt.reinforcementDue();
		expect(first.map((d) => d.id)).toEqual(["a"]);
		expect(await on.rt.reinforcementDue()).toEqual([]);
		expect(on.rt.stats().reinforcement).toMatchObject({ enabled: true, rounds: 2 });
	});
	test("no decay state means nothing is due", async () => {
		const none = rig({ SUBSTRATE_REINFORCE: "on" }, [old("a", 20)], { kindClasses: async () => null });
		expect(await none.rt.reinforcementDue()).toEqual([]);
	});
});
