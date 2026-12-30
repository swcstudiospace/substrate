/**
 * Learned source weighting for the recall fan-out (v117 phase 113, MF8).
 *
 * Each `(intent, source)` pair is a Beta arm: `alpha = 1 + S` and `beta = 1 + F`, where `S` and `F` are the success and failure mass
 * reported for that arm. A reward `s` in [0, 1] adds `s` to `S` and `1 - s` to `F`. This is the fractional Beta-Bernoulli update:
 * a binary outcome is the case `s` in {0, 1}, and a graded score is a fraction of one success and of one failure. Two reward sources
 * feed the arms:
 *
 *   - MF6 verdicts (`recall-feedback.ts`): `helpful` and `used` are `s = 1`; `ignored` and `contradicted` are `s = 0`.
 *   - F20 parity (`anda/reliability.ts`): each store's `recallAtK` is the reward for its source, under the intent the caller labels the
 *     golden queries with (`applyParityReport`). The stores map one to one onto sources: `anda`, `hindsight` and `lightrag`. The
 *     `databend` and `greptime` sources have no parity score, so they receive MF6 verdicts only. A report with no expected concepts
 *     is vacuous (its recall is 1 by convention) and feeds nothing.
 *
 * For one intent the weights are drawn by Thompson sampling: one Beta draw per source, normalised, then mixed with a floor so no
 * source is starved.
 *
 * Modes (`SUBSTRATE_RECALL_BANDIT`). `off` never reads or writes the state. `shadow` reads the state, returns the static mix, and
 * reports whether `enforce` would have moved it. `enforce` returns the sampled mix. In every mode the static mix is returned
 * unchanged for an intent with fewer than `minSamples` outcomes, and with no outcome at all.
 *
 * State lives in one Dragonfly hash holding the success and failure mass of every arm. It is read and written through the
 * read-through cache's script call, so it shares that client, its command deadline and its breaker. Each write also upserts the
 * arm into `recall_bandit_snapshot`.
 *
 * Cold start (restore). When the hash holds no arm for an intent, or cannot be read, the arms are restored from
 * `recall_bandit_snapshot`. A restore seeds the hash with `HSETNX`, so a live counter is never overwritten, and then later rewards
 * add to the restored mass. When the snapshot cannot be read either, the arms are the prior and the static mix is served.
 *
 * Deadlines. Every read on the recall path has a per-call deadline, `BANDIT_READ_DEADLINE_MS`: the Dragonfly read, the cold-start seed
 * and the snapshot read. A read that has not answered by then is a failed read, and the prior is served.
 *
 * F20 feed: wired by PR #370 (v1.17 MF8). `applyParityReport` is the golden-set canary's `onParity` handler in service.ts, so a
 * canary run's per-intent parity feeds reach the bandit. The canary is behind `SUBSTRATE_CANARY_GOLDEN` (default off); with the
 * canary off, no feed arrives and the mix stays where the snapshot left it. (Corrected 2026-12-28: this comment previously said
 * the feed had no production caller, which stopped being true when #370 landed.)
 *
 * Reads and writes fail open: a failure is logged with its reason and the static mix is served.
 */
import { RECALL_SOURCE_NAMES, type RecallIntent, type RecallSourceMix, type RecallSourceName } from "./brief-recall-intent.ts";
import type { ScriptOutcome } from "./cache.ts";
import type { ParityReport, ParityStore } from "./anda/reliability.ts";
import type { RecallFeedbackOutcome } from "./recall-feedback.ts";

export type BanditMode = "off" | "shadow" | "enforce";

export interface BanditArm {
	readonly alpha: number;
	readonly beta: number;
}

/** Beta(1, 1): the uniform prior every arm starts from. */
export const BANDIT_PRIOR: BanditArm = { alpha: 1, beta: 1 };

/** The Dragonfly hash holding the masses. Outside the `substrate:v1:` cache namespace: it is learned state, not a cached answer. */
export const BANDIT_STATE_KEY = "substrate:recall-bandit:v1";

/**
 * Adds `ARGV[3]` to the success field `ARGV[1]` and `ARGV[4]` to the failure field `ARGV[2]`, then returns both masses. One round trip, so
 * the two fields move together.
 */
export const BANDIT_RECORD_SCRIPT = `redis.call("HINCRBYFLOAT", KEYS[1], ARGV[1], ARGV[3]); redis.call("HINCRBYFLOAT", KEYS[1], ARGV[2], ARGV[4]); return redis.call("HMGET", KEYS[1], ARGV[1], ARGV[2])`;

