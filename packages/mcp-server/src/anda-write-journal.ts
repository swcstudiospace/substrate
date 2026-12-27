/**
 * Anda write-attribution journal (FR-31b, `SUBSTRATE_ANDA_WRITE_JOURNAL`): every Nexus write that
 * settles through the substrate host's Anda client is attributed — writer, surface, session, time —
 * in the Greptime `anda_write_journal` table, so Nexus accretion is never again anonymous.
 *
 * The client hook ({@link AndaWriteEvent}) fires after a write settles; this module maps the event to
 * a journal row and records it. Recording is best-effort by design: the write has already happened, so
 * a journal failure is reported (once per failure episode, through `onError`) and swallowed — attribution must
 * never break memory formation. Inserts are bounded: at most {@link ANDA_JOURNAL_MAX_IN_FLIGHT} are
 * pending at once, and an event arriving while the bound is full is dropped (reported once per
 * saturation episode), so a slow or down Greptime never accumulates work on the write path. The
 * one-week attribution census (the item's phase 3) measures the journal against the Nexus-side
 * accretion it can observe.
 *
 * What the journal can and cannot attribute, honestly: `observe` inputs carry an actor, but the actor
 * is caller-supplied, not authenticated. The space is what the host binds to the authenticated surface
 * (`spaceForSurface`), so an observe row names its actor as writer only when that actor is the surface
 * its space was resolved for; any other actor — a mismatch, a malformed name, or one past
 * {@link ANDA_JOURNAL_MAX_ACTOR_LENGTH} (checked here, not left to `spaceForSurface`) — is journaled as
 * {@link ANDA_JOURNAL_UNBOUND_WRITER}, never copied in, so no caller can attribute a row to another
 * writer or inflate the row with its actor. The other write methods' inputs carry no actor and no session — the port contract
 * has neither — so their rows name the host (`substrate-host`) as writer and leave the session empty
 * rather than inventing one. The surface is read from the space (`sub-<surface>`); the shared space
 * names the surface `shared`. Known reads are not journaled at all — the client reports neither a
 * `forget` dry run nor an `executeKip` led by a `KIP_READ_VERBS` verb (FIND, DESCRIBE, …) that names no
 * `KIP_WRITE_VERBS` verb as a bare word in its text, outside string literals, comments and identifiers (`kipReadOnly`) — since read traffic would dominate the
 * table while attributing no accretion. Every other `executeKip`, including a read-led command that also
 * carries a write statement,
 * is journaled, so a write is never lost to a verb the client cannot read: its row's kind is `write`
 * when the command names a {@link KIP_WRITE_VERBS} verb as a bare word (whatever its leading verb) and
 * `unclassified` otherwise (an unknown verb, or none readable, naming no write verb).
 */
import type { AndaWriteJournalRow, GreptimeClient } from "./greptime.ts";
import { spaceForSurface } from "./anda/port.ts";
import { KIP_WRITE_VERBS, type AndaWriteEvent } from "./planes/anda.ts";

/** The writer named when a write carries no actor of its own: the substrate host itself. */
export const ANDA_JOURNAL_HOST_WRITER = "substrate-host";

/** The writer named when a write's actor is not the surface its space is bound to: the claim is not recorded. */
export const ANDA_JOURNAL_UNBOUND_WRITER = "unbound";

/** The most journal inserts pending at once; an event past the bound is dropped, never queued. */
export const ANDA_JOURNAL_MAX_IN_FLIGHT = 64;

/** The longest actor that may be journaled as writer: the surface-name bound (`spaceForSurface` admits 1–64 characters). */
export const ANDA_JOURNAL_MAX_ACTOR_LENGTH = 64;

/** The surface a space names: `sub-<surface>` names the surface; the shared space names `shared`; any other space names itself. */
export function surfaceOfSpace(space: string): string {
	if (space === "sub-shared") return "shared";
	return space.startsWith("sub-") ? space.slice("sub-".length) : space;
}

/** A row's kind: `write` for a mutating method or an executeKip naming a {@link KIP_WRITE_VERBS} verb (leading or anywhere in the command); `unclassified` for any other executeKip the client reported. */
export function eventKind(event: AndaWriteEvent): "write" | "unclassified" {
	if (event.method === "executeKip") return event.namesWriteVerb || (event.verb !== null && KIP_WRITE_VERBS.has(event.verb)) ? "write" : "unclassified";
	return "write";
}

/** The writer one event is attributed to: its actor only where the actor, within the surface-name bound, is the surface its space is bound to. */
export function writerOf(event: AndaWriteEvent): string {
	if (event.actor === null || event.actor === "") return ANDA_JOURNAL_HOST_WRITER;
	if (event.actor.length > ANDA_JOURNAL_MAX_ACTOR_LENGTH) return ANDA_JOURNAL_UNBOUND_WRITER;
	return spaceForSurface(event.actor) === event.space ? event.actor : ANDA_JOURNAL_UNBOUND_WRITER;
}

/** Map one settled client event to its journal row at `at` (an ISO instant). Pure: the census replays it. */
export function andaWriteJournalRow(event: AndaWriteEvent, at: string): AndaWriteJournalRow {
	return {
		at,
		writer: writerOf(event),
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
 * caller reports at boot — the journal is not silently absent). `record` starts the insert and
 * reports a failure through `onError` once per failure episode (until an insert next succeeds); it
 * never throws and never blocks the write path. While `maxInFlight` inserts are pending further
 * events are dropped, reported once until the backlog drains below the bound.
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
	let failing = false;
	const report = (cause: unknown): void => {
		try {
			deps.onError?.(cause);
		} catch {
			// Reporting a journal failure must not fail either.
		}
	};
	const fail = (cause: unknown): void => {
		if (failing) return;
		failing = true;
		report(cause);
	};
	return {
		record(event: AndaWriteEvent): void {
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
			let insert: Promise<void>;
			try {
				insert = sink.insertAndaWriteJournal(andaWriteJournalRow(event, new Date(now()).toISOString()));
			} catch (cause) {
				fail(cause);
				return;
			}
			inFlight += 1;
			void Promise.resolve(insert)
				.then(() => {
					failing = false;
				}, fail)
				.finally(() => {
					inFlight -= 1;
				});
		},
	};
}
