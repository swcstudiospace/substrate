/**
 * Session cognition for the Cognitive Nexus (Anda Brain) integration: rollback, shared-space
 * policy, metric rows and swarm-lane hooks (F16–F19).
 *
 * Pure functions only, except {@link applyRollbackPlan}, whose one I/O edge is the injected
 * {@link NexusPort}. Invalid input is skipped, clamped with a typed account of what was
 * invalid, or answered with `null` / an empty list — never thrown, never guessed into a
 * fallback space.
 *
 * - F16 (rollback cognition): {@link planRollbackSupersessions} plans temporal succession for
 *   assertions formed after a checkpoint — a supersession revision appends a rollback marker
 *   to the text; history is kept, nothing is ever deleted. {@link applyRollbackPlan} applies
 *   the plan sequentially through the port and lists failures as `pending` for retry.
 * - F17 (shared-space policy): {@link canReadSpace} / {@link canWriteSpace} decide access with
 *   a closed reason; {@link visibleSpaces} lists what a surface may see. A surface reaches its
 *   own `sub-<surface>` always, {@link SHARED_SPACE} only when the shared flag is on, and any
 *   other surface's space never.
 * - F18 (metrics): {@link nexusMetricRows} maps counters to Greptime-shaped plain rows in a
 *   fixed order, naming invalid counters instead of silently clamping them;
 *   {@link selfTestReencodeQueue} turns self-test failures into deduped re-encode observations.
 * - F19 (swarm-lane cognition): {@link laneClaimRecall}, {@link laneOutcomeObserve} and
 *   {@link playbookProcedure} build the recall/observation/tally records a lane claim and its
 *   outcome ride on.
 */
import { createHash } from "node:crypto";
import {
	SHARED_SPACE,
	spaceForSurface,
	type NexusPort,
	type NexusReason,
	type ObserveInput,
	type RecallInput,
} from "./port.ts";

/** Longest observation/revision text these builders ever form. */
const TEXT_MAX_CHARS = 20_000;
/** Longest recall query {@link laneClaimRecall} ever forms. */
const QUERY_MAX_CHARS = 2_000;
/** Most assertions one rollback plan carries; also the most revisions one apply ever attempts. */
const ROLLBACK_MAX = 1_000;
/** Most re-encode jobs {@link selfTestReencodeQueue} ever returns. */
const REENCODE_MAX = 50;
/** Longest concept name a re-encode job carries. */
const CONCEPT_MAX_CHARS = 2_000;
/** Longest procedure name {@link playbookProcedure} carries. */
const NAME_MAX_CHARS = 2_000;

/** One string on one line, trimmed, with every whitespace run collapsed to a single space. */
function collapse(text: string): string {
	return text.trim().replace(/\s+/g, " ");
}

/** `prefix + body`, with `body` (and, if it alone overflows, `prefix`) truncated so the result fits `cap`. */
function fitText(prefix: string, body: string, cap: number): string {
	if (prefix.length >= cap) return prefix.slice(0, cap);
	return prefix + body.slice(0, cap - prefix.length);
}

// ---------------------------------------------------------------------------
// F16: rollback cognition
// ---------------------------------------------------------------------------

/** One assertion a rollback plan is formed over: its id, when it was formed, and its current text. */
export interface RollbackAssertion {
	assertionId: string;
	formedAtMs: number;
	text: string;
}

/** One planned supersession: the assertion and the text that replaces its own (history kept, marker appended). */
export interface SupersessionRevision {
	assertionId: string;
	text: string;
}

/**
 * One rollback plan. `supersede` and `kept` are both in `formedAtMs` ascending order (ties by
 * assertion id). `checkpointAtMs` rides along so {@link applyRollbackPlan} can key each revision.
 */
export interface RollbackPlan {
	checkpointAtMs: number;
	supersede: SupersessionRevision[];
	kept: string[];
}