/** Returns the fields named in `ARGV`, in order. */
export const BANDIT_READ_SCRIPT = `return redis.call("HMGET", KEYS[1], unpack(ARGV))`;

/** Sets each field in `ARGV` (field, value pairs) only where it is absent, so a restore never overwrites a live counter. */
export const BANDIT_SEED_SCRIPT = `for i = 1, #ARGV, 2 do redis.call("HSETNX", KEYS[1], ARGV[i], ARGV[i + 1]) end; return 1`;

/**
 * Bounds the gamma rejection loop. For a uniform source the loop accepts on almost every try, so the bound is reached only by a
 * degenerate `rng`, which then gets the shape itself rather than an endless loop.
 */
const MAX_GAMMA_TRIES = 64;

/** Two weights closer than this are the same weight, so `wouldChange` ignores float noise. */
const WOULD_CHANGE_EPSILON = 1e-12;

/**
 * The most a recall waits for one bandit read (the Dragonfly arms, the cold-start seed, or the snapshot arms). Past it the read is a
 * failed read and the prior is served, so a slow store cannot slow a recall.
 */
export const BANDIT_READ_DEADLINE_MS = 250;

type Settled<T> = { ok: true; value: T } | { ok: false; reason: string };

/**
 * `call` settled within `BANDIT_READ_DEADLINE_MS`. A call that rejects, or does not settle in time, is `ok: false` with a fixed reason,
 * so no store error text reaches the log. The call itself is not cancelled; its later outcome is ignored.
 */
async function settleWithin<T>(read: Promise<T>): Promise<Settled<T>> {
	const { promise: expired, resolve: expire } = Promise.withResolvers<Settled<T>>();
	const timer = setTimeout(() => expire({ ok: false, reason: `deadline of ${BANDIT_READ_DEADLINE_MS} ms exceeded` }), BANDIT_READ_DEADLINE_MS);
	const answered = read.then(
		(value): Settled<T> => ({ ok: true, value }),
		(): Settled<T> => ({ ok: false, reason: "call failed" }),
	);
	try {
		return await Promise.race([answered, expired]);
	} finally {
		clearTimeout(timer);
	}
}

/** The bandit source each parity store trains. Typed over the closed store list, so a store added to F20 fails to compile here until mapped. */
const PARITY_SOURCE: Readonly<Record<ParityStore, RecallSourceName>> = { anda: "anda", hindsight: "hindsight", lightrag: "lightrag" };

export function armKey(intent: RecallIntent, source: RecallSourceName): string {
	return `${intent}:${source}`;
}

/** The arms after one graded reward `success` in [0, 1]: alpha gains `success`, beta gains `1 - success`. The input map is not changed. */
export function applyReward(arms: ReadonlyMap<string, BanditArm>, input: { intent: RecallIntent; source: RecallSourceName; success: number }): ReadonlyMap<string, BanditArm> {
	const key = armKey(input.intent, input.source);
	const current = arms.get(key) ?? BANDIT_PRIOR;
	const updated = new Map(arms);
	updated.set(key, { alpha: current.alpha + input.success, beta: current.beta + (1 - input.success) });
	return updated;
}

/** The arms after one MF6 outcome: a success for `helpful` and `used`, a failure for `ignored` and `contradicted`. */
export function applyOutcome(arms: ReadonlyMap<string, BanditArm>, input: { intent: RecallIntent; source: RecallSourceName; outcome: RecallFeedbackOutcome }): ReadonlyMap<string, BanditArm> {
	return applyReward(arms, { intent: input.intent, source: input.source, success: outcomeSuccess(input.outcome) });
}

function outcomeSuccess(outcome: RecallFeedbackOutcome): number {
	return outcome === "helpful" || outcome === "used" ? 1 : 0;
}

/** A uniform draw kept strictly above zero, so that logarithms and roots stay finite. */
function positiveUniform(rng: () => number): number {
	return Math.max(rng(), Number.MIN_VALUE);
}

/** A standard normal draw by Box-Muller over two uniforms. */
function normalDraw(rng: () => number): number {
	return Math.sqrt(-2 * Math.log(positiveUniform(rng))) * Math.cos(2 * Math.PI * rng());
}

