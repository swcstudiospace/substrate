/**
 * GSPL loop event ordering — gated wire (Graph Engineering upgrade unit 3):
 * `orderEventsGated` puts `createEventOrderer` on the replay/accept path
 * behind `SUBSTRATE_LOOP_EVENTORDER` (default off), fail-open.
 *
 * Flag off: a pure passthrough — `{ ordered: events, deadLettered: [] }`
 * with no orderer created, so the input order is preserved exactly. The
 * parse matches `config.ts`'s `toggleOn`: `1`, `true`, `yes` or `on` (any
 * case, trimmed); anything else, unset included, is off.
 *
 * Flag on: each event — each with a numeric `seq` — is pushed through
 * `createEventOrderer` in input order, and the call returns the applied
 * events in seq order plus the dead-lettered seqs: both the beyond-window
 * dead-letters from the pushes and the still-buffered seqs `flush`
 * dead-letters at the end, sorted ascending, since after the pass a gap
 * that never filled can never apply. An orderer throw is fail-open:
 * the input passes through with `deadLettered: []` and the error's
 * class name only, never its message.
 */
import { envFlag } from "./env-flag.ts";
import { createEventOrderer, type SequencedEvent } from "./loop-event-order.ts";

/** The env flag that enables seq ordering. Default off. */
export const LOOP_EVENTORDER_ENV = "SUBSTRATE_LOOP_EVENTORDER";

/** `SUBSTRATE_LOOP_EVENTORDER`: on or 1/true/yes enables ordering. Anything else, unset included, is off. */
export function isLoopEventOrderEnabled(env: Record<string, string | undefined> = process.env): boolean {
	return envFlag(env[LOOP_EVENTORDER_ENV]);
}

/** What `orderEventsGated` needs from its caller. */
export interface OrderEventsGatedDeps {
	/** Env to read the flag from; `process.env` when omitted. */
	env?: Record<string, string | undefined>;
	/** Window size for the orderer; `DEFAULT_WINDOW_SIZE` when omitted. */
	windowSize?: number;
}

/** The gated ordering answer: applied events in seq order, dead-lettered seqs, or a fail-open error name. */
export interface OrderEventsGatedResult<E extends SequencedEvent> {
	ordered: E[];
	deadLettered: number[];
	error?: string;
}

/**
 * Order `events` in seq order through `createEventOrderer` when
 * `SUBSTRATE_LOOP_EVENTORDER` is on; otherwise — and on any orderer
 * throw, fail-open — pass the input through untouched with the error
 * class name only.
 */
export function orderEventsGated<E extends SequencedEvent>(events: readonly E[], deps: OrderEventsGatedDeps = {}): OrderEventsGatedResult<E> {
	const env = deps.env ?? process.env;
	if (!isLoopEventOrderEnabled(env)) return { ordered: [...events], deadLettered: [] };
	try {
		const orderer = createEventOrderer(deps.windowSize);
		const bySeq = new Map<number, E>();
		const ordered: E[] = [];
		const deadLettered: number[] = [];
		for (const event of events) {
			if (!bySeq.has(event.seq)) bySeq.set(event.seq, event);
			const result = orderer.push(event);
			for (const seq of result.applied) {
				const applied = bySeq.get(seq);
				if (applied !== undefined) ordered.push(applied);
			}
			deadLettered.push(...result.deadLettered);
		}
		deadLettered.push(...orderer.flush().deadLettered);
		deadLettered.sort((a, b) => a - b);
		return { ordered, deadLettered };
	} catch (error) {
		return { ordered: [...events], deadLettered: [], error: error instanceof Error ? error.name : "UnknownError" };
	}
}