/** The ISO instant of `ms`, or null when `ms` names no instant a marker could carry. */
function isoForMs(ms: number): string | null {
	if (typeof ms !== "number" || !Number.isFinite(ms)) return null;
	const date = new Date(ms);
	return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Plan a rollback to `checkpointAtMs`: every assertion formed strictly after the checkpoint gets
 * a supersession revision appending ` [superseded by rollback to <ISO>]` to its text (truncating
 * the original text only if needed to fit the marker in {@link TEXT_MAX_CHARS}); assertions formed
 * at or before it are `kept`. Nothing is planned for deletion — succession keeps history.
 *
 * Malformed entries (no non-empty assertion id, a non-finite `formedAtMs`, a non-string text) are
 * skipped, duplicate ids keep the earliest formation, and an assertion whose text already ends
 * with this checkpoint's marker is `kept`, never marked twice. A checkpoint that names no instant
 * supersedes nothing. At most {@link ROLLBACK_MAX} assertions are planned over, earliest first.
 */
export function planRollbackSupersessions(
	assertions: readonly RollbackAssertion[],
	checkpointAtMs: number,
): RollbackPlan {
	const valid: (RollbackAssertion & { index: number })[] = [];
	if (Array.isArray(assertions)) {
		assertions.forEach((entry, index) => {
			if (entry === null || typeof entry !== "object") return;
			if (typeof entry.assertionId !== "string" || entry.assertionId.trim() === "") return;
			if (typeof entry.formedAtMs !== "number" || !Number.isFinite(entry.formedAtMs)) return;
			if (typeof entry.text !== "string") return;
			valid.push({ assertionId: entry.assertionId, formedAtMs: entry.formedAtMs, text: entry.text, index });
		});
	}
	valid.sort(
		(a, b) =>
			a.formedAtMs - b.formedAtMs ||
			(a.assertionId < b.assertionId ? -1 : a.assertionId > b.assertionId ? 1 : 0) ||
			a.index - b.index,
	);
	const seen = new Set<string>();
	const ordered = valid.filter((entry) => {
		if (seen.has(entry.assertionId)) return false;
		seen.add(entry.assertionId);
		return true;
	}).slice(0, ROLLBACK_MAX);

	const checkpointIso = isoForMs(checkpointAtMs);
	const supersede: SupersessionRevision[] = [];
	const kept: string[] = [];
	for (const entry of ordered) {
		if (checkpointIso === null || entry.formedAtMs <= checkpointAtMs) {
			kept.push(entry.assertionId);
			continue;
		}
		const suffix = ` [superseded by rollback to ${checkpointIso}]`;
		if (entry.text.endsWith(suffix)) {
			kept.push(entry.assertionId);
			continue;
		}
		supersede.push({
			assertionId: entry.assertionId,
			text: fitText(entry.text.slice(0, Math.max(0, TEXT_MAX_CHARS - suffix.length)), suffix, TEXT_MAX_CHARS),
		});
	}
	return { checkpointAtMs, supersede, kept };
}

/** How one planned revision settled. `ok` means the nexus applied it; anything else is pending retry. */
export interface RollbackApplyItemResult {
	assertionId: string;
	ok: boolean;
	/** The nexus's closed refusal reason, when it gave one. */
	reason?: NexusReason;
	/** Whether the nexus reported the revision as applied, when it reported either way. */
	revised?: boolean;
}

/** The settlement of one {@link applyRollbackPlan} run: what landed and what is still pending. */
export interface RollbackApplyResult {
	applied: string[];
	pending: string[];
	results: RollbackApplyItemResult[];
}

/**
 * Apply `plan` in `space` through `port`, sequentially in plan order, each revision keyed
 * `rollback:<assertionId>:<checkpointMs>` so a replay revises once. Per-item results are
 * collected; any item that does not land — a refusal, `revised: false`, a malformed answer or a
 * thrown port error — is listed in `pending` for retry (plane-pending discipline). An empty or
 * non-string space sends nothing and leaves every item pending. At most {@link ROLLBACK_MAX}
 * revisions are attempted; overflow is pending, never sent. Never throws and never rejects.
 */
export async function applyRollbackPlan(
	port: NexusPort,
	space: string,
	plan: RollbackPlan,
): Promise<RollbackApplyResult> {
	const applied: string[] = [];
	const pending: string[] = [];
	const results: RollbackApplyItemResult[] = [];

	const items: SupersessionRevision[] = [];
	const stranded: { assertionId: string; reason: NexusReason }[] = [];
	if (plan !== null && typeof plan === "object" && Array.isArray(plan.supersede)) {
		const seen = new Set<string>();
		for (const entry of plan.supersede) {
			if (entry === null || typeof entry !== "object" || typeof entry.assertionId !== "string" || entry.assertionId.trim() === "") continue;
			if (seen.has(entry.assertionId)) continue;
			seen.add(entry.assertionId);
			if (typeof entry.text !== "string") stranded.push({ assertionId: entry.assertionId, reason: "input-refused" });
			else items.push({ assertionId: entry.assertionId, text: entry.text });
		}
	}
	const checkpointAtMs = plan !== null && typeof plan === "object" ? plan.checkpointAtMs : undefined;

	const settleStranded = (reason: NexusReason, list: readonly { assertionId: string }[]): void => {
		for (const item of list) {
			pending.push(item.assertionId);
			results.push({ assertionId: item.assertionId, ok: false, reason });
		}
	};
	for (const item of stranded) {
		pending.push(item.assertionId);
		results.push({ assertionId: item.assertionId, ok: false, reason: item.reason });
	}

	if (typeof space !== "string" || space.trim() === "") {
		settleStranded("space-refused", items);
		return { applied, pending, results };
	}
	if (port === null || typeof port !== "object" || typeof port.revise !== "function") {
		settleStranded("unavailable", items);
		return { applied, pending, results };
	}

	const attempt = items.slice(0, ROLLBACK_MAX);

	for (const item of attempt) {
		try {
			const answer = await port.revise({
				space,
				assertionId: item.assertionId,
				text: item.text,
				idempotencyKey: `rollback:${item.assertionId}:${String(checkpointAtMs)}`,
			});
			if (answer !== null && typeof answer === "object" && answer.ok === true) {
				const revised = answer.value !== null && typeof answer.value === "object" && typeof answer.value.revised === "boolean"
					? answer.value.revised
					: undefined;
				if (revised === false) {
					pending.push(item.assertionId);
					results.push({ assertionId: item.assertionId, ok: false, revised: false });
				} else {
					applied.push(item.assertionId);
					results.push({
						assertionId: item.assertionId,
						ok: true,
						...(revised !== undefined ? { revised } : {}),
					});
				}
			} else if (answer !== null && typeof answer === "object" && answer.ok === false && typeof answer.reason === "string") {
				pending.push(item.assertionId);
				results.push({ assertionId: item.assertionId, ok: false, reason: answer.reason as NexusReason });
			} else {
				pending.push(item.assertionId);
				results.push({ assertionId: item.assertionId, ok: false, reason: "bad-response" });
			}
		} catch {
			pending.push(item.assertionId);
			results.push({ assertionId: item.assertionId, ok: false, reason: "unavailable" });
		}
	}
	settleStranded("input-refused", items.slice(ROLLBACK_MAX));
	return { applied, pending, results };
}

// ---------------------------------------------------------------------------
// F17: shared-space policy
// ---------------------------------------------------------------------------

/** Why a surface was refused a space. Closed: callers and status surfaces switch on it. */
export const SPACE_ACCESS_REASONS = ["foreign-space", "shared-not-enabled", "invalid-surface", "invalid-space"] as const;
export type SpaceAccessReason = (typeof SPACE_ACCESS_REASONS)[number];

/** One access decision: allowed, or refused with the closed reason why. */
export type SpaceAccess = { allowed: true } | { allowed: false; reason: SpaceAccessReason };

/** A space names a nexus namespace when it is `sub-<surface>` for some valid surface (the shared space included). */
function isValidSpace(space: unknown): space is string {
	if (typeof space !== "string" || !space.startsWith("sub-")) return false;
	return spaceForSurface(space.slice("sub-".length)) === space;
}

function canAccessSpace(
	requesterSurface: string,
	space: string,
	opts?: { sharedFlag?: boolean },
): SpaceAccess {
	const ownSpace = typeof requesterSurface === "string" ? spaceForSurface(requesterSurface) : null;
	if (ownSpace === null) return { allowed: false, reason: "invalid-surface" };
	if (!isValidSpace(space)) return { allowed: false, reason: "invalid-space" };
	if (space === SHARED_SPACE) {
		return opts?.sharedFlag === true ? { allowed: true } : { allowed: false, reason: "shared-not-enabled" };
	}
	return space === ownSpace ? { allowed: true } : { allowed: false, reason: "foreign-space" };
}

/**
 * Whether `requesterSurface` may read `space`: its own space always, {@link SHARED_SPACE} only
 * when `opts.sharedFlag` is true, another surface's space never. An invalid surface is refused
 * before the space is even examined.
 */
export function canReadSpace(
	requesterSurface: string,
	space: string,
	opts: { sharedFlag: boolean },
): SpaceAccess {
	return canAccessSpace(requesterSurface, space, opts);
}

/** Whether `requesterSurface` may write `space`; the rule is the same as {@link canReadSpace}. */
export function canWriteSpace(
	requesterSurface: string,
	space: string,
	opts: { sharedFlag: boolean },
): SpaceAccess {
	return canAccessSpace(requesterSurface, space, opts);
}

/**
 * The spaces `surface` may access, own space first, then {@link SHARED_SPACE} when `sharedFlag`
 * is on. An invalid surface sees nothing. (A surface literally named `shared` owns the shared
 * space as its own, so it is listed only under the flag, exactly as access decides.)
 */
export function visibleSpaces(surface: string, sharedFlag: boolean): string[] {
	const ownSpace = typeof surface === "string" ? spaceForSurface(surface) : null;
	if (ownSpace === null) return [];
	if (ownSpace === SHARED_SPACE) return sharedFlag === true ? [SHARED_SPACE] : [];
	return sharedFlag === true ? [ownSpace, SHARED_SPACE] : [ownSpace];
}

// ---------------------------------------------------------------------------
// F18: metric rows and self-test re-encoding
// ---------------------------------------------------------------------------

/** The counters one metrics flush carries. Each is a count of events since the counters started. */
export interface NexusCounters {
	formed: number;
	recalled: number;
	probed: number;
	probeHits: number;
	sleeps: number;
	selfTestFailures: number;
}

/** One Greptime-shaped metric row: a plain record a time-series sink can take verbatim. */
export interface NexusMetricRow {
	metric: string;
	value: number;
	at: string;
	space: string;
}

/** The rows of one flush plus the names of the counters that did not carry a usable count. */
export interface NexusMetricRows {
	rows: NexusMetricRow[];
	invalid: string[];
}

/** The counter-to-metric mapping, in the fixed order every flush emits. */
const METRIC_ORDER: readonly { key: keyof NexusCounters; metric: string }[] = [
	{ key: "formed", metric: "anda.formed" },
	{ key: "recalled", metric: "anda.recalled" },
	{ key: "probed", metric: "anda.probed" },
	{ key: "probeHits", metric: "anda.probe_hits" },
	{ key: "sleeps", metric: "anda.sleeps" },
	{ key: "selfTestFailures", metric: "anda.self_test_failures" },
];

/**
 * Map `counters` to one metric row per counter at `atIso` in `space`, in the fixed
 * {@link METRIC_ORDER} order. A counter that is negative, non-finite, non-integer or not a
 * number at all emits value `0` and its counter name in `invalid` — a bad count is named,
 * never silently clamped. `atIso` and `space` ride verbatim; nothing is invented for them.
 */
export function nexusMetricRows(counters: NexusCounters, atIso: string, space: string): NexusMetricRows {
	const rows: NexusMetricRow[] = [];
	const invalid: string[] = [];
	for (const { key, metric } of METRIC_ORDER) {
		const value = counters !== null && typeof counters === "object" ? counters[key] : undefined;
		if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
			rows.push({ metric, value, at: atIso, space });
		} else {
			rows.push({ metric, value: 0, at: atIso, space });
			invalid.push(key);
		}
	}
	return { rows, invalid };
}

