/**
 * Who an MCP call is attributed to, why a claimed identity is refused, and the reply shapes the tools answer with.
 */
import { SURFACES, isSwarmSurface, type Surface, type SwarmSurface } from "./types.ts";

/**
 * Who a `memory_write` through this server is attributed to.
 *
 * The token, or nobody. Everywhere else in this file a caller-supplied `surface` is
 * attribution, and naming another surface is at worst a mislabelled event. On this one
 * tool it is *authorisation*: the name decides which grants apply, so a caller holding
 * the muse token that could pass `surface: "hermes"` would collect hermes's grants,
 * including its own `agent:hermes` scope.
 *
 * The argument therefore loses to the token — and, when there is no token, it loses to
 * `unknown` rather than winning by default. An unauthenticated caller is precisely the
 * one with nothing to lose by naming a surface, and a server with no tokens configured
 * is precisely where it can. `unknown` matches no wildcard grant, so it writes nothing
 * until an operator grants it by name.
 *
 * `argSurface` is a parameter so that ignoring it is testable. The reply's `writer`
 * reports what the write was actually attributed to, so a caller never has to guess
 * whether its argument was taken.
 */
export function memoryToolWriter(callerSurface: Surface | null, _argSurface: Surface | undefined): string {
	return callerSurface ?? "unknown";
}

export function text(value: string) {
	return { content: [{ type: "text" as const, text: value }] };
}

export function json(value: unknown) {
	return text(JSON.stringify(value, null, 2));
}

/** Who an `events_emit` / `graph_claim` is attributed to — or why it is refused. */
export type Attribution = { surface: Surface } | { refused: string };

/**
 * The surface an event or a claim is attributed to, where the token may name the caller.
 *
 * **A swarm token is its surface, and so is a `substrate` token.** The ADR's mesh rests on one accountable writer per
 * artifact, so a caller authenticated as a `swarm-*` surface cannot act as another one:
 * a supplied `surface` that differs is *refused*, never silently re-attributed — a
 * quiet rewrite would hide the bug or the compromise that sent it. Absent or equal, the
 * token's own surface is used. Host jobs hold the single `substrate` token for the same
 * reason: a job emitting as another surface would corrupt attribution the same way.
 * (Phase 17, operator 2026-10-08; see `docs/event-vocabulary.md`.)
 *
 * **Deliberately only swarm and `substrate` surfaces.** Every other authenticated caller, and an
 * anonymous local run, keeps the long-standing behaviour: a supplied `surface` is
 * attribution and wins over the token's, then the token's, then `claude-code`. The
 * collectors and hooks rely on that — one `cursor` or `hermes` token legitimately emits
 * for the other surfaces it observes — and narrowing it is not this boundary's business.
 * `memory_write` and `coord_handoff` are stricter still and are untouched.
 *
 * `supplied` is any string, not a `Surface`, because REST bodies are unchecked.
 */
export function attributedSurface(callerSurface: Surface | null, supplied: string | null | undefined): Attribution {
	if (isSwarmSurface(callerSurface) || callerSurface === "substrate") {
		if (supplied === undefined || supplied === null || supplied === callerSurface) return { surface: callerSurface };
		return { refused: `this token is ${callerSurface} and cannot act as ${supplied}` };
	}
	return { surface: (supplied as Surface | null | undefined) ?? callerSurface ?? "claude-code" };
}

/**
 * Why a surface a caller names is refused, or null when it may stand.
 *
 * A tokened caller acts as its own surface. A brief, a card or a handoff that names another surface is refused
 * rather than served under that name, so no reply says it was composed for an agent the token is not. An untokened
 * caller's claim is left as it has always been. `claimed` is whatever a REST body or query held, so a value that is
 * not a surface is named as unrecognised, and an absent one is no claim at all.
 */
export function surfaceClaimRefusal(callerSurface: Surface | null, claimed: unknown): string | null {
	if (callerSurface === null || claimed === undefined || claimed === null || claimed === callerSurface) return null;
	const named = typeof claimed === "string" && (SURFACES as readonly string[]).includes(claimed) ? claimed : "an unrecognised surface";
	return `this token is ${callerSurface} and cannot act as ${named}`;
}

/**
 * The surface a `graph_claim` is taken as — `attributedSurface`, narrowed once more.
 *
 * A swarm surface's lease is that agent's alone, so an authenticated caller may claim
 * as `swarm-*` only with that swarm surface's own token. A `hermes` or `cursor` token
 * naming `surface: swarm-a05-be` is refused here, before the index is asked: its
 * session id is public, and a claim naming the holder renews the hold. The index
 * refuses the renewal too (`not-holder`), but taking a swarm lease the token can
 * never use afterwards is never right either. An anonymous local run is not checked:
 * it has no token to compare.
 */
export function claimAttribution(callerSurface: Surface | null, supplied: string | null | undefined): Attribution {
	const attribution = attributedSurface(callerSurface, supplied);
	if ("refused" in attribution) return attribution;
	if (callerSurface !== null && isSwarmSurface(attribution.surface) && attribution.surface !== callerSurface) {
		return { refused: `this token is ${callerSurface} and cannot claim as ${attribution.surface}` };
	}
	return attribution;
}

/** A swarm session's replica: it can never carry the `@` or `:` that delimit the session. */
export const SWARM_REPLICA_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;

/**
 * Why a swarm claim's `session_id` is refused, or null when it is well formed.
 *
 * Half of a lease holder's identity is the session, so for a swarm surface it has to
 * say which agent, which replica and which graph — `<AGENT>@<replica>:<graph_id>` —
 * or two replicas of one agent could not be told apart and a lease could not be traced
 * back to the run that took it. The agent is read off the surface (`swarm-a05-be` is
 * `A05`), so the roster stays one list. The graph is compared by equality with the
 * claim's own `graph_id`, never by pattern: a session naming a different graph is a
 * runner bug or a replay, and either way the lease must not be taken under it.
 *
 * A bad session is refused, never rewritten, for the same reason a swarm token naming
 * another surface is: a quiet fix would hide whatever sent it.
 */
export function swarmSessionRefusal(surface: SwarmSurface, sessionId: string, graphId: string): string | null {
	const agent = surface.split("-")[1]?.toUpperCase();
	const expected = `${agent}@<replica>:${graphId}`;
	const at = sessionId.indexOf("@");
	const colon = at < 0 ? -1 : sessionId.indexOf(":", at + 1);
	if (colon < 0) return `a ${surface} session_id must be ${expected}, not ${JSON.stringify(sessionId)}`;
	const named = sessionId.slice(0, at);
	const replica = sessionId.slice(at + 1, colon);
	const graph = sessionId.slice(colon + 1);
	if (named !== agent) return `a ${surface} session_id must name agent ${agent}, not ${JSON.stringify(named)}`;
	if (!SWARM_REPLICA_PATTERN.test(replica)) {
		return `a ${surface} session_id's replica must be 1..64 characters of [A-Za-z0-9._-], not ${JSON.stringify(replica)}`;
	}
	if (graph !== graphId) return `a ${surface} session_id must end in this claim's graph_id ${graphId}, not ${JSON.stringify(graph)}`;
	return null;
}

export function refusal(message: string) {
	return { ...json({ error: message }), isError: true };
}
