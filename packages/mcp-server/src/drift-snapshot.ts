/**
 * Phase 98 U2: immediate-drift snapshot provider (Wave B per-active-loop form).
 *
 * The snapshot is what the last reconcile reported — drift counts grouped by
 * graph view — plus how old that report is (last reconcile time and lag) and
 * the live ledger-behind signal from this compose. The brief hookup is one
 * call inserting `formatDriftSnapshot(snap)` lines.
 *
 * Per-active-loop: every loop reports its drift per view it watches, so the
 * brief names which view drifted instead of a global yes/no. A clean, fresh
 * reconcile renders exactly one human line; anything else renders the fixed
 * machine lines plus one human line, never more than
 * `MAX_DRIFT_SNAPSHOT_LINES`. The section is never silently absent: unknown
 * signals render as `unknown` lines, never as a claim of consistency.
 *
 * Synchronous-cheap signals only — every reader is a sync probe Wave B wires
 * to the real stores. Any fault (missing reader, throw, bad shape) degrades
 * that signal to `unknown` (null), never to a claim of consistency.
 */
import type { DriftFinding } from "./drift.ts";

/** Drift counts for one watched view. */
export interface DriftViewCount {
	/** Which view drifted: the finding's graph id, or `"global"` when it names none. */
	view: string;
	/** Findings counted for the view. */
	count: number;
}

export interface DriftSnapshot {
	/**
	 * Per-view drift counts, one entry per active view. Null is unknown; an
	 * empty array is clean (known, nothing drifted) — never the same as unknown.
	 */
	views: DriftViewCount[] | null;
	/** Epoch ms of the last reconcile that produced the counts. Null is unknown. */
	lastReconcileMs: number | null;
	/** How stale the reconcile is, ms. Null is unknown. */
	lagMs: number | null;
	/** True is behind, false is current, null is unknown. */
	ledgerBehind: boolean | null;
}

/**
 * Injected probes. Each is synchronous and cheap; each may be absent (unknown).
 * Readers return untrusted values — shape-checked, never trusted.
 *
 * `readViews` takes any of the existing reconciler shapes, so no new
 * reconciler is needed:
 * - `DriftFinding[]` (what `analyzeDrift` returns in `findings`), grouped by
 *   `graph_id` (`"global"` when a finding names none);
 * - a `DriftReport` (what `analyzeDrift` returns), whose findings group the same way;
 * - `Array<{ view, count }>` counts straight from a loop;
 * - `Record<view, count>`.
 */
export interface DriftSnapshotDeps {
	readViews?: () => unknown;
	readLastReconcileMs?: () => unknown;
	readLagMs?: () => unknown;
	readLedgerBehind?: () => unknown;
}

/** Lag at or under this is fresh; past it the reconcile reads stale. Mirrors `INGEST_STALE_MS`. */
export const DRIFT_LAG_BUDGET_MS = 15 * 60_000;

/** How many `view=count` pairs the `drift-views` line lists (largest counts first, A4) before folding the rest into `+N more`. */
const MAX_VIEWS_PER_LINE = 3;

/** The longest view name the `drift-views` line prints; longer names truncate. */
const MAX_VIEW_CHARS = 128;

function asCount(value: unknown): number | null {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
	return value;
}

function asEpochMs(value: unknown): number | null {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
	return Math.floor(value);
}

function asLagMs(value: unknown): number | null {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
	return Math.floor(value);
}

function asBoolean(value: unknown): boolean | null {
	return typeof value === "boolean" ? value : null;
}

function asViewName(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	if (trimmed.length === 0) return null;
	return trimmed.length > MAX_VIEW_CHARS ? trimmed.slice(0, MAX_VIEW_CHARS) : trimmed;
}

function isFindingLike(value: unknown): value is DriftFinding {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
	if (!("kind" in value) || !("detail" in value)) return false;
	return typeof value.kind === "string" && typeof value.detail === "string";
}

/** A finding's view: its graph id, or `"global"` when it names none. */
function findingView(finding: DriftFinding): string {
	return typeof finding.graph_id === "string" && finding.graph_id.trim().length > 0 ? finding.graph_id : "global";
}

function sortCounts(counts: DriftViewCount[]): DriftViewCount[] {
	return counts.sort((a, b) => (a.view < b.view ? -1 : a.view > b.view ? 1 : 0));
}

