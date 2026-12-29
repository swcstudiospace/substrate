/**
 * MF27: the memory health scorecard per bank (v1.17 phase 117A, SUBSTRATE_MEMORY_HEALTH, off by default).
 *
 * Four signals per bank: staleness (days since the newest entry), contradiction rate (MF11), hit rate and utility (MF6), and
 * write rejection rate (MF24). Each rate is a fraction in [0, 1] over its own denominator, and a zero denominator reads `null`,
 * never 0, so a rate with no data is not mistaken for a rate of nothing. A bank with no entries is `no-data`.
 *
 * {@link scoreBank} is pure: it reads no clock and no store, so the same inputs give the same scorecard. The port supplies the
 * counts and the clock reading. {@link readHealthInputs} reads one bank through the port under a deadline and fails open: a
 * timeout, a throw or a malformed reading is `unavailable`, never a throw and never a zero.
 *
 * Flag off: {@link memoryHealthScorecard} returns `{ state: "disabled" }` and never touches the port.
 */
import { withDeadline } from "./docs-freshness.ts";
import { envFlag } from "./env-flag.ts";
import type { ClaudeMemResult } from "./planes/claude-mem.ts";
import { claudeMemLifecycleState, type ClaudeMemLifecycleState, type ClaudeMemSettingsLike } from "./planes/claude-mem-lifecycle.ts";


const DAY_MS = 86_400_000;

/** The counts and clock reading for one bank. Counts are non-negative integers; each numerator is at most its denominator. */
export interface BankHealthInputs {
	bank: string;
	/** The clock the staleness is measured against, epoch ms. Passed in so the score is reproducible. */
	nowMs: number;
	/** Standing entries in the bank. Zero is an empty bank. */
	entryCount: number;
	/** Creation time of the newest entry, epoch ms; `null` exactly when the bank is empty. */
	newestEntryMs: number | null;
	/** Entries on either side of a contradiction (MF11). */
	contradictedEntries: number;
	/** Recall calls issued against the bank (MF6). */
	recallsIssued: number;
	/** Of those, the recalls that returned at least one item the caller marked as used. */
	recallHits: number;
	/** Feedback verdicts recorded for the bank (MF6). */
	feedbackTotal: number;
	/** Of those, the verdicts that were useful. */
	feedbackUseful: number;
	/** Write attempts into the bank (MF24 admission sees each one). */
	writeAttempts: number;
	/** Of those, the writes admission refused (`admission.rejected`). */
	writeRejections: number;
}

/** What a port returns for one bank: the same fields without the bank name, which the reader supplies. */
export type BankHealthReading = Omit<BankHealthInputs, "bank">;

/** The port that reads one bank's counts. It may reject; a rejection or a hang is `unavailable` for that bank. */
export interface MemoryHealthPort {
	readBank(bank: string): Promise<BankHealthReading>;
}

export type BankScoreState = "ok" | "no-data";

export interface BankScore {
	bank: string;
	state: BankScoreState;
	staleness_days: number | null;
	contradiction_rate: number | null;
	hit_rate: number | null;
	utility: number | null;
	write_rejection_rate: number | null;
}

export type HealthUnavailableReason = "timeout" | "error" | "invalid";

export type HealthRead =
	| { state: "ok"; inputs: BankHealthInputs }
	| { state: "unavailable"; bank: string; reason: HealthUnavailableReason };

export type HealthScorecard =
	| { state: "disabled" }
	| { state: "ok"; banks: BankScore[]; unavailable: { bank: string; reason: HealthUnavailableReason }[]; claude_mem?: ClaudeMemPlaneStatus };

/**
 * W3: the truthful claude-mem plane reading on the memory-health surface.
 *
 * Distinct readings, never conflated:
 *   - `DISABLED` (kill switch) and `NOT_CONFIGURED` (engaged mode, no
 *     credential): `configured: false`, no probe is attempted.
 *   - `SHADOW`/`ENFORCE` with a probe that answered an empty list:
 *     account `empty` — "connected, account empty (no sync yet)". The
 *     cmem.ai account currently holds NO synced memories, so this is the
 *     expected live reading until a first sync exists; it is NOT an error.
 *   - Probe answered with items: account `non-empty`.
 *   - Probe failed: account `error`, with the connector's error kind.
 *   - Configured but no probe supplied: account `unknown`, probe `null`.
 */