/** One self-test failure: the concept that did not survive a re-encode check, and its space. */
export interface SelfTestFailure {
	concept: string;
	space: string;
}

/**
 * The re-encode jobs for self-test `failures`: one observation `re-encode <concept>` per
 * distinct `(space, concept)` (concept trimmed, whitespace collapsed and capped, first wins),
 * observed by actor `selftest` under key `selftest:<sha16>` — the first 16 hex chars of
 * SHA-256 over the JSON pair `[space, concept]`, so pairs never blur into each other. Entries
 * with no usable concept or space are skipped; at most {@link REENCODE_MAX} jobs are returned.
 */
export function selfTestReencodeQueue(failures: readonly SelfTestFailure[]): ObserveInput[] {
	const jobs: ObserveInput[] = [];
	if (!Array.isArray(failures)) return jobs;
	const seen = new Set<string>();
	for (const failure of failures) {
		if (jobs.length >= REENCODE_MAX) break;
		if (failure === null || typeof failure !== "object") continue;
		if (typeof failure.concept !== "string" || typeof failure.space !== "string") continue;
		const concept = collapse(failure.concept).slice(0, CONCEPT_MAX_CHARS);
		const space = failure.space.trim();
		if (concept === "" || space === "") continue;
		const identity = JSON.stringify([space, concept]);
		if (seen.has(identity)) continue;
		seen.add(identity);
		jobs.push({
			space,
			text: fitText("re-encode ", concept, TEXT_MAX_CHARS),
			actor: "selftest",
			idempotencyKey: `selftest:${createHash("sha256").update(identity).digest("hex").slice(0, 16)}`,
		});
	}
	return jobs;
}

