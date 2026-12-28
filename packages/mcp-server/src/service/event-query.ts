import { TYPED_FIELDS_MARKER, typedFieldsOf, eventHash, InvalidEventError, normalizeIdentifier } from "../event.ts";
import { PAYLOAD_KEY_PATTERN, isPayloadValue, queryLimit } from "../greptime.ts";
import type { Actor, EventKind, Surface, SubstrateEvent } from "../types.ts";

/**
 * Greptime gives back loosely typed rows; rebuild the exact shape that was hashed.
 * Exported for `ledger-archive.ts`, which writes this shape to the archive so
 * `verifyArchive` recomputes the same hash from the file that `verifyGraph` does
 * from the ledger.
 */
export function rowToEvent(row: Record<string, unknown>): SubstrateEvent {
	const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
	let payload: Record<string, unknown> = {};
	try {
		// Kept cast: a caller's scalar or array payload is stored as given and is part of the hashed bytes, so narrowing it here would break verification.
		payload = row.payload ? (JSON.parse(String(row.payload)) as Record<string, unknown>) : {};
	} catch {
		payload = {};
	}
	const event: SubstrateEvent = {
		id: String(row.id),
		// The chain hashed an ISO string; Greptime returns epoch millis.
		ts: new Date(Number(row.ts)).toISOString(),
		surface: String(row.surface) as Surface,
		session_id: text(row.session_id),
		graph_id: text(row.graph_id),
		node_id: text(row.node_id),
		linear_identifier: text(row.linear_identifier),
		step: row.step === null || row.step === undefined ? null : Number(row.step),
		repo: text(row.repo),
		branch: text(row.branch),
		actor: String(row.actor) as Actor,
		kind: String(row.kind) as EventKind,
		summary: String(row.summary),
		payload,
		hash: String(row.hash),
		prev: text(row.prev),
	};
	// phase-E1: derive typed fields only for rows stamped at ingest, so pre-promotion rows keep their exact hashed shape.
	// A pre-existing row may carry a caller-forged marker whose hash was computed without typed fields; only derive when the derived shape is the hashed shape.
	const columnTraceId = typeof row.trace_id === "string" && row.trace_id !== "" ? row.trace_id : undefined;
	if (payload[TYPED_FIELDS_MARKER] !== true) {
		if (columnTraceId === undefined) return event;
		const traced: SubstrateEvent = { ...event, trace_id: columnTraceId };
		const { hash: _traceHash, ...traceRest } = traced;
		return eventHash(traceRest) === event.hash ? traced : event;
	}
	const derived: SubstrateEvent = { ...event, ...typedFieldsOf(payload, columnTraceId === undefined ? {} : { trace_id: columnTraceId }, event.graph_id, event.node_id) };
	const { hash: _derivedHash, ...derivedRest } = derived;
	if (eventHash(derivedRest) === event.hash) return derived;
	// A pre-existing marker-bearing row hashed without typed fields still verifies in its plain shape and reads plain.
	const { hash: _plainHash, ...plainRest } = event;
	if (eventHash(plainRest) === event.hash) return event;
	// Neither shape reproduces the stored hash (e.g. a reprojected graph/node fallback diverged): return the plain row, as before, so
	// materialising history never throws and verifyChain reports the mismatch from the recomputed hash.
	return event;
}

/** A queried row, with `payload` dropped unless it was selected. */
export function rowToLedgerEvent(row: Record<string, unknown>, includePayload: boolean): LedgerEvent {
	const { payload, ...rest } = rowToEvent(row);
	return includePayload ? { ...rest, payload } : rest;
}

/**
 * Filters arrive from two places, and only one of them is typed.
 *
 * The MCP tool's arguments are checked by zod before they reach here; a JSON body
 * posted to `/events/query` is not, and the route does not re-state the schema — it
 * would be a second copy to drift. So every filter is checked here, at the one door
 * both surfaces come through. Anything that is not the declared type is refused,
 * which is the difference between a 400 that names the field and a 500 from
 * redaction being handed a number.
 */
export function wrongType(what: string, expected: string): InvalidEventError {
	return new InvalidEventError(`${what} must be ${expected}`);
}

/**
 * A supplied identifier filter, normalised, or a refusal.
 *
 * Absent means the caller did not set the filter. Present-but-empty is not the same
 * thing: `normalizeIdentifier("")` is null, and dropping the clause would *widen* the
 * read to everything the other filters allow — the opposite of what a caller
 * narrowing by session asked for. So an empty string is refused rather than ignored.
 */
export function filterText(what: string, value: unknown): string | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string") throw wrongType(what, "a string");
	const normalized = normalizeIdentifier(value);
	if (normalized === null) throw new InvalidEventError(`${what} is empty: omit it to leave the filter off`);
	return normalized;
}

/**
 * One of a closed set, or a refusal naming what was asked for.
 *
 * A filter on an unknown surface or kind would quietly match nothing, and a caller
 * reading an empty ledger window cannot tell that from a typo in their own query.
 */
export function oneOf<T extends string>(what: string, allowed: readonly T[], value: unknown): T | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string") throw wrongType(what, "a string");
	if (!(allowed as readonly string[]).includes(value)) {
		throw new InvalidEventError(`unknown ${what}: ${value}`);
	}
	return value as T;
}

/**
 * An ISO bound on `ts`, or a refusal. Quoted into SQL, so it is parsed before it is
 * trusted — and a number is refused rather than read as epoch millis, because
 * `new Date(123)` is a silently valid 1970 window that returns nothing.
 */