/**
 * A Gamma(shape, 1) draw by Marsaglia and Tsang (2000): a squeezed rejection from a normal. A shape below one is boosted from
 * shape + 1 by a power of a uniform.
 */
function gammaDraw(shape: number, rng: () => number): number {
	if (shape < 1) return gammaDraw(shape + 1, rng) * positiveUniform(rng) ** (1 / shape);
	const d = shape - 1 / 3;
	const c = 1 / Math.sqrt(9 * d);
	for (let attempt = 0; attempt < MAX_GAMMA_TRIES; attempt++) {
		const x = normalDraw(rng);
		const v = (1 + c * x) ** 3;
		if (v <= 0) continue;
		const u = positiveUniform(rng);
		if (u < 1 - 0.0331 * x ** 4) return d * v;
		if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
	}
	return d;
}

/** One Beta(alpha, beta) draw as X / (X + Y) over two independent gamma draws. */
export function sampleBeta(alpha: number, beta: number, rng: () => number): number {
	const x = gammaDraw(alpha, rng);
	const y = gammaDraw(beta, rng);
	return x / (x + y);
}

/**
 * A source-keyed mix with every source set. The values are evaluated in the literal's order, so the sampler consumes the injected
 * rng in a fixed order. A source added to `RecallSourceName` fails to compile here until it is listed.
 */
function mixOf(value: (source: RecallSourceName) => number): RecallSourceMix {
	return {
		hindsight: value("hindsight"),
		lightrag: value("lightrag"),
		anda: value("anda"),
		databend: value("databend"),
		greptime: value("greptime"),
	};
}

/** The reported outcomes behind an arm: the prior carries none. */
function observations(arm: BanditArm | undefined): number {
	return arm === undefined ? 0 : arm.alpha - 1 + (arm.beta - 1);
}

/**
 * One Thompson draw of the mix. Each source's weight is `floor + (1 - n * floor) * share`, where `share` is its draw as a fraction of
 * all draws. The weights sum to one and each is at least `floor`. A floor above `1 / n` is capped there, since `n` floors cannot
 * exceed one.
 */
function sampledMix(intent: RecallIntent, arms: ReadonlyMap<string, BanditArm>, floor: number, rng: () => number): RecallSourceMix {
	const draws = mixOf((source) => {
		const arm = arms.get(armKey(intent, source)) ?? BANDIT_PRIOR;
		return sampleBeta(arm.alpha, arm.beta, rng);
	});
	const total = Object.values(draws).reduce((sum, draw) => sum + draw, 0);
	const n = RECALL_SOURCE_NAMES.length;
	const share = Math.min(floor, 1 / n);
	return mixOf((source) => share + (1 - n * share) * (total > 0 ? draws[source] / total : 1 / n));
}

/**
 * The weights for one intent's fan-out.
 *
 * `off` returns the static mix and draws nothing. Below `minSamples` outcomes for the intent, and with none at all, the static mix is
 * returned in every mode. `shadow` returns the static mix. `enforce` returns the sampled mix. `wouldChange` says whether the sampled
 * mix differs from the static mix; `shadow` uses the same draw `enforce` would have used, so its flag matches enforce's behaviour.
 */
export function chooseSourceWeights(input: {
	intent: RecallIntent;
	staticWeights: RecallSourceMix;
	arms: ReadonlyMap<string, BanditArm>;
	minSamples: number;
	floor: number;
	mode: BanditMode;
	rng: () => number;
}): { weights: RecallSourceMix; wouldChange: boolean } {
	if (input.mode === "off") return { weights: input.staticWeights, wouldChange: false };
	const observed = RECALL_SOURCE_NAMES.reduce((total, source) => total + observations(input.arms.get(armKey(input.intent, source))), 0);
	if (observed === 0 || observed < input.minSamples) return { weights: input.staticWeights, wouldChange: false };
	const sampled = sampledMix(input.intent, input.arms, input.floor, input.rng);
	const wouldChange = RECALL_SOURCE_NAMES.some((source) => Math.abs(sampled[source] - input.staticWeights[source]) > WOULD_CHANGE_EPSILON);
	return input.mode === "shadow" ? { weights: input.staticWeights, wouldChange } : { weights: sampled, wouldChange };
}

export interface BanditArmWrite {
	intent: RecallIntent;
	source: RecallSourceName;
	alpha: number;
	beta: number;
	atMs: number;
}

