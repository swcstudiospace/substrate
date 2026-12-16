/**
 * The recall source bandit (MF8). The sampler and the weight choice are pure functions of an injected rng, so every draw here is
 * deterministic. The Dragonfly and snapshot paths run against fakes that answer the same scripts the bandit sends, with the same
 * Redis semantics (HINCRBYFLOAT, HMGET, HSETNX).
 */
import { describe, expect, test } from "bun:test";
import { RECALL_SOURCE_NAMES, type RecallSourceMix, staticSourceMix } from "./brief-recall-intent.ts";
import { type ParityReport, scoreParity } from "./anda/reliability.ts";
import {
	applyOutcome,
	applyParityReport,
	applyReward,
	BANDIT_READ_DEADLINE_MS,
	type BanditArm,
	type BanditArmWrite,
	type BanditCache,
	type BanditDeps,
	type BanditSnapshotRow,
	type BanditSnapshotStore,
	BANDIT_READ_SCRIPT,
	BANDIT_RECORD_SCRIPT,
	BANDIT_SEED_SCRIPT,
	chooseSourceWeights,
	loadBanditArms,
	recordBanditOutcome,
	recordBanditReward,
	sampleBeta,
} from "./recall-bandit.ts";

/** A 32-bit linear congruential generator in [0, 1): the same seed gives the same draws. */
function seeded(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
		return state / 2 ** 32;
	};
}

const STATIC = staticSourceMix("factual");

/** Two hundred successes for hindsight and two hundred failures for every other source: a bandit that has clearly learned. */
function learnedHindsight(): ReadonlyMap<string, BanditArm> {
	const arms = new Map<string, BanditArm>([["factual:hindsight", { alpha: 201, beta: 1 }]]);
	for (const source of RECALL_SOURCE_NAMES) if (source !== "hindsight") arms.set(`factual:${source}`, { alpha: 1, beta: 201 });
	return arms;
}

function sum(mix: RecallSourceMix): number {
	return RECALL_SOURCE_NAMES.reduce((total, source) => total + mix[source], 0);
}

describe("applyReward and applyOutcome", () => {
	test("a graded reward adds its fraction to alpha and the rest to beta", () => {
		const arms = applyReward(new Map(), { intent: "doc", source: "hindsight", success: 0.8 });
		expect(arms.get("doc:hindsight")?.alpha).toBeCloseTo(1.8, 12);
		expect(arms.get("doc:hindsight")?.beta).toBeCloseTo(1.2, 12);
	});

	test("helpful and used count as successes; ignored and contradicted count as failures", () => {
		const after = (outcome: "helpful" | "used" | "ignored" | "contradicted") =>
			applyOutcome(new Map(), { intent: "causal", source: "anda", outcome }).get("causal:anda");
		expect(after("helpful")).toEqual({ alpha: 2, beta: 1 });
		expect(after("used")).toEqual({ alpha: 2, beta: 1 });
		expect(after("ignored")).toEqual({ alpha: 1, beta: 2 });
		expect(after("contradicted")).toEqual({ alpha: 1, beta: 2 });
	});

	test("counts add up across outcomes on one arm", () => {
		let arms: ReadonlyMap<string, BanditArm> = new Map();
		for (const outcome of ["helpful", "used", "ignored", "helpful", "contradicted"] as const) {
			arms = applyOutcome(arms, { intent: "doc", source: "lightrag", outcome });
		}
		expect(arms.get("doc:lightrag")).toEqual({ alpha: 4, beta: 3 });
	});

	test("the input map is not changed", () => {
		const before: ReadonlyMap<string, BanditArm> = new Map([["doc:lightrag", { alpha: 5, beta: 5 }]]);
		const after = applyOutcome(before, { intent: "doc", source: "lightrag", outcome: "helpful" });
		expect(before.get("doc:lightrag")).toEqual({ alpha: 5, beta: 5 });
		expect(after.get("doc:lightrag")).toEqual({ alpha: 6, beta: 5 });
		expect(after).not.toBe(before);
	});
});

describe("sampleBeta", () => {
	test("the mean of many draws is alpha over alpha plus beta", () => {
		const rng = seeded(7);
		let total = 0;
		const draws = 20_000;
		for (let i = 0; i < draws; i++) total += sampleBeta(20, 80, rng);
		expect(Math.abs(total / draws - 0.2)).toBeLessThan(0.01);
	});

	test("every draw lies in (0, 1)", () => {
		const rng = seeded(11);
		for (let i = 0; i < 2_000; i++) {
			const value = sampleBeta(1.5, 0.5, rng);
			expect(value).toBeGreaterThan(0);
			expect(value).toBeLessThan(1);
		}
	});
});