export interface ClaudeMemPlaneStatus {
	plane: "claude-mem";
	state: ClaudeMemLifecycleState;
	configured: boolean;
	account: "empty" | "non-empty" | "unknown" | "error";
	/** The last probe's outcome; `null` when no probe was supplied or the plane is not configured. */
	probe: { ok: boolean; error_kind?: string } | null;
	message: string;
}

/** The probe the status reading runs: one connector recall-shaped call (a search or timeline read against stubs/fake in tests). */
export type ClaudeMemProbe = () => Promise<ClaudeMemResult<readonly unknown[]>>;

export async function claudeMemPlaneStatus(settings: ClaudeMemSettingsLike, probe?: ClaudeMemProbe, deadlineMs = 1_500): Promise<ClaudeMemPlaneStatus> {
	const state = claudeMemLifecycleState(settings);
	const base = { plane: "claude-mem" as const, state };
	if (state === "DISABLED") return { ...base, configured: false, account: "unknown", probe: null, message: "disabled: SUBSTRATE_CLAUDE_MEM is off (kill switch)" };
	if (state === "NOT_CONFIGURED") return { ...base, configured: false, account: "unknown", probe: null, message: "not configured: mode is engaged but no claude-mem credential is present" };
	if (probe === undefined) return { ...base, configured: true, account: "unknown", probe: null, message: "connected: configured, not probed" };
	let reply: ClaudeMemResult<readonly unknown[]>;
	try {
		// F-4 (review round 1): the probe is deadline-bounded here, so a hanging connector cannot hang the health surface.
		reply = await withDeadline(probe(), deadlineMs);
	} catch (cause) {
		// F-10 (review round 2): only a deadline expiry is a timeout. Any
		// other throw (a synchronous connector throw, a fetch throw the
		// connector did not convert) is a network-class failure, named so.
		const timedOut = cause instanceof Error && (cause.message === "deadline exceeded" || cause.name === "TimeoutError" || cause.name === "AbortError");
		return timedOut
			? { ...base, configured: true, account: "error", probe: { ok: false, error_kind: "timeout" }, message: "error: claude-mem probe did not answer within its deadline" }
			: { ...base, configured: true, account: "error", probe: { ok: false, error_kind: "network" }, message: "error: claude-mem probe threw" };
	}
	if (!reply.ok) return { ...base, configured: true, account: "error", probe: { ok: false, error_kind: reply.error.kind }, message: `error: claude-mem probe failed (${reply.error.kind})` };
	if (reply.value.length === 0) return { ...base, configured: true, account: "empty", probe: { ok: true }, message: "connected, account empty (no sync yet)" };
	return { ...base, configured: true, account: "non-empty", probe: { ok: true }, message: "connected, account has synced memories" };
}

/** `1`, `true`, `yes` or `on` (case- and space-insensitive) turns the scorecard on; anything else, blank included, is off. */
export function parseMemoryHealthFlag(raw: string | undefined): boolean {
	return envFlag(raw);
}

/** A fraction over its denominator, or `null` when the denominator is zero. */
function ratio(numerator: number, denominator: number): number | null {
	return denominator > 0 ? numerator / denominator : null;
}

/**
 * Scores one bank. An empty bank is `no-data` with every field null. Otherwise staleness is the age of the newest entry in days
 * (a timestamp ahead of `nowMs` counts as 0), and each rate is `null` only when its own denominator is zero.
 */
export function scoreBank(inputs: BankHealthInputs): BankScore {
	if (inputs.entryCount === 0) {
		return {
			bank: inputs.bank,
			state: "no-data",
			staleness_days: null,
			contradiction_rate: null,
			hit_rate: null,
			utility: null,
			write_rejection_rate: null,
		};
	}
	const newest = inputs.newestEntryMs;
	return {
		bank: inputs.bank,
		state: "ok",
		staleness_days: newest === null ? null : Math.max(0, (inputs.nowMs - newest) / DAY_MS),
		contradiction_rate: ratio(inputs.contradictedEntries, inputs.entryCount),
		hit_rate: ratio(inputs.recallHits, inputs.recallsIssued),
		utility: ratio(inputs.feedbackUseful, inputs.feedbackTotal),
		write_rejection_rate: ratio(inputs.writeRejections, inputs.writeAttempts),
	};
}

