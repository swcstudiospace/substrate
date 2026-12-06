/**
 * GSPL loop transition events (Phase 1, unit U1): a versioned schema and parser
 * for the transition event a loop FSM records when a node moves state.
 *
 * Closed vocabulary (`docs/event-vocabulary.md`): a transition is never a new
 * `EVENT_KIND`. It maps onto an existing kind with
 * `payload.action: "loop.transition"`; this module validates the transition
 * payload only, and never widens the vocabulary.
 *
 * Versioning: `schema_version` is the wire version, currently `"1"`. A major
 * version this parser does not know is refused with a typed code — it is never
 * guessed, upgraded or defaulted.
 */
import { z } from "zod";
import { IDEMPOTENCY_KEY_PATTERN } from "./event.ts";

/** A swarm run's correlation id: 1..200 characters of `[A-Za-z0-9._:-]`. Defined here, not in
 * `service.ts`: this module builds zod schemas from it at module-init time, and importing it from
 * the service module made initialisation order load-bearing (a TDZ failure whenever a new edge
 * reached this module before the service body ran). `service.ts` re-exports it for its importers. */
export const CORRELATION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,200}$/;

/** The `payload.action` a loop transition maps onto. No new event kind is added. */
export const LOOP_TRANSITION_ACTION = "loop.transition";

/** The current (and only known) major version of the transition schema. */
export const LOOP_TRANSITION_SCHEMA_VERSION = "1";

/** The phases a GSPL node can be in when it transitions. */
export const LOOP_PHASES = ["discuss", "plan", "execute", "verify", "ship"] as const;
export type LoopPhase = (typeof LOOP_PHASES)[number];

/**
 * Where an event came from: `"emitted"` for an FSM emission, `"inferred"` for a
 * legacy projection diff. The caller declares it; the parser never guesses it.
 */
export type LoopTransitionSource = "emitted" | "inferred";

/** The closed set of refusal codes a `refused` result carries, so callers branch on code, not prose. */
export const LOOP_TRANSITION_REFUSAL_CODES = ["invalid-event", "unknown-schema-version"] as const;
export type LoopTransitionRefusalCode = (typeof LOOP_TRANSITION_REFUSAL_CODES)[number];

/** A refusal: `code` is from the closed set; `field` names the offending field when one does. */
export interface LoopTransitionRefusal {
	code: LoopTransitionRefusalCode;
	field?: string;
	message: string;
}

/**
 * The transition event. `evidence_refs` is the only optional field (empty by
 * default); everything else is required. `correlation_id` reuses the swarm
 * correlation-id rule from `service.ts`, `idempotency_key` the 8-128 character
 * rule from `event.ts`, `wall_ts` is an ISO 8601 datetime and `seq` the
 * per-graph logical sequence.
 */
export const LoopTransitionSchema = z.object({
	graph_id: z.string().min(1),
	node_id: z.string().min(1),
	phase: z.enum(LOOP_PHASES),
	from_state: z.string().min(1),
	to_state: z.string().min(1),
	correlation_id: z.string().regex(CORRELATION_ID_PATTERN),
	actor: z.string().min(1),
	evidence_refs: z.array(z.string()).default([]),
	idempotency_key: z.string().regex(IDEMPOTENCY_KEY_PATTERN),
	wall_ts: z.iso.datetime(),
	seq: z.number().int().min(0),
	schema_version: z.string(),
});

export type LoopTransitionEvent = z.infer<typeof LoopTransitionSchema>;

/**
 * What `parseLoopTransition` returns. Emitted and inferred carry the same
 * event; an inferred event keeps `inferred: true` on it, so the marker survives
 * through the whole result however the result is stored. Emitted events carry
 * `inferred: false`, so the parsed event always exposes `inferred: boolean`.
 */
export type ParseLoopTransitionResult =
	| { type: "emitted"; event: LoopTransitionEvent & { inferred: false } }
	| { type: "inferred"; event: LoopTransitionEvent & { inferred: true } }
	| { type: "refused"; reason: LoopTransitionRefusal };

/** A refusal for one field, or for the event as a whole when `field` is absent. */
function refused(code: LoopTransitionRefusalCode, field: string | undefined, message: string): ParseLoopTransitionResult {
	return { type: "refused", reason: field === undefined ? { code, message } : { code, field, message } };
}

/**
 * Parse a raw transition event. `source` declares where it came from: `"emitted"`
 * for an FSM emission, `"inferred"` for a legacy projection diff. It may be
 * given as the second argument, as `{ source }`, or as `raw.source`; an explicit
 * argument wins over `raw.source`. Nothing declared means inferred: an event is
 * only ever called emitted when the caller explicitly says so, never by default.
 *
 * Never throws for a bad event: anything this parser will not accept comes back
 * as `{ type: "refused", reason }`, including an unknown schema major version.
 */
export function parseLoopTransition(raw: unknown, source?: LoopTransitionSource | { source?: LoopTransitionSource }): ParseLoopTransitionResult {
	if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
		return refused("invalid-event", undefined, "loop transition event must be an object");
	}
	const rec = raw as Record<string, unknown>;

	// Source declaration: an explicit argument wins over raw.source; absent everywhere is inferred.
	const declared: unknown = typeof source === "string" ? source : (source?.source ?? rec["source"]);
	if (declared !== undefined && declared !== "emitted" && declared !== "inferred") {
		return refused("invalid-event", "source", "source must be emitted or inferred");
	}
	const origin: LoopTransitionSource = declared === "emitted" ? "emitted" : "inferred";

	// Envelope: a present action must name this concept; anything else is another event.
	if (rec["action"] !== undefined && rec["action"] !== LOOP_TRANSITION_ACTION) {
		return refused("invalid-event", "action", `action must be "${LOOP_TRANSITION_ACTION}"`);
	}

	// Version gate, before any field is trusted: an unknown major is refused, never upgraded or defaulted.
	const version = rec["schema_version"];
	if (typeof version === "string" && version.split(".")[0] !== LOOP_TRANSITION_SCHEMA_VERSION) {
		return refused("unknown-schema-version", "schema_version", `schema_version names a major this parser does not know, expected ${LOOP_TRANSITION_SCHEMA_VERSION}`);
	}

	const parsed = LoopTransitionSchema.safeParse(raw);
	if (!parsed.success) {
		const field = parsed.error.issues[0]?.path.map(String).join(".") || undefined;
		return refused("invalid-event", field, field !== undefined ? `invalid loop transition event at ${field}` : "invalid loop transition event");
	}

	if (origin === "inferred") return { type: "inferred", event: { ...parsed.data, inferred: true } };
	return { type: "emitted", event: { ...parsed.data, inferred: false } };
}