describe("chooseSourceWeights", () => {
	test("off returns the static mix and draws nothing", () => {
		let draws = 0;
		const result = chooseSourceWeights({
			intent: "factual",
			staticWeights: STATIC,
			arms: learnedHindsight(),
			minSamples: 0,
			floor: 0.05,
			mode: "off",
			rng: () => {
				draws += 1;
				return 0.5;
			},
		});
		expect(result).toEqual({ weights: STATIC, wouldChange: false });
		expect(draws).toBe(0);
	});

	test("below minSamples the static mix is returned in every mode", () => {
		const arms = new Map<string, BanditArm>([["factual:hindsight", { alpha: 11, beta: 1 }]]);
		for (const mode of ["shadow", "enforce"] as const) {
			const result = chooseSourceWeights({ intent: "factual", staticWeights: STATIC, arms, minSamples: 30, floor: 0.05, mode, rng: seeded(3) });
			expect(result).toEqual({ weights: STATIC, wouldChange: false });
		}
	});

	test("with no outcome at all the static mix is returned, even when minSamples is zero", () => {
		const result = chooseSourceWeights({ intent: "factual", staticWeights: STATIC, arms: new Map(), minSamples: 0, floor: 0.05, mode: "enforce", rng: seeded(3) });
		expect(result).toEqual({ weights: STATIC, wouldChange: false });
	});

	test("shadow returns the static mix, and reports the change enforce would make on the same draw", () => {
		const arms = learnedHindsight();
		for (let seed = 1; seed <= 20; seed++) {
			const shadow = chooseSourceWeights({ intent: "factual", staticWeights: STATIC, arms, minSamples: 30, floor: 0.05, mode: "shadow", rng: seeded(seed) });
			const enforce = chooseSourceWeights({ intent: "factual", staticWeights: STATIC, arms, minSamples: 30, floor: 0.05, mode: "enforce", rng: seeded(seed) });
			expect(shadow.weights).toEqual(STATIC);
			expect(shadow.wouldChange).toBe(enforce.wouldChange);
			expect(shadow.wouldChange).toBe(true);
		}
	});

	test("enforce moves weight toward the source that keeps succeeding", () => {
		const arms = learnedHindsight();
		let total = 0;
		const runs = 200;
		for (let seed = 1; seed <= runs; seed++) {
			total += chooseSourceWeights({ intent: "factual", staticWeights: STATIC, arms, minSamples: 30, floor: 0.05, mode: "enforce", rng: seeded(seed) }).weights.hindsight;
		}
		expect(total / runs).toBeGreaterThan(0.6);
	});

	test("enforce never gives a source less than the floor, and the weights sum to one", () => {
		const arms = learnedHindsight();
		for (let seed = 1; seed <= 300; seed++) {
			const { weights } = chooseSourceWeights({ intent: "factual", staticWeights: STATIC, arms, minSamples: 30, floor: 0.15, mode: "enforce", rng: seeded(seed) });
			for (const source of RECALL_SOURCE_NAMES) expect(weights[source]).toBeGreaterThanOrEqual(0.15 - 1e-12);
			expect(Math.abs(sum(weights) - 1)).toBeLessThan(1e-9);
		}
	});

	test("a floor above one fifth is capped there, since five floors cannot exceed one", () => {
		const { weights } = chooseSourceWeights({ intent: "factual", staticWeights: STATIC, arms: learnedHindsight(), minSamples: 30, floor: 0.9, mode: "enforce", rng: seeded(5) });
		for (const source of RECALL_SOURCE_NAMES) expect(weights[source]).toBeGreaterThanOrEqual(0.2 - 1e-12);
		expect(Math.abs(sum(weights) - 1)).toBeLessThan(1e-9);
	});
});

/**
 * A Dragonfly hash of masses, answering the scripts the bandit sends with their Redis semantics: HINCRBYFLOAT adds, HMGET reads
 * (null when unset), and HSETNX sets only an absent field.
 */
