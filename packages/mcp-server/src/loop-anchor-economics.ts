/**
 * GSPL loop anchor economics (Phase 5, unit U3): anchor lag and the backlog
 * alarm, plus the devnet cost echo; and the hourly automation decision with
 * its economics surface (S8 8.3).
 *
 * Pure: no network, no clock of its own (`nowMs` is a parameter), no
 * environment. The verdict names this module reasons about come from
 * `packages/ledger/src/devnet-reset.ts`: `reset-suspected` means the cluster
 * that answered is not the expected one, and `chain-unreachable` means the
 * question could not be asked at all. Neither is an error and neither is
 * tampering; both leave the batch in the backlog (see
 * `docs/runbooks/loop-reanchor.md`).
 *
 * The defaults are the q3 ones: a lag SLO of 1 hour and an alarm over 10
 * unanchored batches.
 *
 * `anchorAutomation` decides submit/skip from an injected economics state.
 * It sees no key and sends nothing: the submission itself still runs through
 * the existing memo path under the operator-held key (memo-only, roots
 * only), so this function only ever answers the question "should this tick
 * send?" A due hour that economics hold back is a missed hour and yields
 * exactly one board finding — never silent success.
 */

/** Default lag SLO: one hour, in milliseconds. */
export const ANCHOR_LAG_SLO_MS = 3_600_000;

/** Default backlog alarm limit: over 10 unanchored batches, in batches. */
export const ANCHOR_BACKLOG_LIMIT = 10;

export interface AnchorLagInput {
	/** When the batch was gated and became ready to anchor, epoch ms. */
	gateAtMs: number;
	/** When the batch was anchored, epoch ms. */
	anchoredAtMs: number;
}

/**
 * How long anchoring took for one batch: `anchoredAtMs - gateAtMs`, in
 * milliseconds. Exact arithmetic; a batch anchored before it was gated has a
 * negative lag, which the caller reads as clock skew, not as zero.
 */
export function anchorLag(input: AnchorLagInput): number {
	return input.anchoredAtMs - input.gateAtMs;
}

export interface PendingBatch {
	/** When the batch was enqueued for anchoring, epoch ms. */
	enqueuedAtMs: number;
}

export interface AnchorBacklog {
	/** How many batches are pending. */
	count: number;
	/** Age of the oldest pending batch at `nowMs`, in milliseconds; 0 when none are pending. */
	oldestAgeMs: number;
	/** Whether the backlog breached the SLO or the batch limit. */
	alarmed: boolean;
}

/**
 * Tot up the pending batches at `nowMs` and say whether the backlog alarmed.
 * Alarmed when the oldest batch is older than `sloMs` (default 1 hour) OR
 * there are more than `batchLimit` pending batches (default 10). An empty
 * backlog is quiet: count 0, oldest age 0, not alarmed.
 */
export function anchorBacklogAlarm(
	pending: readonly PendingBatch[],
	nowMs: number,
	sloMs: number = ANCHOR_LAG_SLO_MS,
	batchLimit: number = ANCHOR_BACKLOG_LIMIT,
): AnchorBacklog {
	const count = pending.length;
	let oldestAgeMs = 0;
	for (const batch of pending) {
		const ageMs = nowMs - batch.enqueuedAtMs;
		if (ageMs > oldestAgeMs) oldestAgeMs = ageMs;
	}
	return { count, oldestAgeMs, alarmed: oldestAgeMs > sloMs || count > batchLimit };
}

export interface AnchorCostInput {
	/** Observed anchor latency, in milliseconds. */
	latencyMs: number;
	/** Whether the anchor attempt was rate limited. */
	rateLimited: boolean;
}

export interface AnchorCost {
	latencyMs: number;
	rateLimited: boolean;
}

/**
 * The devnet cost of one anchor attempt, echoed back: devnet cost is the
 * latency plus the rate limits. A fresh object, so callers may annotate the
 * result without mutating the input.
 */
export function anchorCost(input: AnchorCostInput): AnchorCost {
	return { latencyMs: input.latencyMs, rateLimited: input.rateLimited };
}

/** The newest anchored hour may be this many hours behind the current one before the ledger has an anchor gap (XFD-67). The steady state is 1. */
export const ANCHOR_GAP_LIMIT_HOURS = 2;

/** The subject the gap alert is published on. */
export const ANCHOR_GAP_SUBJECT = "fabric.alert.anchor.gap";

/** What the coverage read found; counts only. */
export interface AnchorGapInput {
	/** Whole hours from the newest anchored hour to the current one; null when no hour was ever anchored. */
	lagHours: number | null;
	/** The gathered newest anchored hour; when present it, not lag-plus-now, names the gap. */
	newestAnchoredHour?: string | null;
	/** Eligible hours with events and no anchor, inside the coverage lookback. */
	uncovered: number;
	/** Whether the uncovered count was capped. */
	more: boolean;
}

export interface AnchorGapAlert {
	subject: typeof ANCHOR_GAP_SUBJECT;
	/** One key per gap: the newest anchored hour it starts from, so a gap that keeps growing alerts once. */
	dedupeKey: string;
	payload: { gap_hours: number; uncovered_hours: number; more: boolean };
}

/** Whether the newest anchor is older than {@link ANCHOR_GAP_LIMIT_HOURS}. A ledger that was never anchored has no gap to measure. */
export function hasAnchorGap(lagHours: number | null): lagHours is number {
	return lagHours !== null && lagHours > ANCHOR_GAP_LIMIT_HOURS;
}