function groupFindings(findings: DriftFinding[]): DriftViewCount[] {
	const counts = new Map<string, number>();
	for (const finding of findings) {
		const view = asViewName(findingView(finding)) ?? "global";
		counts.set(view, (counts.get(view) ?? 0) + 1);
	}
	return sortCounts([...counts.entries()].map(([view, count]) => ({ view, count })));
}

/**
 * Coerce `readViews` output to per-view counts. Empty is clean (known);
 * anything unrecognised is unknown. Never throws.
 */
function asViewCounts(value: unknown): DriftViewCount[] | null {
	if (value === null || value === undefined) return null;
	try {
		if (Array.isArray(value)) {
			if (value.length === 0) return [];
			if (value.every(isFindingLike)) return groupFindings(value);
			const counts: DriftViewCount[] = [];
			for (const entry of value) {
				if (entry === null || typeof entry !== "object" || Array.isArray(entry)) return null;
				if (!("view" in entry) || !("count" in entry)) return null;
				const view = asViewName(entry.view);
				const count = asCount(entry.count);
				if (view === null || count === null) return null;
				counts.push({ view, count });
			}
			return sortCounts(counts);
		}
		if (typeof value === "object" && value !== null) {
			if ("findings" in value && Array.isArray(value.findings)) {
				return asViewCounts(value.findings);
			}
			const entries = Object.entries(value);
			if (entries.length === 0) return [];
			const counts: DriftViewCount[] = [];
			for (const [viewRaw, countRaw] of entries) {
				const view = asViewName(viewRaw);
				const count = asCount(countRaw);
				if (view === null || count === null) return null;
				counts.push({ view, count });
			}
			return sortCounts(counts);
		}
		return null;
	} catch {
		return null;
	}
}

function readProbe<T>(reader: (() => unknown) | undefined, coerce: (value: unknown) => T | null): T | null {
	if (typeof reader !== "function") return null;
	try {
		return coerce(reader());
	} catch {
		return null;
	}
}

/**
 * Read the drift signals. Never throws — a fault in any probe degrades
 * that signal to unknown while the rest still report.
 */
export function readDriftSnapshot(deps: DriftSnapshotDeps = {}): DriftSnapshot {
	try {
		return {
			views: readProbe(deps.readViews, asViewCounts),
			lastReconcileMs: readProbe(deps.readLastReconcileMs, asEpochMs),
			lagMs: readProbe(deps.readLagMs, asLagMs),
			ledgerBehind: readProbe(deps.readLedgerBehind, asBoolean),
		};
	} catch {
		return { views: null, lastReconcileMs: null, lagMs: null, ledgerBehind: null };
	}
}

/** The most lines `formatDriftSnapshot` ever returns; the brief inserts at most this many. */
export const MAX_DRIFT_SNAPSHOT_LINES = 5;

/** Whole minutes, hours or days, coarse so two briefs a second apart print the same text. */
function coarseAge(diffMs: number): string {
	const minutes = Math.floor(Math.max(0, diffMs) / 60_000);
	if (minutes < 1) return "under a minute";
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 48) return `${hours}h`;
	return `${Math.floor(hours / 24)}d`;
}

function driftAge(syncMs: number, nowMs: number): string {
	return coarseAge(nowMs - syncMs);
}

/** Total drifted views, or null when the counts are unknown. */
function totalDrift(views: DriftViewCount[] | null): number | null {
	if (views === null) return null;
	return views.reduce((sum, entry) => sum + entry.count, 0);
}

/** The `view=count` pairs the machine and human lines share, folded past the cap. */
function shownViews(views: DriftViewCount[]): string {
	const drifted = views.filter((entry) => entry.count > 0);
	// A4: largest counts first (stable for ties), so the folded tail is the long tail.
	const ranked = [...drifted].sort((a, b) => b.count - a.count);
	const shown = ranked
		.slice(0, MAX_VIEWS_PER_LINE)
		.map((entry) => `${entry.view}=${entry.count}`)
		.join(", ");
	const hidden = drifted.length - Math.min(drifted.length, MAX_VIEWS_PER_LINE);
	return hidden > 0 ? `${shown}, +${hidden} more` : shown;
}

function viewsLine(views: DriftViewCount[] | null): string {
	if (views === null) return "drift-views: unknown";
	const total = totalDrift(views) ?? 0;
	if (total === 0) return "drift-views: none";
	return `drift-views: ${shownViews(views)}`;
}

function reconciledLine(lastReconcileMs: number | null, nowMs: number): string {
	if (lastReconcileMs === null) return "drift-reconciled: unknown";
	return `drift-reconciled: ${driftAge(lastReconcileMs, nowMs)} ago (as of ${new Date(lastReconcileMs).toISOString()})`;
}

