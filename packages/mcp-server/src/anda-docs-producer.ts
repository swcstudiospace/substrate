/**
 * Doc-refresh producer (v1.17 phase 114, MF14): the production caller the phase 102 F3 poll loop never had.
 *
 * One cycle polls Greptime `agent_events` forward from the durable cursor ({@link pollAgentEvents}), observes the
 * file/change events into a {@link DebounceCoalescer}, and refreshes whatever is due through the injected F1
 * writer ({@link DocRefresher} over `executeIngest`, adapted to one doc by the CLI), holding spent docs in a
 * durable {@link HeldDocStore} until a later change or {@link retryHeldDocs} refreshes them. The cycle is registered as the {@link DOC_REFRESH_JOB_NAME} job at one
 * debounce window per poll, and only when an ingest is injected: the mcp-server cannot import the CLI's writer,
 * so the injection is the cross-package seam (the CLI's `substrate docs doc-refresh` builds it; a host may too).
 *
 * The producer rides `SUBSTRATE_ANDA_DOCS` — no new flag. The service registers it only when every precondition
 * holds (docs on, Anda on, a Greptime client, an injected ingest, a cursor path) and logs one named line per
 * missing precondition otherwise, so an unwired deployment is visible, never silently inert.
 *
 * Cursor discipline (no loss): the stored cursor never advances past the oldest event still pending in the
 * coalescer — it stores one below that event's cursor, so a restart re-delivers the event into the coalescer (a
 * duplicate observation, never a loss) — and never moves backwards. A held poll (the Greptime read failed and
 * {@link pollAgentEvents} failed open) leaves the cursor untouched and ingests nothing.
 *
 * Deliberate boundary: a refreshed doc does NOT call `DocFormation.form` from here. No references reader exists
 * anywhere in the repo (a `DocReference` needs path, contentSha256, title and excerpt; nothing produces them
 * from a docKey), and inventing one is a new feature, not MF14's closure. `form`'s caller remains the service's
 * public `formDocEvent` seam for a future references-bearing caller.
 *
 * A cycle never rejects, as the sleep tick never does: ingest failures end as refresher outcomes, and an
 * unexpected failure (a held file that cannot be written among them) is reported once and answered as a held
 * cycle with the cursor unchanged.
 */
import type { JobRegistration, JobScheduler } from "./anda-sleep.ts";
import {
	DebounceCoalescer,
	DocRefresher,
	loadCursor,
	pollAgentEvents,
	storeCursor,
	type GreptimeQuery,
	type HeldDocStore,
	type IngestFn,
	type RefreshOutcome,
} from "./planes/doc-refresh.ts";
import { redact } from "./redact.ts";

/** The name the doc-refresh job registers under. */
export const DOC_REFRESH_JOB_NAME = "anda-doc-refresh";

/** The interval between poll cycles: one debounce window (`DEFAULT_DEBOUNCE_WINDOW_MS`) per poll. */
export const DOC_REFRESH_POLL_INTERVAL_MS = 60_000;

/** What one poll cycle did, for the operator command and the service's callers. */
export interface DocRefreshPollOutcome {
	/** True when the Greptime read failed and the cycle failed open: cursor untouched, no ingest attempted. */
	held: boolean;
	/** File/change events the poll returned. Zero when held. */
	events: number;
	/** Due docs the refresher re-ingested. */
	refreshed: number;
	/** Due docs that spent their budget and are now held. */
	deadLettered: number;
	/** The durable cursor after the cycle: the value stored, or the loaded cursor when nothing advanced. */
	cursor: number;
}

/** One cycle's dependencies: the Greptime read, the cursor file, the injected writer and the held-doc store. */
export interface DocRefreshCycleDeps {
	query: GreptimeQuery;
	cursorPath: string;
	ingest: IngestFn;
	held: HeldDocStore;
	/** The clock, in ms since the epoch, for the coalescer's windows. Omitted: `Date.now`. */
	now?: () => number;
	/** Where an unexpected cycle failure is reported. Omitted: stderr, redacted. */
	report?: (line: string) => void;
	/** Test seam: the coalescer the cycles observe into. A caller that runs many cycles (the service) passes one persistent instance. Omitted: a fresh one per call. */
	coalescer?: DebounceCoalescer;
	/** Test seam: the refresher due items are refreshed through. Omitted: one built from `ingest` and `held`. */
	refresher?: DocRefresher;
}

/** The producer's registration dependencies: one cycle's, plus the scheduler the job registers on. */
export interface DocRefreshProducerDeps extends DocRefreshCycleDeps {
	scheduler: JobScheduler;
}

function stderrReport(line: string): void {
	process.stderr.write(`${redact(line)}\n`);
}

/** The caller's coalescer when one is shared in, else a fresh one on the caller's clock (or the wall clock). */
function coalescerOf(deps: DocRefreshCycleDeps): DebounceCoalescer {
	return deps.coalescer ?? new DebounceCoalescer(deps.now === undefined ? {} : { now: deps.now });
}

function refresherOf(deps: DocRefreshCycleDeps): DocRefresher {
	return deps.refresher ?? new DocRefresher({ ingest: deps.ingest, held: deps.held });
}

/** Try every held doc again, on demand: a success releases it, a spent budget holds it anew. The cursor does not move. */
export async function retryHeldDocs(deps: DocRefreshCycleDeps): Promise<RefreshOutcome[]> {
	return refresherOf(deps).refreshDue(deps.held.list().map(({ docKey, cursor }) => ({ docKey, cursor })));
}

