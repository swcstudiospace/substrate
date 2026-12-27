/**
 * Anda write-attribution journal (FR-31b, `SUBSTRATE_ANDA_WRITE_JOURNAL`): every Nexus write that
 * settles through the substrate host's Anda client is attributed — writer, surface, session, time —
 * in the Greptime `anda_write_journal` table, so Nexus accretion is never again anonymous.
 *
 * The client hook ({@link AndaWriteEvent}) fires after a write settles; this module maps the event to
 * a journal row and records it. Recording is best-effort by design: the write has already happened, so
 * a journal failure is reported (once per failure, through `onError`) and swallowed — attribution must
 * never break memory formation. Inserts are bounded: at most {@link ANDA_JOURNAL_MAX_IN_FLIGHT} are
 * pending at once, and an event arriving while the bound is full is dropped (reported once per
 * saturation episode), so a slow or down Greptime never accumulates work on the write path. The
 * one-week attribution census (the item's phase 3) measures the journal against the Nexus-side
 * accretion it can observe.
 *
 * What the journal can and cannot attribute, honestly: `observe` inputs carry an actor, so those rows
 * name the writer. The other write methods' inputs carry no actor and no session — the port contract
 * has neither — so their rows name the host (`substrate-host`) as writer and leave the session empty
 * rather than inventing one. The surface is read from the space (`sub-<surface>`); the shared space
 * names the surface `shared`. A `forget` dry run mutates nothing and is journaled as a read. A
 * non-mutating KIP verb (FIND, DESCRIBE, …) through `executeKip` is not journaled at all: read
 * traffic would dominate the table and its insert volume while attributing no accretion.
 */
import type { AndaWriteJournalRow, GreptimeClient } from "./greptime.ts";
import type { AndaWriteEvent } from "./planes/anda.ts";

/** The writer named when a write carries no actor of its own: the substrate host itself. */
export const ANDA_JOURNAL_HOST_WRITER = "substrate-host";

/** The most journal inserts pending at once; an event past the bound is dropped, never queued. */
export const ANDA_JOURNAL_MAX_IN_FLIGHT = 64;

/** KIP verbs that mutate the space. Any other verb through `executeKip` is journaled as a read. */
const KIP_WRITE_VERBS: ReadonlySet<string> = new Set(["UPSERT", "UPDATE", "DELETE", "DROP", "CREATE", "INSERT"]);

/** The surface a space names: `sub-<surface>` names the surface; the shared space names `shared`; any other space names itself. */
export function surfaceOfSpace(space: string): string {
	if (space === "sub-shared") return "shared";
	return space.startsWith("sub-") ? space.slice("sub-".length) : space;
}

/** Whether one client event is a mutating write (a `forget` dry run and non-mutating KIP verbs are reads). */
export function eventKind(event: AndaWriteEvent): "write" | "read" {
	if (event.method === "executeKip") return event.verb !== null && KIP_WRITE_VERBS.has(event.verb) ? "write" : "read";
	if (event.method === "forget" && event.dryRun) return "read";
	return "write";
}

/** Map one settled client event to its journal row at `at` (an ISO instant). Pure: the census replays it. */
export function andaWriteJournalRow(event: AndaWriteEvent, at: string): AndaWriteJournalRow {
	return {
		at,
		writer: event.actor !== null && event.actor !== "" ? event.actor : ANDA_JOURNAL_HOST_WRITER,
		surface: surfaceOfSpace(event.space),
		session: "",
		method: event.method,
		space: event.space,
		kind: eventKind(event),
		outcome: event.outcome,
		receipt: event.receiptId,
	};
}

/** The one Greptime write the journal makes. */
export type AndaWriteJournalSink = Pick<GreptimeClient, "insertAndaWriteJournal">;

export interface AndaWriteJournal {
	/** The client hook: record one settled write attempt. Never throws. */
	record(event: AndaWriteEvent): void;
}

/**
 * Build the journal over a sink (null while Greptime is unavailable: events are dropped, which the
 * caller surfaces at boot — the journal is not silently absent). `record` starts the insert and
 * reports a failure through `onError`; it never throws and never blocks the write path. Non-mutating
 * `executeKip` calls are skipped, and while `maxInFlight` inserts are pending further events are
 * dropped, reported once until the backlog drains below the bound.
 */
export function createAndaWriteJournal(deps: {
	sink: (() => AndaWriteJournalSink | null) | AndaWriteJournalSink | null;
	now?: () => number;
	onError?: (cause: unknown) => void;
	maxInFlight?: number;
}): AndaWriteJournal {
	const now = deps.now ?? (() => Date.now());
	const maxInFlight = deps.maxInFlight ?? ANDA_JOURNAL_MAX_IN_FLIGHT;
	const sinkOf = typeof deps.sink === "function" ? (deps.sink as () => AndaWriteJournalSink | null) : () => deps.sink as AndaWriteJournalSink | null;
	let inFlight = 0;
	let saturated = false;
	const report = (cause: unknown): void => {
		try {
			deps.onError?.(cause);
		} catch {
			// Reporting a journal failure must not fail either.
		}
	};
	return {
		record(event: AndaWriteEvent): void {
			if (event.method === "executeKip" && eventKind(event) === "read") return;
			const sink = sinkOf();
			if (sink === null) return;
			if (inFlight >= maxInFlight) {
				if (!saturated) {
					saturated = true;
					report(new Error(`journal saturated: ${maxInFlight} inserts pending, dropping events until the backlog drains`));
				}
				return;
			}
			saturated = false;
			inFlight += 1;
			const row = andaWriteJournalRow(event, new Date(now()).toISOString());
			void sink
				.insertAndaWriteJournal(row)
				.catch(report)
				.finally(() => {
					inFlight -= 1;
				});
		},
	};
}
