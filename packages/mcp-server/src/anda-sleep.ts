/**
 * Anda sleep scheduler (MF12, `SUBSTRATE_ANDA_SLEEP`): the F4 sleep bridge as a periodic job.
 *
 * Each tick reads the sleep facts ({@link readAndaSleepInput}), asks {@link decideSleepScope} (the F4 mapping,
 * reused as is) whether a settlement is due, and when one is, settles it through {@link runSleepBridge}. Every
 * decision is recorded to Greptime `anda_sleep_runs` through the Greptime writer, in two append-only rows under
 * one `run_id`:
 *
 *   - `due`: written BEFORE the settlement. Fail-closed: when this row cannot be recorded, no settlement is
 *     requested from the nexus, so nothing mutates unrecorded.
 *   - `settled` or `refused`: written after it, with the settlement counts or the nexus's closed reason.
 *
 * Input bound: the formation journal is read as a tail, never whole. At most {@link ANDA_SLEEP_JOURNAL_WINDOW_LINES} of its last lines
 * are read, and the formed count is capped at {@link ANDA_SLEEP_FORMED_CAP} (the largest scope threshold, 168, plus one). The F4 mapping
 * only compares the count with 21, 42 and 168, so a count capped at 169 gives the same scope as the full count. Consequences: a formed
 * write older than the window is not counted, and with no full settlement ever the age runs from the earliest write in the window.
 *
 * The job is registered only when the flag is on ({@link registerAndaSleepJob}); with the flag off it never
 * touches the scheduler. A tick never rejects: a failed input read answers no decision (no row is written), a
 * refused settlement is recorded as such, and a failed record is reported once.
 */
import { randomUUID } from "node:crypto";
import { open, type FileHandle } from "node:fs/promises";
import { decideSleepScope, runSleepBridge, type SleepInput } from "./anda/formation.ts";
import type { NexusPort } from "./anda/port.ts";
import type { AndaSleepRunRow, GreptimeClient } from "./greptime.ts";
import { redact } from "./redact.ts";

/** The name the sleep job registers under. */
export const ANDA_SLEEP_JOB_NAME = "anda-sleep";

/** The interval between sleep ticks: ten minutes. A tick settles nothing unless a scope is due. */
export const ANDA_SLEEP_INTERVAL_MS = 600_000;

/** The deadline of one sleep-input read: the Greptime lookups and the journal scan together. Past it, no decision this tick. */
export const ANDA_SLEEP_READ_DEADLINE_MS = 2_000;

/** The most journal lines one sleep-input read takes, from the end of the formation queue journal. */
export const ANDA_SLEEP_JOURNAL_WINDOW_LINES = 2_000;

/** The formed count's cap: one more than the largest F4 threshold (168), so every scope decision is unchanged. */
export const ANDA_SLEEP_FORMED_CAP = 169;

/** The bytes per journal line the tail read budgets for. A line longer than this shortens the window; it never widens the read. */
const TAIL_BYTES_PER_LINE = 1_024;

const MS_PER_HOUR = 3_600_000;

/** The one Greptime write the sleep job makes, and the one read its input takes. */
export type AndaSleepLedger = Pick<GreptimeClient, "insertAndaSleepRun">;

/** The Greptime read the sleep input takes: the newest settled run, per scope or across all of them. */
export type AndaSleepHistory = Pick<GreptimeClient, "latestAndaSleepSettled">;

/** A registered job: cancelling it stops its future runs. */
export interface JobRegistration {
	cancel(): void;
}

/** Registers periodic jobs. Production uses an unref'd interval; a test injects a fake that records registrations. */
export interface JobScheduler {
	register(name: string, intervalMs: number, run: () => Promise<void>): JobRegistration;
}

/** The sleep job's dependencies. `readInput` answers null when there is no basis for a decision this tick. */
export interface AndaSleepJobDeps {
	port: NexusPort;
	space: string;
	readInput: () => SleepInput | null | Promise<SleepInput | null>;
	ledger: AndaSleepLedger;
	scheduler: JobScheduler;
	/** The clock, in ms since the epoch, for the row's instant. Omitted: `Date.now`. */
	now?: () => number;
	/** The run identifier. Omitted: a random UUID. */
	newRunId?: () => string;
	/** Where a failed read or record is reported. Omitted: stderr, redacted. */
	report?: (line: string) => void;
}