function fakeCache(options: { failWith?: string } = {}) {
	const hash = new Map<string, number>();
	const cache: BanditCache = {
		async script(script, _keys, args) {
			if (options.failWith !== undefined) return { ok: false, reason: options.failWith };
			if (script === BANDIT_RECORD_SCRIPT) {
				const [success = "", failure = "", successIncrement = "0", failureIncrement = "0"] = args;
				hash.set(success, (hash.get(success) ?? 0) + Number(successIncrement));
				hash.set(failure, (hash.get(failure) ?? 0) + Number(failureIncrement));
				return { ok: true, value: [String(hash.get(success)), String(hash.get(failure))] };
			}
			if (script === BANDIT_READ_SCRIPT) {
				return { ok: true, value: args.map((field) => (hash.has(field) ? String(hash.get(field)) : null)) };
			}
			if (script === BANDIT_SEED_SCRIPT) {
				for (let i = 0; i < args.length; i += 2) {
					const field = args[i] ?? "";
					if (!hash.has(field)) hash.set(field, Number(args[i + 1] ?? 0));
				}
				return { ok: true, value: 1 };
			}
			return { ok: false, reason: "unknown script" };
		},
	};
	return { cache, hash };
}

/** A snapshot store holding `rows` for every intent. `failWith` makes the reads or the writes throw. */
function snapshotSpy(options: { rows?: ReadonlyArray<BanditSnapshotRow>; readFails?: boolean; writeFails?: boolean } = {}) {
	const writes: BanditArmWrite[] = [];
	const reads = { count: 0 };
	const snapshot: BanditSnapshotStore = {
		async recordBanditArm(write) {
			if (options.writeFails === true) throw new Error("relation missing");
			writes.push(write);
		},
		async readBanditArms() {
			reads.count += 1;
			if (options.readFails === true) throw new Error("relation missing");
			return options.rows ?? [];
		},
	};
	return { snapshot, writes, reads };
}

function depsFor(cache: BanditCache, snapshot: BanditSnapshotStore | null, logged: string[]): BanditDeps {
	return { cache, snapshot, log: (line) => logged.push(line), now: () => 1_000 };
}