// ---------------------------------------------------------------------------
// F19: swarm-lane cognition
// ---------------------------------------------------------------------------

/** How a swarm lane's node can settle. Closed. */
export const LANE_OUTCOMES = ["done", "failed", "blocked"] as const;
export type LaneOutcome = (typeof LANE_OUTCOMES)[number];

/** A graph/node/task fragment on one line, or null when nothing usable remains. */
function fragment(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const collapsed = collapse(value);
	return collapsed === "" ? null : collapsed;
}

/**
 * The recall a lane runs when it claims a node: `graph <g> node <n> <task>` (whitespace
 * collapsed, capped at {@link QUERY_MAX_CHARS}) against the claiming surface's own space.
 * Returns null on an invalid surface or an empty graph id, node id or task text — a claim
 * with no space skips the nexus, never falls back to a shared one.
 */
export function laneClaimRecall(
	surface: string,
	graphId: string,
	nodeId: string,
	taskText: string,
): RecallInput | null {
	const space = typeof surface === "string" ? spaceForSurface(surface) : null;
	if (space === null) return null;
	const graph = fragment(graphId);
	const node = fragment(nodeId);
	const task = fragment(taskText);
	if (graph === null || node === null || task === null) return null;
	return { space, query: `graph ${graph} node ${node} ${task}`.slice(0, QUERY_MAX_CHARS) };
}