function lagLine(lagMs: number | null): string {
	if (lagMs === null) return "drift-lag: unknown";
	return `drift-lag: ${coarseAge(lagMs)}`;
}

function ledgerLine(ledgerBehind: boolean | null): string {
	if (ledgerBehind === null) return "drift-ledger: unknown";
	return `drift-ledger: ${ledgerBehind ? "behind" : "current"}`;
}

/** No known drift: zero counted views and the ledger not behind. */
function isClean(snap: DriftSnapshot): boolean {
	return totalDrift(snap.views) === 0 && snap.ledgerBehind !== true;
}

/** The reconcile report is fresh: produced, and its lag within budget. */
function isFresh(snap: DriftSnapshot): boolean {
	return snap.lastReconcileMs !== null && snap.lagMs !== null && snap.lagMs <= DRIFT_LAG_BUDGET_MS;
}

function reconciledBit(lastReconcileMs: number | null, nowMs: number): string {
	return lastReconcileMs === null ? "unknown" : `${driftAge(lastReconcileMs, nowMs)} ago`;
}

function lagBit(lagMs: number | null): string {
	return lagMs === null ? "unknown" : coarseAge(lagMs);
}

function humanLine(snap: DriftSnapshot, nowMs: number): string {
	const total = totalDrift(snap.views);
	if (total === 0 && snap.ledgerBehind !== true) {
		return `Drift: none detected — reconciled ${reconciledBit(snap.lastReconcileMs, nowMs)}, lag ${lagBit(snap.lagMs)}.`;
	}
	const concerns: string[] = [];
	if (total !== null && total > 0) concerns.push(`${total} drifted (${shownViews(snap.views ?? [])})`);
	if (snap.ledgerBehind === true) concerns.push("ledger behind");
	if (snap.lastReconcileMs !== null) concerns.push(`reconciled ${driftAge(snap.lastReconcileMs, nowMs)} ago`);
	if (snap.lagMs !== null) {
		concerns.push(snap.lagMs > DRIFT_LAG_BUDGET_MS ? `lag ${coarseAge(snap.lagMs)} — reconcile stale` : `lag ${coarseAge(snap.lagMs)}`);
	}
	if (concerns.length === 0) return "Drift: unknown — live signals unavailable; nothing claims consistency.";
	return `Drift: ${concerns.join("; ")}.`;
}

/** A hand-built snapshot through the same probes the readers use; unknown on any fault. */
function sanitizeSnapshot(snap: DriftSnapshot): DriftSnapshot {
	const candidate: unknown = snap !== null && typeof snap === "object" && "views" in snap ? snap.views : undefined;
	const reconciled: unknown = snap !== null && typeof snap === "object" && "lastReconcileMs" in snap ? snap.lastReconcileMs : undefined;
	const lag: unknown = snap !== null && typeof snap === "object" && "lagMs" in snap ? snap.lagMs : undefined;
	const ledger: unknown = snap !== null && typeof snap === "object" && "ledgerBehind" in snap ? snap.ledgerBehind : undefined;
	return {
		views: asViewCounts(candidate),
		lastReconcileMs: asEpochMs(reconciled),
		lagMs: asLagMs(lag),
		ledgerBehind: asBoolean(ledger),
	};
}

/**
 * Brief-ready lines: at most `MAX_DRIFT_SNAPSHOT_LINES` lines, machine lines
 * first, one human line last. A clean, fresh reconcile renders exactly one
 * line; unknown signals render as `unknown` lines, never as consistency
 * claims. Never throws — a bad snapshot degrades to the all-unknown lines.
 */
export function formatDriftSnapshot(snap: DriftSnapshot, nowMs: number = Date.now()): string[] {
	try {
		const safe = sanitizeSnapshot(snap);
		const now = Number.isFinite(nowMs) ? nowMs : Date.now();
		const human = humanLine(safe, now);
		if (isClean(safe) && isFresh(safe)) return [human];
		return [viewsLine(safe.views), reconciledLine(safe.lastReconcileMs, now), lagLine(safe.lagMs), ledgerLine(safe.ledgerBehind), human].slice(
			0,
			MAX_DRIFT_SNAPSHOT_LINES,
		);
	} catch {
		return [
			"drift-views: unknown",
			"drift-reconciled: unknown",
			"drift-lag: unknown",
			"drift-ledger: unknown",
			"Drift: unknown — live signals unavailable; nothing claims consistency.",
		];
	}
}