describe("recording outcomes and loading arms", () => {
	test("a helpful outcome counts a success, and the arm reads back with it", async () => {
		const { cache } = fakeCache();
		const logged: string[] = [];
		const deps = depsFor(cache, null, logged);
		await recordBanditOutcome(deps, "shadow", { intent: "factual", source: "hindsight", outcome: "helpful" });
		const arms = await loadBanditArms(deps, "factual", ["hindsight", "lightrag"]);
		expect(arms.get("factual:hindsight")).toEqual({ alpha: 2, beta: 1 });
		expect(arms.has("factual:lightrag")).toBe(false);
		expect(logged).toHaveLength(0);
	});

	test("a contradicted outcome counts a failure", async () => {
		const { cache } = fakeCache();
		const deps = depsFor(cache, null, []);
		await recordBanditOutcome(deps, "enforce", { intent: "doc", source: "lightrag", outcome: "contradicted" });
		expect((await loadBanditArms(deps, "doc", ["lightrag"])).get("doc:lightrag")).toEqual({ alpha: 1, beta: 2 });
	});

	test("mode off writes nothing and upserts no snapshot", async () => {
		const { cache, hash } = fakeCache();
		const { snapshot, writes } = snapshotSpy();
		await recordBanditOutcome(depsFor(cache, snapshot, []), "off", { intent: "factual", source: "hindsight", outcome: "helpful" });
		expect(hash.size).toBe(0);
		expect(writes).toHaveLength(0);
	});

	test("the snapshot receives the arm's counts after each outcome", async () => {
		const { cache } = fakeCache();
		const { snapshot, writes } = snapshotSpy();
		const deps = depsFor(cache, snapshot, []);
		await recordBanditOutcome(deps, "shadow", { intent: "factual", source: "hindsight", outcome: "helpful" });
		await recordBanditOutcome(deps, "shadow", { intent: "factual", source: "hindsight", outcome: "helpful" });
		await recordBanditOutcome(deps, "shadow", { intent: "factual", source: "hindsight", outcome: "ignored" });
		expect(writes.map((write) => [write.alpha, write.beta])).toEqual([
			[2, 1],
			[3, 1],
			[3, 2],
		]);
		expect(writes[2]).toMatchObject({ intent: "factual", source: "hindsight", atMs: 1_000 });
	});

	test("a failed write logs its reason and does not throw", async () => {
		const logged: string[] = [];
		const { cache } = fakeCache({ failWith: "connection reset" });
		await expect(recordBanditOutcome(depsFor(cache, null, logged), "shadow", { intent: "doc", source: "lightrag", outcome: "used" })).resolves.toBeUndefined();
		expect(logged.join("\n")).toContain("reward not recorded (connection reset)");
	});

	test("a failed snapshot write logs its reason and keeps the counts in the state", async () => {
		const logged: string[] = [];
		const { cache, hash } = fakeCache();
		const { snapshot } = snapshotSpy({ writeFails: true });
		await recordBanditOutcome(depsFor(cache, snapshot, logged), "shadow", { intent: "doc", source: "lightrag", outcome: "used" });
		expect(hash.get("doc:lightrag:s")).toBe(1);
		expect(logged.join("\n")).toContain("snapshot not written");
	});

	test("a reward write that never resolves returns within the deadline, and logs why", async () => {
		const logged: string[] = [];
		const cache: BanditCache = { script: () => new Promise(() => {}) };
		const started = performance.now();
		await recordBanditOutcome(depsFor(cache, null, logged), "shadow", { intent: "doc", source: "lightrag", outcome: "helpful" });
		const elapsed = performance.now() - started;
		expect(elapsed).toBeLessThan(BANDIT_READ_DEADLINE_MS + 750);
		expect(logged.join("\n")).toContain("reward not recorded (deadline of 250 ms exceeded)");
	});

	test("a snapshot upsert that never resolves returns within the deadline, and the counts stay in the state", async () => {
		const logged: string[] = [];
		const { cache, hash } = fakeCache();
		const snapshot: BanditSnapshotStore = { recordBanditArm: () => new Promise(() => {}), readBanditArms: async () => [] };
		const started = performance.now();
		await recordBanditOutcome(depsFor(cache, snapshot, logged), "shadow", { intent: "doc", source: "lightrag", outcome: "used" });
		const elapsed = performance.now() - started;
		expect(elapsed).toBeLessThan(BANDIT_READ_DEADLINE_MS + 750);
		expect(hash.get("doc:lightrag:s")).toBe(1);
		expect(logged.join("\n")).toContain("snapshot not written (deadline of 250 ms exceeded)");
	});

	test("arms read back from the state move the weights under enforce", async () => {
		const { cache } = fakeCache();
		const deps = depsFor(cache, null, []);
		for (let i = 0; i < 40; i++) await recordBanditOutcome(deps, "enforce", { intent: "factual", source: "hindsight", outcome: "helpful" });
		const arms = await loadBanditArms(deps, "factual", RECALL_SOURCE_NAMES);
		const { weights, wouldChange } = chooseSourceWeights({ intent: "factual", staticWeights: STATIC, arms, minSamples: 30, floor: 0.05, mode: "enforce", rng: seeded(9) });
		expect(wouldChange).toBe(true);
		expect(weights.hindsight).toBeGreaterThan(STATIC.hindsight);
	});
});