function isCount(value: unknown): value is number {
	return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isTime(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

/**
 * Checks a port's reading against the input contract. Returns the typed inputs, or `null` when a field is missing, not a
 * count, a timestamp that does not match the entry count, or a numerator above its denominator.
 */
export function validateHealthInputs(bank: string, raw: unknown): BankHealthInputs | null {
	if (bank === "" || typeof raw !== "object" || raw === null) return null;
	const fields = raw as Record<string, unknown>;
	const nowMs = fields.nowMs;
	const entryCount = fields.entryCount;
	const contradictedEntries = fields.contradictedEntries;
	const recallsIssued = fields.recallsIssued;
	const recallHits = fields.recallHits;
	const feedbackTotal = fields.feedbackTotal;
	const feedbackUseful = fields.feedbackUseful;
	const writeAttempts = fields.writeAttempts;
	const writeRejections = fields.writeRejections;
	if (!isTime(nowMs)) return null;
	if (!isCount(entryCount) || !isCount(contradictedEntries)) return null;
	if (!isCount(recallsIssued) || !isCount(recallHits)) return null;
	if (!isCount(feedbackTotal) || !isCount(feedbackUseful)) return null;
	if (!isCount(writeAttempts) || !isCount(writeRejections)) return null;
	const newest: number | null | undefined = fields.newestEntryMs === null ? null : isTime(fields.newestEntryMs) ? fields.newestEntryMs : undefined;
	if (newest === undefined) return null;
	if ((entryCount === 0) !== (newest === null)) return null;
	if (contradictedEntries > entryCount || recallHits > recallsIssued) return null;
	if (feedbackUseful > feedbackTotal || writeRejections > writeAttempts) return null;
	return {
		bank,
		nowMs,
		entryCount,
		newestEntryMs: newest,
		contradictedEntries,
		recallsIssued,
		recallHits,
		feedbackTotal,
		feedbackUseful,
		writeAttempts,
		writeRejections,
	};
}

/**
 * Reads one bank through the port under `deadlineMs`. Never throws: a timeout, a rejection and a reading that fails
 * {@link validateHealthInputs} each resolve as `unavailable` with its reason.
 */
export async function readHealthInputs(port: MemoryHealthPort, bank: string, deadlineMs: number): Promise<HealthRead> {
	const attempt = Promise.resolve()
		.then(() => port.readBank(bank))
		.then(
			(raw): { kind: "value"; raw: unknown } => ({ kind: "value", raw }),
			(): { kind: "error" } => ({ kind: "error" }),
		);
	const settled = await withDeadline(attempt, deadlineMs).catch((): { kind: "timeout" } => ({ kind: "timeout" }));
	if (settled.kind === "timeout") return { state: "unavailable", bank, reason: "timeout" };
	if (settled.kind === "error") return { state: "unavailable", bank, reason: "error" };
	const inputs = validateHealthInputs(bank, settled.raw);
	return inputs === null ? { state: "unavailable", bank, reason: "invalid" } : { state: "ok", inputs };
}

/**
 * The scorecard for a set of banks, in bank-name order. With the flag off it returns `disabled` and reads nothing. Duplicate
 * bank names count once.
 */
export async function memoryHealthScorecard(
	port: MemoryHealthPort,
	banks: readonly string[],
	deadlineMs: number,
	enabled: boolean,
): Promise<HealthScorecard> {
	if (!enabled) return { state: "disabled" };
	const names = [...new Set(banks)].sort();
	const reads = await Promise.all(names.map((bank) => readHealthInputs(port, bank, deadlineMs)));
	const scores: BankScore[] = [];
	const unavailable: { bank: string; reason: HealthUnavailableReason }[] = [];
	for (const read of reads) {
		if (read.state === "ok") scores.push(scoreBank(read.inputs));
		else unavailable.push({ bank: read.bank, reason: read.reason });
	}
	return { state: "ok", banks: scores, unavailable };
}