/** What one tick needs: the job's deps without its scheduler. */
export type AndaSleepTickDeps = Omit<AndaSleepJobDeps, "scheduler">;

/** Production scheduler: one unref'd interval per job, so a sleep tick never holds the process. */
export const INTERVAL_JOB_SCHEDULER: JobScheduler = {
	register(_name, intervalMs, run) {
		const timer = setInterval(() => {
			void run().catch(() => undefined);
		}, intervalMs);
		timer.unref();
		return {
			cancel: () => clearInterval(timer),
		};
	},
};

function stderrReport(line: string): void {
	process.stderr.write(`${redact(line)}\n`);
}

/**
 * One sleep tick. Returns the run's last recorded row (`settled` or `refused`), or null when nothing was
 * due, when the input could not be read, or when the `due` row could not be recorded. Never rejects.
 */
export async function runAndaSleepTick(deps: AndaSleepTickDeps): Promise<AndaSleepRunRow | null> {
	const report = deps.report ?? stderrReport;
	const clock = deps.now ?? Date.now;
	let input: SleepInput | null;
	try {
		input = await deps.readInput();
	} catch (cause) {
		report(`anda-sleep: reading sleep input failed: ${String(cause)}`);
		return null;
	}
	if (input === null) return null;
	const scope = decideSleepScope(input);
	if (scope === null) return null;

	const runId = deps.newRunId ? deps.newRunId() : randomUUID();
	const at = new Date(clock()).toISOString();
	const base = {
		run_id: runId,
		at,
		scope,
		reason: null,
		formed_since_last: input.formedSinceLastSleep,
		corrections: null,
		archived: null,
		commitments_due: null,
	} as const;

	const due: AndaSleepRunRow = { ...base, phase: "due" };
	try {
		await deps.ledger.insertAndaSleepRun(due);
	} catch (cause) {
		report(`anda-sleep: recording the due decision failed; no settlement requested: ${String(cause)}`);
		return null;
	}

	const settled = await runSleepBridge(deps.port, deps.space, input);
	let row: AndaSleepRunRow;
	if (settled.ran) {
		row = {
			...base,
			phase: "settled",
			corrections: settled.report.corrections,
			archived: settled.report.archived,
			commitments_due: settled.report.commitmentsDue,
		};
	} else if ("reason" in settled) {
		row = { ...base, phase: "refused", reason: settled.reason };
	} else {
		row = { ...base, phase: "refused", reason: "unavailable" };
	}
	try {
		await deps.ledger.insertAndaSleepRun(row);
	} catch (cause) {
		report(`anda-sleep: recording the ${row.phase} run failed: ${String(cause)}`);
		return null;
	}
	return row;
}

/**
 * Register the sleep job when `enabled` (the `SUBSTRATE_ANDA_SLEEP` flag). Off: returns null and the scheduler
 * sees no registration at all. On: registers {@link ANDA_SLEEP_JOB_NAME} at {@link ANDA_SLEEP_INTERVAL_MS} and
 * returns its registration. A tick that is still running is not overlapped by the next one.
 */
export function registerAndaSleepJob(enabled: boolean, deps: AndaSleepJobDeps): JobRegistration | null {
	if (!enabled) return null;
	let running: Promise<void> | null = null;
	const tick = async (): Promise<void> => {
		if (running !== null) return running;
		running = runAndaSleepTick(deps).then(() => undefined);
		try {
			await running;
		} finally {
			running = null;
		}
	};
	return deps.scheduler.register(ANDA_SLEEP_JOB_NAME, ANDA_SLEEP_INTERVAL_MS, tick);
}

/** What the sleep input reader takes: the Greptime history, the formation queue journal, and its deadline. */
export interface AndaSleepInputDeps {
	history: AndaSleepHistory;
	/** The formation queue journal (`formationQueueJournalPath()`): one `{id, surface, action, at}` line per queue event. */
	journalPath: string;
	/** The read's deadline in ms. Past it the read fails open. */
	deadlineMs: number;
	/** The clock, in ms since the epoch. Omitted: `Date.now`. */
	now?: () => number;
}