describe("cold start: restoring the arms from the snapshot", () => {
	test("an empty hash plus a snapshot row yields the snapshot arms, and seeds the hash with them", async () => {
		const { cache, hash } = fakeCache();
		const { snapshot } = snapshotSpy({ rows: [{ source: "hindsight", alpha: 40.5, beta: 9.25 }] });
		const arms = await loadBanditArms(depsFor(cache, snapshot, []), "factual", RECALL_SOURCE_NAMES);
		expect(arms.size).toBe(1);
		expect(arms.get("factual:hindsight")).toEqual({ alpha: 40.5, beta: 9.25 });
		expect(hash.get("factual:hindsight:s")).toBeCloseTo(39.5, 12);
		expect(hash.get("factual:hindsight:f")).toBeCloseTo(8.25, 12);
	});

	test("a reward after a restore adds to the restored mass, not to a fresh prior", async () => {
		const { cache } = fakeCache();
		const { snapshot } = snapshotSpy({ rows: [{ source: "hindsight", alpha: 40, beta: 10 }] });
		const deps = depsFor(cache, snapshot, []);
		await loadBanditArms(deps, "factual", RECALL_SOURCE_NAMES);
		await recordBanditOutcome(deps, "enforce", { intent: "factual", source: "hindsight", outcome: "helpful" });
		expect((await loadBanditArms(deps, "factual", RECALL_SOURCE_NAMES)).get("factual:hindsight")).toEqual({ alpha: 41, beta: 10 });
	});

	test("an unreadable hash restores the snapshot arms without seeding, and logs why", async () => {
		const logged: string[] = [];
		const { cache, hash } = fakeCache({ failWith: "cache off" });
		const { snapshot } = snapshotSpy({ rows: [{ source: "anda", alpha: 7, beta: 3 }] });
		const arms = await loadBanditArms(depsFor(cache, snapshot, logged), "factual", RECALL_SOURCE_NAMES);
		expect(arms.get("factual:anda")).toEqual({ alpha: 7, beta: 3 });
		expect(hash.size).toBe(0);
		expect(logged.join("\n")).toContain("state not read (cache off)");
	});

	test("a hash that already holds the intent's arms is served as it is, and the snapshot is not read", async () => {
		const { cache } = fakeCache();
		const { snapshot, reads } = snapshotSpy({ rows: [{ source: "hindsight", alpha: 99, beta: 99 }] });
		const deps = depsFor(cache, snapshot, []);
		await recordBanditOutcome(deps, "enforce", { intent: "factual", source: "hindsight", outcome: "used" });
		const arms = await loadBanditArms(deps, "factual", RECALL_SOURCE_NAMES);
		expect(arms.get("factual:hindsight")).toEqual({ alpha: 2, beta: 1 });
		expect(reads.count).toBe(0);
	});

	test("a snapshot read that fails serves the prior: no arms, so the static mix", async () => {
		const logged: string[] = [];
		const { cache } = fakeCache();
		const { snapshot } = snapshotSpy({ readFails: true });
		const arms = await loadBanditArms(depsFor(cache, snapshot, logged), "factual", RECALL_SOURCE_NAMES);
		expect(arms.size).toBe(0);
		expect(logged.join("\n")).toContain("snapshot not read (call failed); serving the static mix");
	});

	test("a Dragonfly read that never resolves serves the prior within the deadline", async () => {
		const logged: string[] = [];
		const cache: BanditCache = { script: () => new Promise(() => {}) };
		const started = performance.now();
		const arms = await loadBanditArms(depsFor(cache, null, logged), "factual", RECALL_SOURCE_NAMES);
		const elapsed = performance.now() - started;
		expect(arms.size).toBe(0);
		expect(elapsed).toBeGreaterThanOrEqual(BANDIT_READ_DEADLINE_MS - 25);
		expect(elapsed).toBeLessThan(BANDIT_READ_DEADLINE_MS + 750);
		expect(logged.join("\n")).toContain("state not read (deadline of 250 ms exceeded)");
	});

	test("a snapshot read that never resolves serves the prior within the deadline", async () => {
		const logged: string[] = [];
		const { cache } = fakeCache();
		const snapshot: BanditSnapshotStore = { recordBanditArm: async () => {}, readBanditArms: () => new Promise(() => {}) };
		const started = performance.now();
		const arms = await loadBanditArms(depsFor(cache, snapshot, logged), "factual", RECALL_SOURCE_NAMES);
		const elapsed = performance.now() - started;
		expect(arms.size).toBe(0);
		expect(elapsed).toBeLessThan(BANDIT_READ_DEADLINE_MS + 750);
		expect(logged.join("\n")).toContain("snapshot not read (deadline of 250 ms exceeded); serving the static mix");
	});

	test("a restore whose seed never resolves still serves the restored arms within the deadline", async () => {
		const logged: string[] = [];
		const base = fakeCache().cache;
		const cache: BanditCache = {
			script: (script, keys, args) => (script === BANDIT_SEED_SCRIPT ? new Promise(() => {}) : base.script(script, keys, args)),
		};
		const { snapshot } = snapshotSpy({ rows: [{ source: "hindsight", alpha: 5, beta: 2 }] });
		const started = performance.now();
		const arms = await loadBanditArms(depsFor(cache, snapshot, logged), "factual", RECALL_SOURCE_NAMES);
		const elapsed = performance.now() - started;
		expect(arms.get("factual:hindsight")).toEqual({ alpha: 5, beta: 2 });
		expect(elapsed).toBeLessThan(BANDIT_READ_DEADLINE_MS + 750);
		expect(logged.join("\n")).toContain("restored arms not seeded (deadline of 250 ms exceeded)");
	});

	test("the snapshot is only read for the intent asked for, so rows of other sources do not leak in", async () => {
		const { cache } = fakeCache();
		const { snapshot } = snapshotSpy({ rows: [{ source: "databend", alpha: 4, beta: 2 }, { source: "not-a-source", alpha: 9, beta: 9 }] });
		const arms = await loadBanditArms(depsFor(cache, snapshot, []), "doc", RECALL_SOURCE_NAMES);
		expect([...arms.keys()]).toEqual(["doc:databend"]);
	});
});

