/**
 * Phase 98 U2: immediate-drift snapshot provider (no brief edit).
 *
 * Wave 2 contract: `readDriftSnapshot` + `formatDriftSnapshot` names, the
 * `DriftSnapshot` shape, and the `drift-*` line format are fixed. The brief
 * hookup is one call inserting `formatDriftSnapshot(snap)` lines.
 *
 * Synchronous-cheap signals only — every reader is a sync probe Wave 2 wires
 * to the real stores. Any fault (missing reader, throw, bad shape) degrades
 * that signal to `unknown` (null), never to a claim of consistency.
 */

/** Journal pressure: pending depth against its cap. Nulls are unknown. */
export interface DriftJournalState {
	depth: number | null;
	cap: number | null;
}

export interface DriftSnapshot {
	/** Pending-journal depth vs cap. */
	journal: DriftJournalState;
	/** Items known unsynced. Null is unknown. */
	unsynced: number | null;
	/** Epoch ms of the last successful sync. Null is unknown. */
	lastSyncMs: number | null;
	/** True is behind, false is current, null is unknown. */
	ledgerBehind: boolean | null;
}

/**
 * Injected probes. Each is synchronous and cheap; each may be absent (unknown).
 * Readers return untrusted values — shape-checked, never trusted.
 */
export interface DriftSnapshotDeps {
	readJournal?: () => unknown;
	readUnsyncedCount?: () => unknown;
	readLastSyncMs?: () => unknown;
	readLedgerBehind?: () => unknown;
}

const UNKNOWN_SNAPSHOT: DriftSnapshot = {
	journal: { depth: null, cap: null },
	unsynced: null,
	lastSyncMs: null,
	ledgerBehind: null,
};

function asCount(value: unknown): number | null {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) return null;
	return value;
}

function asCap(value: unknown): number | null {
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) return null;
	return value;
}

function asEpochMs(value: unknown): number | null {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
	return Math.floor(value);
}

function asBoolean(value: unknown): boolean | null {
	return typeof value === "boolean" ? value : null;
}

function readJournalState(readJournal: DriftSnapshotDeps["readJournal"]): DriftJournalState {
	if (typeof readJournal !== "function") return { depth: null, cap: null };
	try {
		const raw = readJournal();
		if (!raw || typeof raw !== "object") return { depth: null, cap: null };
		const record = raw as Record<string, unknown>;
		const depth = asCount(record.depth);
		const cap = asCap(record.cap);
		if (depth === null || cap === null) return { depth: null, cap: null };
		return { depth, cap };
	} catch {
		return { depth: null, cap: null };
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
 * Read the four drift signals. Never throws — a fault in any probe degrades
 * that signal to unknown while the rest still report.
 */
export function readDriftSnapshot(deps: DriftSnapshotDeps = {}): DriftSnapshot {
	try {
		return {
			journal: readJournalState(deps.readJournal),
			unsynced: readProbe(deps.readUnsyncedCount, asCount),
			lastSyncMs: readProbe(deps.readLastSyncMs, asEpochMs),
			ledgerBehind: readProbe(deps.readLedgerBehind, asBoolean),
		};
	} catch {
		return { ...UNKNOWN_SNAPSHOT, journal: { ...UNKNOWN_SNAPSHOT.journal } };
	}
}

/** The most lines `formatDriftSnapshot` ever returns; Wave 2 inserts at most this many. */
export const MAX_DRIFT_SNAPSHOT_LINES = 5;

/** Whole minutes, hours or days, coarse so two briefs a second apart print the same text. */
function driftAge(syncMs: number, nowMs: number): string {
	const ageMs = Math.max(0, nowMs - syncMs);
	const minutes = Math.floor(ageMs / 60_000);
	if (minutes < 1) return "under a minute";
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 48) return `${hours}h`;
	return `${Math.floor(hours / 24)}d`;
}

function journalLine(journal: DriftJournalState): string {
	if (journal.depth === null || journal.cap === null) return "drift-journal: unknown";
	return `drift-journal: ${journal.depth}/${journal.cap}`;
}

function unsyncedLine(unsynced: number | null): string {
	if (unsynced === null) return "drift-unsynced: unknown";
	return `drift-unsynced: ${unsynced}`;
}

function lastSyncLine(lastSyncMs: number | null, nowMs: number): string {
	if (lastSyncMs === null) return "drift-last-sync: unknown";
	return `drift-last-sync: ${driftAge(lastSyncMs, nowMs)} ago (as of ${new Date(lastSyncMs).toISOString()})`;
}

function ledgerLine(ledgerBehind: boolean | null): string {
	if (ledgerBehind === null) return "drift-ledger: unknown";
	return `drift-ledger: ${ledgerBehind ? "behind" : "current"}`;
}

function humanLine(snap: DriftSnapshot, nowMs: number): string {
	const { journal, unsynced, lastSyncMs, ledgerBehind } = snap;
	const allUnknown =
		(journal.depth === null || journal.cap === null) &&
		unsynced === null &&
		lastSyncMs === null &&
		ledgerBehind === null;
	if (allUnknown) return "Drift: unknown — live signals unavailable; nothing claims consistency.";
	const concerns: string[] = [];
	if (journal.depth !== null && journal.cap !== null && journal.depth >= journal.cap) {
		concerns.push(`journal at cap (${journal.depth}/${journal.cap})`);
	}
	if (unsynced !== null && unsynced > 0) concerns.push(`${unsynced} unsynced`);
	if (ledgerBehind === true) concerns.push("ledger behind");
	if (lastSyncMs !== null) concerns.push(`last sync ${driftAge(lastSyncMs, nowMs)} ago`);
	if (concerns.length === 0) return "Drift: none detected — journal within cap, nothing unsynced, ledger current.";
	return `Drift: ${concerns.join("; ")}.`;
}

/**
 * Brief-ready lines: four fixed `drift-*` machine lines plus one human line.
 * Always exactly `MAX_DRIFT_SNAPSHOT_LINES` lines, in this order. Never throws —
 * a bad snapshot degrades to the all-unknown lines.
 */
export function formatDriftSnapshot(snap: DriftSnapshot, nowMs: number = Date.now()): string[] {
	try {
		const safe: DriftSnapshot = {
			journal: {
				depth: snap?.journal ? asCount(snap.journal.depth) : null,
				cap: snap?.journal ? asCap(snap.journal.cap) : null,
			},
			unsynced: asCount(snap?.unsynced),
			lastSyncMs: asEpochMs(snap?.lastSyncMs),
			ledgerBehind: asBoolean(snap?.ledgerBehind),
		};
		const now = Number.isFinite(nowMs) ? nowMs : Date.now();
		return [
			journalLine(safe.journal),
			unsyncedLine(safe.unsynced),
			lastSyncLine(safe.lastSyncMs, now),
			ledgerLine(safe.ledgerBehind),
			humanLine(safe, now),
		].slice(0, MAX_DRIFT_SNAPSHOT_LINES);
	} catch {
		return [
			"drift-journal: unknown",
			"drift-unsynced: unknown",
			"drift-last-sync: unknown",
			"drift-ledger: unknown",
			"Drift: unknown — live signals unavailable; nothing claims consistency.",
		];
	}
}
