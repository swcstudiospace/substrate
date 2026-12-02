/**
 * GSPL loop fanout wiring (Phase 3, unit U7 surfacing): `emitWithLoopFanout`
 * routes an accepted `loop.transition` event through `fanoutTransition` after
 * the primary emit succeeds, behind `SUBSTRATE_LOOP_FANOUT` (default off).
 *
 * Fail-open, always: with the flag off, or when the event is not a
 * `loop.transition`, the wrapper is a pure passthrough — the emit runs once
 * and its result returns untouched, byte-identical to calling the emit
 * directly. Fanout never fails an emit: a writer failure is reported by
 * name only (the error's class, never its message), and even a fanout
 * that throws is logged and swallowed rather than propagated.
 *
 * The writers are injected: `loopFanoutStubWriters` names the five stores
 * (clock, firehose, graph, hotstate, notary) as no-op stubs; the store
 * units replace each stub's body with its write.
 */
import { LOOP_TRANSITION_ACTION, parseLoopTransition, type LoopTransitionEvent } from "./loop-event.ts";
import { fanoutTransition, type FanoutReport, type FanoutWriter } from "./loop-fanout.ts";

/** The env flag that enables loop fanout. Default off. */
export const LOOP_FANOUT_ENV = "SUBSTRATE_LOOP_FANOUT";

const FANOUT_ON_VALUES: Record<string, true> = { "1": true, true: true, yes: true, on: true };

/** Whether loop fanout is enabled under `env`. Unset or any other value is off. */
export function isLoopFanoutEnabled(env: Record<string, string | undefined> = process.env): boolean {
	const raw = env.SUBSTRATE_LOOP_FANOUT;
	return raw !== undefined && Object.hasOwn(FANOUT_ON_VALUES, raw.trim().toLowerCase());
}

/**
 * The five store writers by name, as no-op stubs. Each `write` is the seam
 * its store unit fills with that store's write call; naming the writers now
 * keeps the fanout order (clock, firehose, graph, hotstate, notary) visible
 * at the single call site.
 */
export const loopFanoutStubWriters: readonly FanoutWriter<LoopTransitionEvent>[] = [
	{ name: "clock", write: () => {} },
	{ name: "firehose", write: () => {} },
	{ name: "graph", write: () => {} },
	{ name: "hotstate", write: () => {} },
	{ name: "notary", write: () => {} },
];

/** What `emitWithLoopFanout` needs from its caller. */
export interface LoopFanoutWireDeps<E, R> {
	/** The primary emit; called exactly once per event. */
	emit: (event: E) => Promise<R>;
	/** The store writers driven after a successful emit, in order. */
	writers: readonly FanoutWriter<LoopTransitionEvent>[];
	/** Env to read the flag from; `process.env` when omitted. */
	env?: Record<string, string | undefined>;
	/** Fanout failure log, names only; `console.warn` when omitted. */
	log?: (message: string) => void;
}

/** The parsed transition an event carries, or null when it is not one. */
function asTransition(event: { payload?: unknown }): LoopTransitionEvent | null {
	const payload = event.payload;
	if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return null;
	if ((payload as Record<string, unknown>)["action"] !== LOOP_TRANSITION_ACTION) return null;
	// A transition the primary emit accepted parses; a payload that does not
	// is another event's shape, so fanout skips it rather than failing.
	const parsed = parseLoopTransition(payload);
	return parsed.type === "refused" ? null : parsed.event;
}

/**
 * Emit `event` through `deps.emit`, then — when `SUBSTRATE_LOOP_FANOUT` is
 * on and the event is a `loop.transition` — fan the parsed transition out to
 * every writer in order. The emit's result always returns untouched, and
 * fanout never throws into it.
 */
export async function emitWithLoopFanout<E extends { payload?: unknown }, R>(event: E, deps: LoopFanoutWireDeps<E, R>): Promise<R> {
	const result = await deps.emit(event);
	const env = deps.env ?? process.env;
	if (!isLoopFanoutEnabled(env)) return result;
	const transition = asTransition(event);
	if (transition === null) return result;
	const log = deps.log ?? ((message: string) => console.warn(message));
	let report: FanoutReport;
	try {
		report = await fanoutTransition(transition, deps.writers);
	} catch (error) {
		log(`loop fanout failed: ${error instanceof Error ? error.name : "UnknownError"}`);
		return result;
	}
	for (const writerResult of report.results) {
		if (!writerResult.ok) log(`loop fanout writer "${writerResult.name}" failed: ${writerResult.error ?? "UnknownError"}`);
	}
	return result;
}