describe("the F20 parity feed", () => {
	/** Parity over one golden query: anda returns all five expected concepts, hindsight four of them, lightrag none. */
	function parityReport(): ParityReport {
		return scoreParity([{ query: "where is the runbook", expectedConcepts: ["a", "b", "c", "d", "e"] }], {
			anda: [{ query: "where is the runbook", concepts: ["a", "b", "c", "d", "e"] }],
			hindsight: [{ query: "where is the runbook", concepts: ["a", "b", "c", "d", "x"] }],
			lightrag: [],
		});
	}

	test("a parity report with recallAtK 0.8 for hindsight under an intent label moves that arm's alpha by 0.8 and beta by 0.2", async () => {
		const { cache } = fakeCache();
		const deps = depsFor(cache, null, []);
		const report = parityReport();
		expect(report.stores.find((row) => row.store === "hindsight")?.recallAtK).toBe(0.8);
		await applyParityReport(deps, "enforce", { intent: "doc", report });
		const arms = await loadBanditArms(deps, "doc", RECALL_SOURCE_NAMES);
		expect(arms.get("doc:hindsight")?.alpha).toBeCloseTo(1.8, 12);
		expect(arms.get("doc:hindsight")?.beta).toBeCloseTo(1.2, 12);
	});

	test("each parity store feeds its own source, and databend and greptime receive none", async () => {
		const { cache } = fakeCache();
		const deps = depsFor(cache, null, []);
		await applyParityReport(deps, "shadow", { intent: "doc", report: parityReport() });
		const arms = await loadBanditArms(deps, "doc", RECALL_SOURCE_NAMES);
		expect(arms.get("doc:anda")).toEqual({ alpha: 2, beta: 1 });
		expect(arms.get("doc:lightrag")).toEqual({ alpha: 1, beta: 2 });
		expect(arms.has("doc:databend")).toBe(false);
		expect(arms.has("doc:greptime")).toBe(false);
	});

	test("a vacuous report, with no expected concepts, feeds nothing", async () => {
		const logged: string[] = [];
		const { cache, hash } = fakeCache();
		const report = scoreParity([], { anda: [], hindsight: [], lightrag: [] });
		await applyParityReport(depsFor(cache, null, logged), "enforce", { intent: "doc", report });
		expect(hash.size).toBe(0);
		expect(logged.join("\n")).toContain("nothing learned");
	});

	test("a score outside [0, 1] is logged and skipped, and the other stores still feed", async () => {
		const logged: string[] = [];
		const { cache, hash } = fakeCache();
		const report: ParityReport = {
			stores: [
				{ store: "hindsight", hits: 0, total: 1, recallAtK: 1.5, missingQueries: 0 },
				{ store: "anda", hits: 1, total: 1, recallAtK: 1, missingQueries: 0 },
			],
			queries: 1,
			totalExpected: 1,
		};
		await applyParityReport(depsFor(cache, null, logged), "enforce", { intent: "doc", report });
		expect(hash.has("doc:hindsight:s")).toBe(false);
		expect(hash.get("doc:anda:s")).toBe(1);
		expect(logged.join("\n")).toContain("hindsight not recorded (recallAtK 1.5 is outside [0, 1])");
	});

	test("mode off writes no parity reward", async () => {
		const { cache, hash } = fakeCache();
		await applyParityReport(depsFor(cache, null, []), "off", { intent: "doc", report: parityReport() });
		expect(hash.size).toBe(0);
	});

	test("a graded reward written by recordBanditReward reads back as its fraction", async () => {
		const { cache } = fakeCache();
		const deps = depsFor(cache, null, []);
		await recordBanditReward(deps, "shadow", { intent: "doc", source: "lightrag", success: 0.25 });
		const arm = (await loadBanditArms(deps, "doc", ["lightrag"])).get("doc:lightrag");
		expect(arm?.alpha).toBeCloseTo(1.25, 12);
		expect(arm?.beta).toBeCloseTo(1.75, 12);
	});
});
