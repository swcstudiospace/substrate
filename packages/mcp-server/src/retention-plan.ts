/**
 * Tiered retention as a plan (Substrate "Guaranteeing the telling" G18): what the ledger would tier out and expire, per kind, under a stated policy, and nothing else.
 *
 * Decision (HITL 2026-12-20): plan-only. This module and the tool behind it read counts and the oldest timestamp per kind; they never move, copy or delete a row, and the report says so
 * in a `destructive: false` field. Acting on a plan (tiering to the warehouse, expiring from the hot ledger) is an operator's separate, reviewed change.
 *
 * The policy is a hot window in days per kind: events older than it are candidates to leave the hot tier. A default for every kind, overridable per kind.
 */
import { envFlag } from "./env-flag.ts";
import { EVENT_KINDS } from "./types.ts";

export const RETENTION_DEFAULT_DAYS = 90;
export const RETENTION_MIN_DAYS = 1;
export const RETENTION_MAX_DAYS = 3650;

export interface RetentionPolicy {
	enabled: boolean;
	/** The hot window for a kind with no override. */
	defaultDays: number;
	/** Per-kind hot windows. */
	perKind: Readonly<Record<string, number>>;
	/** Problems found while reading the settings; each is a setting that was ignored. */
	problems: string[];
}

const clampDays = (value: number): number => Math.min(RETENTION_MAX_DAYS, Math.max(RETENTION_MIN_DAYS, Math.floor(value)));

/**
 * `SUBSTRATE_RETENTION_PLAN=on` enables the report; `SUBSTRATE_RETENTION_PLAN_DAYS` is the default window in days, and `SUBSTRATE_RETENTION_PLAN_KINDS` a JSON object of per-kind days, for
 * example `{"tool.call": 14}`. A malformed value is ignored and named in `problems`; an unknown kind is ignored the same way.
 */
export function retentionFromEnv(env: Record<string, string | undefined> = process.env): RetentionPolicy {
	const problems: string[] = [];
	const enabled = envFlag(env.SUBSTRATE_RETENTION_PLAN);
	let defaultDays = RETENTION_DEFAULT_DAYS;
	const rawDays = env.SUBSTRATE_RETENTION_PLAN_DAYS?.trim() ?? "";
	if (rawDays !== "") {
		const parsed = Number(rawDays);
		if (Number.isFinite(parsed) && parsed >= RETENTION_MIN_DAYS) defaultDays = clampDays(parsed);
		else problems.push(`SUBSTRATE_RETENTION_PLAN_DAYS is not a number of days of at least ${RETENTION_MIN_DAYS}, so ${RETENTION_DEFAULT_DAYS} is used`);
	}
	const perKind: Record<string, number> = {};
	const rawKinds = env.SUBSTRATE_RETENTION_PLAN_KINDS?.trim() ?? "";
	if (rawKinds !== "") {
		try {
			const parsed: unknown = JSON.parse(rawKinds);
			if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not an object");
			for (const [kind, days] of Object.entries(parsed as Record<string, unknown>)) {
				if (!(EVENT_KINDS as readonly string[]).includes(kind)) problems.push(`SUBSTRATE_RETENTION_PLAN_KINDS names the unknown kind ${JSON.stringify(kind).slice(0, 40)}, which is ignored`);
				else if (typeof days !== "number" || !Number.isFinite(days) || days < RETENTION_MIN_DAYS) problems.push(`SUBSTRATE_RETENTION_PLAN_KINDS gives ${kind} a window that is not at least ${RETENTION_MIN_DAYS} day, which is ignored`);
				else perKind[kind] = clampDays(days);
			}
		} catch {
			problems.push("SUBSTRATE_RETENTION_PLAN_KINDS is not a JSON object of kind to days, so every kind uses the default");
		}
	}
	return { enabled, defaultDays, perKind, problems };
}

export const windowDaysFor = (policy: Pick<RetentionPolicy, "defaultDays" | "perKind">, kind: string): number => policy.perKind[kind] ?? policy.defaultDays;

/** One kind as the ledger holds it. `oldestMs` is null when the kind has no events. */
export interface KindCensus {
	kind: string;
	total: number;
	oldestMs: number | null;
	/** Events older than the kind's hot window. */
	beyondWindow: number;
}

export interface RetentionPlanRow {
	kind: string;
	window_days: number;
	total: number;
	beyond_window: number;
	within_window: number;
	oldest: string | null;
	/** Whole days between the oldest event and now; null when there are none. */
	oldest_age_days: number | null;
	/** The share of this kind's events a tiering at this window would move out of the hot ledger. */
	moves_share: number;
}

export interface RetentionPlan {
	/** Always false: this report reads counts and changes nothing. */
	destructive: false;
	generated_at: string;
	default_days: number;
	rows: RetentionPlanRow[];
	totals: { events: number; beyond_window: number; moves_share: number };
	problems: string[];
	note: string;
}

export const RETENTION_PLAN_NOTE =
	"Plan only: nothing was moved, copied or deleted. Events older than their kind's window are candidates to be tiered to the warehouse and expired from the hot ledger; doing so is a separate, reviewed operator change.";

const round = (value: number): number => Math.round(value * 10_000) / 10_000;

/** Builds the report from the ledger's per-kind census and the policy. Kinds with no events are omitted. Pure. */
export function planRetention(census: readonly KindCensus[], policy: RetentionPolicy, nowMs: number): RetentionPlan {
	const rows: RetentionPlanRow[] = census
		.filter((row) => row.total > 0)
		.map((row) => ({
			kind: row.kind,
			window_days: windowDaysFor(policy, row.kind),
			total: row.total,
			beyond_window: row.beyondWindow,
			within_window: row.total - row.beyondWindow,
			oldest: row.oldestMs === null ? null : new Date(row.oldestMs).toISOString(),
			oldest_age_days: row.oldestMs === null ? null : Math.max(0, Math.floor((nowMs - row.oldestMs) / 86_400_000)),
			moves_share: round(row.beyondWindow / row.total),
		}))
		.sort((a, b) => b.beyond_window - a.beyond_window || a.kind.localeCompare(b.kind));
	const events = rows.reduce((sum, row) => sum + row.total, 0);
	const beyond = rows.reduce((sum, row) => sum + row.beyond_window, 0);
	return { destructive: false, generated_at: new Date(nowMs).toISOString(), default_days: policy.defaultDays, rows, totals: { events, beyond_window: beyond, moves_share: events === 0 ? 0 : round(beyond / events) }, problems: policy.problems, note: RETENTION_PLAN_NOTE };
}