/**
 * The observation a lane outcome settles into the surface's own space:
 * `graph <g> node <n> outcome <outcome>: <summary>` (one line, capped at
 * {@link TEXT_MAX_CHARS}), keyed `lane:<g>:<n>:<outcome>` so reporting the same outcome
 * twice replays. Returns null on an invalid surface, an outcome outside
 * {@link LANE_OUTCOMES}, or an empty graph id, node id or summary.
 */
export function laneOutcomeObserve(
	surface: string,
	graphId: string,
	nodeId: string,
	outcome: LaneOutcome,
	summary: string,
): ObserveInput | null {
	if (!(LANE_OUTCOMES as readonly string[]).includes(outcome)) return null;
	const space = typeof surface === "string" ? spaceForSurface(surface) : null;
	if (space === null) return null;
	const graph = fragment(graphId);
	const node = fragment(nodeId);
	const text = fragment(summary);
	if (graph === null || node === null || text === null) return null;
	return {
		space,
		text: fitText(`graph ${graph} node ${node} outcome ${outcome}: `, text, TEXT_MAX_CHARS),
		actor: surface,
		idempotencyKey: `lane:${graph}:${node}:${outcome}`,
	};
}

/** One playbook procedure's running tally, the shape the playbook ranking consumes. */
export interface PlaybookProcedure {
	name: string;
	successes: number;
	failures: number;
}

/**
 * The one-outcome tally increment for procedure `name`: `done` counts a success, `failed` a
 * failure, `blocked` (or anything outside {@link LANE_OUTCOMES}) neither — a blocked lane is
 * not evidence about the procedure. The name is collapsed to one line and capped.
 */
export function playbookProcedure(name: string, outcome: LaneOutcome): PlaybookProcedure {
	const collapsed = typeof name === "string" ? collapse(name).slice(0, NAME_MAX_CHARS) : "";
	return {
		name: collapsed,
		successes: outcome === "done" ? 1 : 0,
		failures: outcome === "failed" ? 1 : 0,
	};
}