/**
 * The sleep facts from the substrate's own records, or null when they cannot be read in time. The formed count is
 * the number of formation-queue `resolved` events (formed writes the nexus accepted) since the last settled sleep;
 * hours since the last full settlement come from the newest settled `full` run. With no full settlement ever, the
 * age runs from the earliest formed write (or is zero when none exists). Fail-open: any error or overrun is null,
 * and a null input writes no row.
 */
export async function readAndaSleepInput(deps: AndaSleepInputDeps): Promise<SleepInput | null> {
	try {
		return await withDeadline(sleepInputFrom(deps), deps.deadlineMs);
	} catch {
		return null;
	}
}

async function sleepInputFrom(deps: AndaSleepInputDeps): Promise<SleepInput> {
	const clock = deps.now ?? Date.now;
	const [lastSettled, lastFull] = await Promise.all([deps.history.latestAndaSleepSettled(null), deps.history.latestAndaSleepSettled("full")]);
	const settledAt = lastSettled === null ? 0 : parseInstant(lastSettled);
	const fullAt = lastFull === null ? null : parseInstant(lastFull);
	const formed = await formedInstants(deps.journalPath);
	const formedSinceLastSleep = Math.min(ANDA_SLEEP_FORMED_CAP, formed.filter((at) => at > settledAt).length);
	const formedSinceFull = fullAt === null ? formed.length : formed.filter((at) => at > fullAt).length;
	const origin = fullAt ?? formed.reduce((earliest, at) => Math.min(earliest, at), clock());
	return {
		formedSinceLastSleep,
		hoursSinceFull: Math.max(0, (clock() - origin) / MS_PER_HOUR),
		hasFormed: formedSinceFull > 0,
	};
}

function parseInstant(value: string): number {
	const at = Date.parse(value);
	if (Number.isNaN(at)) throw new Error(`anda-sleep: unreadable instant ${value}`);
	return at;
}

/**
 * The instants of the last {@link ANDA_SLEEP_JOURNAL_WINDOW_LINES} `resolved` journal lines, in ms. Only the file's tail is read: at most
 * that many lines' worth of bytes from the end, and the partial first line is dropped. A journal not yet written is empty; an unreadable
 * one throws.
 */
async function formedInstants(path: string): Promise<number[]> {
	let handle: FileHandle;
	try {
		handle = await open(path, "r");
	} catch (cause) {
		if (typeof cause === "object" && cause !== null && "code" in cause && cause.code === "ENOENT") return [];
		throw cause;
	}
	let lines: string[] = [];
	try {
		const { size } = await handle.stat();
		const start = Math.max(0, size - ANDA_SLEEP_JOURNAL_WINDOW_LINES * TAIL_BYTES_PER_LINE);
		const buffer = Buffer.alloc(size - start);
		let filled = 0;
		while (filled < buffer.length) {
			const { bytesRead } = await handle.read(buffer, filled, buffer.length - filled, start + filled);
			if (bytesRead === 0) break;
			filled += bytesRead;
		}
		lines = buffer.subarray(0, filled).toString("utf8").split("\n");
		// The text after the final newline is a write still in flight, not a journal line: it is not counted.
		lines.pop();
		if (start > 0) lines.shift();
	} finally {
		await handle.close();
	}
	lines = lines.slice(-ANDA_SLEEP_JOURNAL_WINDOW_LINES);
	const instants: number[] = [];
	for (const line of lines) {
		if (line.trim() === "") continue;
		// A corrupt complete line throws, and the caller fails open: the decision is withheld, never taken from a partial count. The window
		// is bounded, so a corrupt line suspends decisions only until it slides out of the tail.
		const entry: unknown = JSON.parse(line);
		if (entry === null || typeof entry !== "object" || !("action" in entry) || entry.action !== "resolved") continue;
		if (!("at" in entry) || typeof entry.at !== "string") throw new Error("anda-sleep: journal resolved line without an instant");
		instants.push(parseInstant(entry.at));
	}
	return instants;
}

/** Race `work` against the deadline; the timer never holds the process. */
function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
	const { promise: late, reject } = Promise.withResolvers<never>();
	const timer = setTimeout(() => reject(new Error("anda-sleep: input read past its deadline")), ms);
	timer.unref?.();
	return Promise.race([work, late]).finally(() => clearTimeout(timer));
}