// phase-G9:begin
/** G9: a list filter: 1 to 12 distinct members of a closed set, or a refusal. */
export function manyOf<T extends string>(what: string, allowed: readonly T[], value: unknown): T[] | undefined {
	if (value === undefined || value === null) return undefined;
	if (!Array.isArray(value) || value.length < 1 || value.length > 12) throw new InvalidEventError(`${what} must be 1 to 12 values`);
	return [...new Set(value.map((entry) => oneOf<T>(what, allowed, entry) as T))];
}

export function manyRepos(what: string, value: unknown): string[] | undefined {
	if (value === undefined || value === null) return undefined;
	if (!Array.isArray(value) || value.length < 1 || value.length > 12) throw new InvalidEventError(`${what} must be 1 to 12 values`);
	return [...new Set(value.map((entry) => filterText(what, entry) as string))];
}

/** G9: `<iso ts>|<event id>`, as `next_cursor` writes it. */
export function cursorOf(value: unknown): { ts: string; id: string } | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string") throw wrongType("after", "a string");
	const at = value.lastIndexOf("|");
	const ts = at > 0 ? parseIsoBound("after", value.slice(0, at)) : undefined;
	const id = value.slice(at + 1);
	if (ts === undefined || !/^[A-Za-z0-9_-]{1,200}$/.test(id)) throw new InvalidEventError("after must be a cursor from a previous reply (<ts>|<event id>)");
	return { ts, id };
}
// phase-G9:end

export function parseIsoBound(what: string, value: unknown): string | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "string") throw wrongType(what, "an ISO date string");
	const date = new Date(value);
	if (Number.isNaN(date.getTime())) throw new InvalidEventError(`invalid ${what}: ${value}`);
	return date.toISOString();
}

/** A row count, clamped, or a refusal — `"10"` is a caller's bug, not a silent default. */
export function parseRowLimit(value: unknown): number {
	if (value === undefined || value === null) return queryLimit(undefined);
	if (typeof value !== "number" || !Number.isFinite(value)) throw wrongType("limit", "a number");
	return queryLimit(value);
}

export function parseBooleanFlag(what: string, value: unknown): boolean {
	if (value === undefined || value === null) return false;
	if (typeof value !== "boolean") throw wrongType(what, "a boolean");
	return value;
}

/**
 * The payload JSON pair a read narrows by: `payload_key` and `payload_value` together, or neither. One without the
 * other is refused, not read as no filter, because dropping half a pair would widen the read.
 */
export function payloadPairOf(key: unknown, value: unknown): { key: string; value: string } | undefined {
	if (key === undefined || key === null) {
		if (value === undefined || value === null) return undefined;
		throw new InvalidEventError("payload_value needs payload_key: give both, or neither");
	}
	if (typeof key !== "string") throw wrongType("payload_key", "a string");
	if (value === undefined || value === null) throw new InvalidEventError("payload_key needs payload_value: give both, or neither");
	if (typeof value !== "string") throw wrongType("payload_value", "a string");
	if (!PAYLOAD_KEY_PATTERN.test(key)) throw new InvalidEventError("payload_key must be 1 to 64 lowercase letters or underscores");
	if (!isPayloadValue(key, value)) throw new InvalidEventError("payload_value must be a 40-character lowercase hex string, or an action name when payload_key is action");
	return { key, value };
}

/**
 * A queried event.
 *
 * Every stored column except `payload`, which is present only when the caller asked
 * for it — see `GreptimeClient.queryEvents`.
 */
export type LedgerEvent = Omit<SubstrateEvent, "payload"> & { payload?: Record<string, unknown> };

/** A ledger read as a caller submits it: flat, snake_case, every field optional. */
export interface EventQueryInput {
	session_id?: string | undefined;
	graph_id?: string | undefined;
	node_id?: string | undefined;
	linear_identifier?: string | undefined;
	repo?: string | undefined;
	branch?: string | undefined;
	surface?: string | undefined;
	kind?: string | undefined;
	actor?: string | undefined;
	/** Inclusive bounds on `ts`, in any form `new Date()` accepts. */
	since?: string | undefined;
	until?: string | undefined;
	limit?: number | undefined;
	order?: "asc" | "desc" | undefined;
	include_payload?: boolean | undefined;
	/** With `payload_value`: only events whose payload text contains the JSON pair `"payload_key":"payload_value"`. Both or neither. */
	payload_key?: string | undefined;
	payload_value?: string | undefined;
	// phase-G9:begin
	/** G9: any of these kinds, surfaces or repositories (1 to 12 each); not combined with the single-value filter of the same name. */
	kind_in?: string[] | undefined;
	surface_in?: string[] | undefined;
	repo_in?: string[] | undefined;
	/** G9: a keyset cursor, a previous reply's `next_cursor`: only events strictly after it in the read's order. Use with `order: "asc"` to tail. */
	after?: string | undefined;
	// phase-G9:end
}

export interface EventQueryResult {
	events: LedgerEvent[];
	count: number;
	/**
	 * The reply hit `limit`, so there may be more. Narrow the filters or raise `limit`.
	 *
	 * Not a page marker: `until` is a bound, not a cursor. Two events can share a
	 * millisecond, so re-querying from a boundary timestamp either repeats the rows at
	 * it or skips the ones that did not fit. Exhaustive paging needs a `(ts, id)`
	 * cursor, which this window deliberately does not have — it is a browse, and a
	 * complete read of a session or graph is `readEvents`, which takes no limit.
	 */
	truncated: boolean;
	// phase-G9:begin
	/** G9: the `(ts, id)` position of the last event the store returned, to pass as `after` for the next page or a later tail. Absent when the read returned nothing. */
	next_cursor?: string;
	// phase-G9:end
	/** Set when the ledger could not be read. Redacted, as on the write path. */
	error?: string;
}