/** One arm as the snapshot holds it. `source` is the stored text; the caller matches it against the sources it asks for. */
export interface BanditSnapshotRow {
	source: string;
	alpha: number;
	beta: number;
}

export interface BanditCache {
	script(script: string, keys: readonly string[], args: readonly string[]): Promise<ScriptOutcome>;
}

/** The durable copy of the arms: written after each reward, read on a cold start. Implemented by the index. */
export interface BanditSnapshotStore {
	recordBanditArm(write: BanditArmWrite): Promise<void>;
	readBanditArms(intent: RecallIntent): Promise<ReadonlyArray<BanditSnapshotRow>>;
}

export interface BanditDeps {
	cache: BanditCache;
	snapshot: BanditSnapshotStore | null;
	log: (line: string) => void;
	now: () => number;
}

function counterFields(intent: RecallIntent, source: RecallSourceName): { success: string; failure: string } {
	const base = armKey(intent, source);
	return { success: `${base}:s`, failure: `${base}:f` };
}

/** A stored mass: a field never set is zero. Anything that is not a finite non-negative number is undefined. */
function massOf(value: unknown): number | undefined {
	if (value === null) return 0;
	if (typeof value !== "string" || value.trim() === "") return undefined;
	const mass = Number(value);
	return Number.isFinite(mass) && mass >= 0 ? mass : undefined;
}

/** The success and failure masses a record script returned, or undefined when the reply is malformed. */
function massPair(value: unknown): [number, number] | undefined {
	if (!Array.isArray(value) || value.length !== 2) return undefined;
	const successes = massOf(value[0]);
	const failures = massOf(value[1]);
	return successes === undefined || failures === undefined ? undefined : [successes, failures];
}

/**
 * The arms of one intent as the hash holds them. An arm nobody has rewarded is absent, which is the prior. Undefined when the reply is
 * malformed.
 */
function liveArms(intent: RecallIntent, sources: readonly RecallSourceName[], values: unknown, fieldCount: number): Map<string, BanditArm> | undefined {
	if (!Array.isArray(values) || values.length !== fieldCount) return undefined;
	const arms = new Map<string, BanditArm>();
	for (const [index, source] of sources.entries()) {
		const successes = massOf(values[2 * index]);
		const failures = massOf(values[2 * index + 1]);
		if (successes === undefined || failures === undefined) return undefined;
		if (successes + failures > 0) arms.set(armKey(intent, source), { alpha: 1 + successes, beta: 1 + failures });
	}
	return arms;
}

/**
 * The arms of one intent, from the hash when it holds any, otherwise restored from the snapshot (cold start). A failed or malformed read
 * logs its reason. When the hash is readable but empty for the intent, the restored arms are seeded back into it, so later rewards add
 * to them. When nothing can be read, no arms are returned and the static mix is served.
 */
export async function loadBanditArms(deps: Pick<BanditDeps, "cache" | "log" | "snapshot">, intent: RecallIntent, sources: readonly RecallSourceName[]): Promise<ReadonlyMap<string, BanditArm>> {
	const fields = sources.flatMap((source) => {
		const { success, failure } = counterFields(intent, source);
		return [success, failure];
	});
	const read = await settleWithin(deps.cache.script(BANDIT_READ_SCRIPT, [BANDIT_STATE_KEY], fields));
	const outcome: ScriptOutcome = read.ok ? read.value : { ok: false, reason: read.reason };
	let readable = false;
	if (!outcome.ok) {
		deps.log(`recall bandit: state not read (${outcome.reason}); restoring from the snapshot`);
	} else {
		const arms = liveArms(intent, sources, outcome.value, fields.length);
		if (arms === undefined) deps.log("recall bandit: malformed state read; restoring from the snapshot");
		else if (arms.size > 0) return arms;
		else readable = true;
	}
	return restoreFromSnapshot(deps, intent, sources, readable);
}

