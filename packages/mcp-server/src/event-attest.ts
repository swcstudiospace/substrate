/**
 * Signed envelopes (Substrate "Guaranteeing the telling" G12): the coord_handoff signing discipline, generalised to published events.
 *
 * A consumer that is about to act on an event can ask the substrate to vouch for it: `events_attest` returns, for each event, a signed envelope naming the event, its
 * hash, its authenticated surface and its place in the chain, signed with the server's coord_handoff key (the same HMAC and the same verification, `coord_handoff_verify`).
 * Before signing, the substrate recomputes the event's hash from the stored row, so a row that no longer matches its hash is refused, not vouched for.
 *
 * What it proves: the substrate accepted this event from that surface and the hash covers its content and chain position. It does not prove the surface itself held a
 * key (surfaces have none; the authenticated surface is the one the substrate attributed), and the signature is a separate envelope fetched by id rather than a field of
 * the event, because the event hash cannot cover a signature made over the hash.
 *
 * Pure: the switch, the envelope body and the integrity check test without a service.
 */
import { envFlag } from "./env-flag.ts";
import { eventHash } from "./event.ts";
import type { SubstrateEvent } from "./types.ts";

export const ATTEST_MAX_IDS = 50;
export const ATTESTATION_TYPE = "event-attestation";

/** `SUBSTRATE_EVENT_SIGN`: off unless 1, true, yes or on. */
export function eventSignFromEnv(raw: string | undefined): boolean {
	return envFlag(raw);
}

export interface Attestation {
	v: 1;
	type: typeof ATTESTATION_TYPE;
	event_id: string;
	hash: string;
	surface: string;
	session_id: string | null;
	kind: string;
	ts: string;
	prev: string | null;
	/** Always null in the body; `signHandoff` fills it. */
	signature: null;
}

/** Whether the row's stored hash is what its content hashes to: the event is intact. */
export function eventIntact(event: SubstrateEvent): boolean {
	const { hash, ...rest } = event;
	return eventHash(rest) === hash;
}

export function attestationBody(event: SubstrateEvent): Attestation {
	return { v: 1, type: ATTESTATION_TYPE, event_id: event.id, hash: event.hash, surface: event.surface, session_id: event.session_id, kind: event.kind, ts: event.ts, prev: event.prev, signature: null };
}

export type IdsParse = { ok: true; ids: string[] } | { ok: false; problem: string };

export function parseIds(raw: unknown): IdsParse {
	if (!Array.isArray(raw) || raw.length < 1 || raw.length > ATTEST_MAX_IDS) return { ok: false, problem: `event_ids must hold 1 to ${ATTEST_MAX_IDS} event ids` };
	if (!raw.every((id) => typeof id === "string" && /^evt_[0-9a-f]{32}$/.test(id))) return { ok: false, problem: "every event id is evt_ and 32 hex characters" };
	return { ok: true, ids: [...new Set(raw as string[])] };
}
