/**
 * Single-writer leases per aggregate (Substrate "Guaranteeing the telling" G15).
 *
 * An aggregate is a session: the chain its events are appended to. A surface that must be the only writer of that chain for a while (a migration, a long edit, a handoff) takes a lease on it;
 * while the lease is live, external emits to that session from any other surface are noted (shadow) or refused (enforce). The lease is not a new store: acquire, renew and release are notes
 * on a chain of their own (`aggregate-lease:<aggregate>`), so it is attributed, chained and kept with the rest of the ledger, and the current lease is the fold of that chain.
 *
 * What this is not: it does not replace the loop-node leases (F23 fences a node's writes by the index store's lease epoch). It guards a session's append rights, by surface: two agents sharing a
 * surface are one writer here. The holder is the authenticated surface, never a name the caller supplies.
 *
 * Pure: the switch, the input check, the fold of the notes into the current lease and the writer verdict test without a service.
 */
export const LEASE_ACQUIRE_ACTION = "aggregate.lease.acquire";
export const LEASE_RENEW_ACTION = "aggregate.lease.renew";
export const LEASE_RELEASE_ACTION = "aggregate.lease.release";
export const LEASE_VIOLATION_ACTION = "aggregate.lease.violation";
export const LEASE_SESSION_PREFIX = "aggregate-lease:";
export const LEASE_TTL_DEFAULT_S = 300;
export const LEASE_TTL_MIN_S = 10;
export const LEASE_TTL_MAX_S = 3600;
/** Lease notes one read folds, newest first. A chain this long is far past any real lease history. */
export const LEASE_READ_LIMIT = 100;

export type LeaseMode = "off" | "shadow" | "enforce";

/** `SUBSTRATE_AGGREGATE_LEASE`: off (default), shadow (a foreign write is noted and stored) or enforce (it is refused). Anything else is off. */
export function parseLeaseMode(raw: string | undefined): LeaseMode {
	const mode = raw?.trim().toLowerCase();
	return mode === "shadow" || mode === "enforce" ? mode : "off";
}

export const leaseSessionOf = (aggregate: string): string => `${LEASE_SESSION_PREFIX}${aggregate}`;

export interface LeaseRow {
	surface: string;
	ts: string;
	payload: Record<string, unknown>;
}

/** The current lease on an aggregate. `holder` is null when none was ever taken or the last one was released. */
export interface LeaseState {
	holder: string | null;
	/** Counts takeovers: 0 before any lease, +1 whenever a surface takes a lease it did not already hold live. A fence a holder can present. */
	epoch: number;
	expiresAtMs: number | null;
}

export const NO_LEASE: LeaseState = { holder: null, epoch: 0, expiresAtMs: null };

export function clampTtl(raw: unknown): { ok: true; ttlS: number } | { ok: false; problem: string } {
	if (raw === undefined) return { ok: true, ttlS: LEASE_TTL_DEFAULT_S };
	if (typeof raw !== "number" || !Number.isInteger(raw) || raw < LEASE_TTL_MIN_S || raw > LEASE_TTL_MAX_S) return { ok: false, problem: `ttl_s must be a whole number of seconds from ${LEASE_TTL_MIN_S} to ${LEASE_TTL_MAX_S}` };
	return { ok: true, ttlS: raw };
}

/** Whether the lease is live at `nowMs`: held and not yet expired. */
export function isLive(state: LeaseState, nowMs: number): boolean {
	return state.holder !== null && state.expiresAtMs !== null && state.expiresAtMs > nowMs;
}

/**
 * Folds the lease notes, oldest first (chain order), into the current lease. Each note is judged against the state it finds, so a note a racing writer got in anyway cannot take a lease from a live
 * holder: an acquire while another surface holds a live lease changes nothing; a renew counts only from the live holder; a release only from the holder.
 */
export function foldLease(rows: readonly LeaseRow[]): LeaseState {
	let state = NO_LEASE;
	for (const row of rows) {
		const at = Date.parse(row.ts);
		if (!Number.isFinite(at)) continue;
		const action = row.payload["action"];
		const ttl = typeof row.payload["ttl_s"] === "number" ? Math.min(LEASE_TTL_MAX_S, Math.max(LEASE_TTL_MIN_S, row.payload["ttl_s"])) : LEASE_TTL_DEFAULT_S;
		const live = isLive(state, at);
		if (action === LEASE_ACQUIRE_ACTION) {
			if (live && state.holder !== row.surface) continue;
			state = { holder: row.surface, epoch: live && state.holder === row.surface ? state.epoch : state.epoch + 1, expiresAtMs: at + ttl * 1000 };
		} else if (action === LEASE_RENEW_ACTION) {
			if (live && state.holder === row.surface) state = { ...state, expiresAtMs: at + ttl * 1000 };
		} else if (action === LEASE_RELEASE_ACTION) {
			if (state.holder === row.surface) state = { ...state, holder: null, expiresAtMs: null };
		}
	}
	return state;
}

export type WriterVerdict = { ok: true } | { ok: false; holder: string; epoch: number; expiresInS: number };

/** May `surface` append to an aggregate in this state at `nowMs`? Only a different surface than a live holder is refused. */
export function writerVerdict(state: LeaseState, surface: string, nowMs: number): WriterVerdict {
	if (!isLive(state, nowMs) || state.holder === surface || state.holder === null || state.expiresAtMs === null) return { ok: true };
	return { ok: false, holder: state.holder, epoch: state.epoch, expiresInS: Math.max(0, Math.ceil((state.expiresAtMs - nowMs) / 1000)) };
}

export function leaseRefusalText(verdict: Extract<WriterVerdict, { ok: false }>): string {
	return `aggregate-lease.held: ${verdict.holder} holds the writer lease on this session (epoch ${verdict.epoch}, ${verdict.expiresInS}s left); the event was not stored`;
}

/** The violation note's payload: who tried to write, who holds the lease, never any event content. */
export function violationPayload(mode: LeaseMode, verdict: Extract<WriterVerdict, { ok: false }>, input: { surface?: unknown; kind?: unknown; session_id?: unknown }): Record<string, unknown> {
	const named = (value: unknown): string | null => (typeof value === "string" && value.length > 0 && value.length <= 128 ? value : null);
	return { action: LEASE_VIOLATION_ACTION, mode, outcome: mode === "enforce" ? "refused" : "stored", holder: verdict.holder, epoch: verdict.epoch, writer_surface: named(input.surface), event_kind: named(input.kind), aggregate: named(input.session_id) };
}