/** The arms the snapshot holds for `intent`. When `seed` is set, they are written into the hash with `HSETNX` so later rewards add to them. */
async function restoreFromSnapshot(deps: Pick<BanditDeps, "cache" | "log" | "snapshot">, intent: RecallIntent, sources: readonly RecallSourceName[], seed: boolean): Promise<ReadonlyMap<string, BanditArm>> {
	const snapshot = deps.snapshot;
	if (snapshot === null) return new Map();
	const read = await settleWithin(snapshot.readBanditArms(intent));
	if (!read.ok) {
		deps.log(`recall bandit: snapshot not read (${read.reason}); serving the static mix`);
		return new Map();
	}
	const rows: ReadonlyArray<BanditSnapshotRow> = read.value;
	const arms = new Map<string, BanditArm>();
	const seeds: string[] = [];
	for (const source of sources) {
		const row = rows.find((candidate) => candidate.source === source);
		if (row === undefined) continue;
		arms.set(armKey(intent, source), { alpha: row.alpha, beta: row.beta });
		const { success, failure } = counterFields(intent, source);
		seeds.push(success, String(row.alpha - 1), failure, String(row.beta - 1));
	}
	if (arms.size > 0 && seed) {
		const sealed = await settleWithin(deps.cache.script(BANDIT_SEED_SCRIPT, [BANDIT_STATE_KEY], seeds));
		const seeded: ScriptOutcome = sealed.ok ? sealed.value : { ok: false, reason: sealed.reason };
		if (!seeded.ok) deps.log(`recall bandit: restored arms not seeded (${seeded.reason}); they serve from the snapshot`);
	}
	return arms;
}

/**
 * Records one reward `success` in [0, 1] on its arm: its success mass gains `success` and its failure mass `1 - success`. Under `off`
 * nothing is written. Both the Dragonfly write and the snapshot upsert run under `BANDIT_READ_DEADLINE_MS`. A failed or late write, or a
 * failed or late snapshot, is logged with a named reason and not rethrown: the verdict or score that caused it is already stored, so
 * `memory_feedback` still answers with the stored result.
 */
export async function recordBanditReward(deps: BanditDeps, mode: BanditMode, input: { intent: RecallIntent; source: RecallSourceName; success: number }): Promise<void> {
	if (mode === "off") return;
	const { success, failure } = counterFields(input.intent, input.source);
	const written = await settleWithin(deps.cache.script(BANDIT_RECORD_SCRIPT, [BANDIT_STATE_KEY], [success, failure, String(input.success), String(1 - input.success)]));
	const outcome: ScriptOutcome = written.ok ? written.value : { ok: false, reason: written.reason };
	if (!outcome.ok) {
		deps.log(`recall bandit: reward not recorded (${outcome.reason})`);
		return;
	}
	const pair = massPair(outcome.value);
	if (pair === undefined) {
		deps.log("recall bandit: malformed reward reply; no snapshot written");
		return;
	}
	const snapshot = deps.snapshot;
	if (snapshot === null) return;
	const [successes, failures] = pair;
	const mirrored = await settleWithin(snapshot.recordBanditArm({ intent: input.intent, source: input.source, alpha: 1 + successes, beta: 1 + failures, atMs: deps.now() }));
	if (!mirrored.ok) deps.log(`recall bandit: snapshot not written (${mirrored.reason}); the state keeps the counts`);
}

/** Records one MF6 outcome: `helpful` and `used` reward 1, `ignored` and `contradicted` reward 0. */
export async function recordBanditOutcome(deps: BanditDeps, mode: BanditMode, input: { intent: RecallIntent; source: RecallSourceName; outcome: RecallFeedbackOutcome }): Promise<void> {
	await recordBanditReward(deps, mode, { intent: input.intent, source: input.source, success: outcomeSuccess(input.outcome) });
}

/**
 * Records one F20 parity report under the intent its golden queries are labelled with. Each store's `recallAtK` is a graded reward for
 * its source. The caller owns the label: a golden set with no intent label must not reach this function. A report with no expected
 * concepts is vacuous and feeds nothing, and a score outside [0, 1] is logged and skipped.
 */
export async function applyParityReport(deps: BanditDeps, mode: BanditMode, input: { intent: RecallIntent; report: ParityReport }): Promise<void> {
	if (mode === "off") return;
	if (input.report.totalExpected === 0) {
		deps.log("recall bandit: parity report has no expected concepts; nothing learned");
		return;
	}
	for (const row of input.report.stores) {
		if (!Number.isFinite(row.recallAtK) || row.recallAtK < 0 || row.recallAtK > 1) {
			deps.log(`recall bandit: parity for ${row.store} not recorded (recallAtK ${row.recallAtK} is outside [0, 1])`);
			continue;
		}
		await recordBanditReward(deps, mode, { intent: input.intent, source: PARITY_SOURCE[row.store], success: row.recallAtK });
	}
}