/** The alert for one coverage reading at `nowMs`, or null when anchoring is current. Counts only: no root, signature or endpoint. */
export function anchorGapAlert(input: AnchorGapInput, nowMs: number): AnchorGapAlert | null {
	if (!hasAnchorGap(input.lagHours) || !Number.isFinite(nowMs)) return null;
	const gatheredMs = input.newestAnchoredHour ? Date.parse(input.newestAnchoredHour) : Number.NaN;
	const newestHourMs = Number.isFinite(gatheredMs) ? Math.floor(gatheredMs / 3_600_000) * 3_600_000 : (Math.floor(nowMs / 3_600_000) - input.lagHours) * 3_600_000;
	return {
		subject: ANCHOR_GAP_SUBJECT,
		dedupeKey: `anchor-gap:${new Date(newestHourMs).toISOString()}`,
		payload: { gap_hours: input.lagHours, uncovered_hours: input.uncovered, more: input.more },
	};
}

/** The severity of one board finding. */
export type AnchorFindingSeverity = "info" | "warn" | "error";

/** One board finding: a missed anchor hour, never a silent success. */
export interface AnchorBoardFinding {
	severity: AnchorFindingSeverity;
	/** The missed hour, as an ISO string (`period_start`). */
	hour: string;
	/** Why the hour was missed, in one line. */
	cause: string;
}

/** The economics state the hourly automation decides from; all injected, no reads. */
export interface AnchorEconomicsState {
	/** The hour under decision, as an ISO string (`period_start`). */
	hour: string;
	/** Whether the hour's window has closed. */
	hourClosed: boolean;
	/** Whether an anchor for the hour already landed. */
	alreadyLanded: boolean;
	/** Whether hourly automation is enabled (operator choice). */
	enabled: boolean;
	/** Live anchor lag in milliseconds (now minus the last landed hour). */
	lagMs: number;
	/** Pending batches awaiting an anchor. */
	pendingCount: number;
	/** Whether the backlog breached the SLO or the batch limit. */
	backlogAlarmed: boolean;
	/** Whether the last attempt was rate limited. */
	rateLimited: boolean;
	/** The last failure cause, or null when the last attempt succeeded or never ran. */
	lastFailure: string | null;
}

/** What the hourly automation decided for one tick. */
export interface AnchorAutomationDecision {
	/** `submit` sends the hour's root memo; `skip` holds the batch in the backlog. */
	action: "submit" | "skip";
	/** Why, in one line. */
	reason: string;
	/** Board findings: exactly one for a missed hour, none otherwise. */
	findings: AnchorBoardFinding[];
}

/**
 * Decide submit/skip for one hourly tick from the injected economics state.
 * Disabled, not-closed and already-landed hours skip quietly (no finding):
 * nothing is due. A closed, due, unanchored hour with economics blocking
 * (rate limit, alarmed backlog, or a failed last attempt) skips with exactly
 * one board finding carrying the hour and the cause; a due hour with clear
 * economics submits. Fail-open: a malformed state skips with no finding.
 */
export function anchorAutomation(state: AnchorEconomicsState | null | undefined): AnchorAutomationDecision {
	try {
		if (state === null || state === undefined) return { action: "skip", reason: "no economics state; holding the memo", findings: [] };
		const hour = state.hour ?? "";
		if (!state.enabled) return { action: "skip", reason: "hourly automation is disabled", findings: [] };
		if (!state.hourClosed) return { action: "skip", reason: `${hour}: hour is not closed yet`, findings: [] };
		if (state.alreadyLanded) return { action: "skip", reason: `${hour}: already anchored`, findings: [] };
		if (state.rateLimited) {
			return {
				action: "skip",
				reason: `${hour}: rate limited; holding the memo`,
				findings: [{ severity: "warn", hour, cause: "rate limited" }],
			};
		}
		if (state.backlogAlarmed) {
			return {
				action: "skip",
				reason: `${hour}: backlog alarmed; holding the memo`,
				findings: [{ severity: "warn", hour, cause: "anchor backlog alarmed" }],
			};
		}
		if (state.lastFailure !== null) {
			return {
				action: "skip",
				reason: `${hour}: last attempt failed; holding the memo`,
				findings: [{ severity: "error", hour, cause: state.lastFailure }],
			};
		}
		return { action: "submit", reason: `${hour}: due and economics clear`, findings: [] };
	} catch {
		return { action: "skip", reason: "automation check failed; holding the memo", findings: [] };
	}
}

/** The heading of the economics surface, fixed so a served brief can be asked whether it carries anchor economics. */
export const ANCHOR_ECONOMICS_TITLE = "## Anchor economics";

/** The smallest economics view the surface renders. */
export interface AnchorEconomicsView {
	/** Live anchor lag in milliseconds (now minus the last landed hour). */
	lagMs: number;
	/** The last failure cause, or null when there was none. */
	lastFailure: string | null;
	/** Pending batches awaiting an anchor. */
	pendingCount: number;
	/** Whether the backlog is alarmed. */
	backlogAlarmed: boolean;
}

/**
 * The `## Anchor economics` surface for one economics view, as brief text:
 * the heading, one line for the live lag, one for the last failure, and one
 * for the pending count (flagging an alarmed backlog). A null view renders
 * an empty string, so appending the result leaves the brief byte-identical;
 * any throw while reading the input fails open to an empty string too.
 */
export function anchorEconomicsSection(view: AnchorEconomicsView | null | undefined): string {
	try {
		if (view === null || view === undefined) return "";
		const lines = [
			ANCHOR_ECONOMICS_TITLE,
			`- lag: ${view.lagMs}ms`,
			`- last failure: ${view.lastFailure ?? "none"}`,
			`- pending: ${view.pendingCount}${view.backlogAlarmed ? " (backlog alarmed)" : ""}`,
		];
		return lines.join("\n");
	} catch {
		return "";
	}
}