/**
 * One poll cycle: load the cursor, poll, observe, refresh what is due, store the cursor under the no-loss rule.
 * Never rejects. A held poll reports through `pollAgentEvents`' own line and answers `held` with the loaded
 * cursor; an unexpected failure is reported once and answered the same way.
 */
export async function runDocRefreshPollCycle(deps: DocRefreshCycleDeps): Promise<DocRefreshPollOutcome> {
	const coalescer = coalescerOf(deps);
	const refresher = refresherOf(deps);
	let since = 0;
	try {
		since = loadCursor(deps.cursorPath);
		const poll = await pollAgentEvents(deps.query, { since });
		if (poll.held) return { held: true, events: 0, refreshed: 0, deadLettered: 0, cursor: since };
		for (const event of poll.events) coalescer.observe(event);
		const outcomes = await refresher.refreshDue(coalescer.due());
		let cursor = poll.cursor;
		for (const outcome of outcomes) if (outcome.cursor > cursor) cursor = outcome.cursor;
		const oldestPending = coalescer.oldestPendingCursor();
		if (oldestPending !== null && oldestPending - 1 < cursor) cursor = oldestPending - 1;
		if (cursor > since) storeCursor(deps.cursorPath, cursor);
		else cursor = since;
		return {
			held: false,
			events: poll.events.length,
			refreshed: outcomes.filter((outcome) => outcome.outcome === "refreshed").length,
			deadLettered: outcomes.filter((outcome) => outcome.outcome === "dead-lettered").length,
			cursor,
		};
	} catch (cause) {
		(deps.report ?? stderrReport)(`doc-refresh: poll cycle failed: ${cause instanceof Error ? cause.message : String(cause)}`);
		return { held: true, events: 0, refreshed: 0, deadLettered: 0, cursor: since };
	}
}

/**
 * One explicit cycle, drained: the poll cycle, then a flush of whatever the coalescer still holds, refreshed
 * through the same refresher. This is the one-shot form an operator command runs — a fresh process has no
 * later tick to drain a pending window, so observing without draining would refresh nothing, ever. A held
 * cycle stays held: nothing is flushed and nothing is ingested. The stored cursor advances past the flushed
 * docs once they land, under the same never-backwards rule.
 */
export async function runDocRefreshPollOnce(deps: DocRefreshCycleDeps): Promise<DocRefreshPollOutcome> {
	const coalescer = coalescerOf(deps);
	const refresher = refresherOf(deps);
	const beforeCycle = loadCursor(deps.cursorPath);
	const cycle = await runDocRefreshPollCycle({ ...deps, coalescer, refresher });
	if (cycle.held) return cycle;
	let flushed: RefreshOutcome[];
	const pendingFlush = coalescer.flush();
	try {
		flushed = await refresher.refreshDue(pendingFlush);
	} catch (cause) {
		// flush() cleared the coalescer and the cycle may already have stored a cursor
		// past these events: pull it back to one below the oldest flushed event (never
		// below the pre-cycle cursor) so a restart re-delivers them. Re-observing would
		// only survive in this process.
		(deps.report ?? stderrReport)(`doc-refresh: drain failed: ${cause instanceof Error ? cause.message : String(cause)}`);
		if (pendingFlush.length > 0) {
			const restored = Math.max(beforeCycle, Math.min(...pendingFlush.map((event) => event.cursor)) - 1);
			if (restored < loadCursor(deps.cursorPath)) storeCursor(deps.cursorPath, restored);
			return { ...cycle, held: true, cursor: restored };
		}
		return { ...cycle, held: true };
	}
	if (flushed.length === 0) return cycle;
	let cursor = loadCursor(deps.cursorPath);
	for (const outcome of flushed) if (outcome.cursor > cursor) cursor = outcome.cursor;
	if (cursor > cycle.cursor) storeCursor(deps.cursorPath, cursor);
	else cursor = cycle.cursor;
	return {
		...cycle,
		refreshed: cycle.refreshed + flushed.filter((outcome) => outcome.outcome === "refreshed").length,
		deadLettered: cycle.deadLettered + flushed.filter((outcome) => outcome.outcome === "dead-lettered").length,
		cursor,
	};
}

/**
 * Register the poll job when `enabled` (the service has already judged the preconditions). Off: returns null
 * and the scheduler sees no registration at all. On: registers {@link DOC_REFRESH_JOB_NAME} at
 * {@link DOC_REFRESH_POLL_INTERVAL_MS}; a cycle still running is not overlapped by the next one, as the sleep
 * job's tick is not. Cancelling stops future cycles and drains the coalescer: whatever it still holds is
 * refreshed through the refresher rather than dropped.
 */
export function registerDocRefreshProducer(enabled: boolean, deps: DocRefreshProducerDeps): JobRegistration | null {
	if (!enabled) return null;
	const coalescer = coalescerOf(deps);
	const refresher = refresherOf(deps);
	const cycle: DocRefreshCycleDeps = { ...deps, coalescer, refresher };
	let running: Promise<void> | null = null;
	const tick = async (): Promise<void> => {
		if (running !== null) return running;
		running = runDocRefreshPollCycle(cycle).then(() => undefined);
		try {
			await running;
		} finally {
			running = null;
		}
	};
	const registration = deps.scheduler.register(DOC_REFRESH_JOB_NAME, DOC_REFRESH_POLL_INTERVAL_MS, tick);
	return {
		cancel: () => {
			registration.cancel();
			void refresher.refreshDue(coalescer.flush()).then(
				() => undefined,
				() => undefined,
			);
		},
	};
}
