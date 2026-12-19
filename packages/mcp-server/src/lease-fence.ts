/**
 * Fencing for writes that are not lease calls (Substrate 40 F23, SPE-51541).
 *
 * Leases, the monotonic epoch, `lease_id` fencing on claim, heartbeat, release and complete, and stale reaping already ship (`lease.ts`, `lease-sweeper.ts`).
 * What was missing is the fence on everything else a driver writes: a driver that stalled, was reaped and displaced can still append ledger events for its node,
 * and nothing marks the write as made under a superseded lease. This adds one pure decision, `decideFence`, over the same lease snapshot the lease algebra reads:
 * the writer presents the epoch it was granted (its claim reply's `lease.epoch`) and, optionally, its lease id; the verdict says whether that lease is still the
 * node's. `graph_fence` asks it as a read (without extending the lease, which a heartbeat would); `events_emit` carries it as an optional `fence` argument.
 *
 * The epoch is the required assertion and `lease_id` is optional, so an emit need not carry the secret. A same-session reclaim after a lapse bumps the epoch, so the old
 * epoch is refused even though the session matches. The verdict never contains a lease id. The ledger and Postgres are separate planes, so check-then-append is not atomic:
 * the window is one index read, and the stamp the server puts on the event (`payload.lease_fence`) is what lets a reader discount a stale write afterwards.
 *
 * Pure: the mode parse and the decision test without a service.
 */
import { holderOf, leaseExpiry, leaseState, type LeaseHolder, type LeaseSnapshot } from "./lease.ts";
import type { Surface } from "./types.ts";

export const FENCE_MODES = ["off", "shadow", "enforce"] as const;
export type FenceMode = (typeof FENCE_MODES)[number];

/** `SUBSTRATE_LEASE_FENCE`: off unless `shadow` or `enforce` (case- and space-insensitive). */
export function parseFenceMode(raw: string | undefined): FenceMode {
	const value = raw?.trim().toLowerCase() ?? "";
	return value === "shadow" || value === "enforce" ? value : "off";
}

export type FenceRefusal = "session-required" | "unheld" | "not-holder" | "expired" | "epoch-stale" | "lost";

export type FenceVerdict =
	| { ok: true; epoch: number; holder: LeaseHolder; expires_in_seconds: number }
	| { ok: false; reason: FenceRefusal; epoch: number; holder: LeaseHolder | null };

export interface FencePresented {
	epoch: number;
	lease_id?: string | undefined;
}

/**
 * Whether the writer's lease on the node is still the current one. Order matters, as in `decideHeartbeat`: a refusal about identity is decided before anything that
 * would tell a stranger whether its epoch or lease id was right.
 *   session-required: no session to compare (the holder is a surface and a session);
 *   unheld: nothing holds the node (released or reaped);
 *   not-holder: another surface holds it (a null caller, an anonymous local run, is never a stranger);
 *   expired: the lease lapsed and was not renewed, so it is gone even if nobody has taken the node;
 *   epoch-stale: the node has been claimed again since the writer's grant;
 *   lost: the epoch matches but the holder is not this writer, or a supplied lease id is not the node's.
 */
export function decideFence(current: LeaseSnapshot, presented: FencePresented, writer: { surface: Surface | null; session_id: string | null }, now: number): FenceVerdict {
	if (writer.session_id === null || writer.session_id === "") return { ok: false, reason: "session-required", epoch: current.epoch, holder: null };
	if (!current.lease_id || !current.surface) return { ok: false, reason: "unheld", epoch: current.epoch, holder: null };
	const holder = holderOf(current);
	if (writer.surface !== null && current.surface !== writer.surface) return { ok: false, reason: "not-holder", epoch: current.epoch, holder };
	if (leaseState(current, now) !== "held") return { ok: false, reason: "expired", epoch: current.epoch, holder };
	if (presented.epoch !== current.epoch) return { ok: false, reason: "epoch-stale", epoch: current.epoch, holder };
	if (current.session_id !== writer.session_id || (presented.lease_id !== undefined && presented.lease_id !== current.lease_id)) return { ok: false, reason: "lost", epoch: current.epoch, holder };
	const expiry = leaseExpiry(current) ?? now;
	return { ok: true, epoch: current.epoch, holder: holder as LeaseHolder, expires_in_seconds: Math.max(0, Math.round((expiry - now) / 1000)) };
}

/** The stamp the server puts on a fenced event: the epoch the writer presented and the verdict, never a lease id. */
export function fenceStamp(presented: FencePresented, verdict: FenceVerdict): { epoch: number; verdict: "current" | FenceRefusal } {
	return { epoch: presented.epoch, verdict: verdict.ok ? "current" : verdict.reason };
}

/** A presented fence from untrusted input: a non-negative integer epoch and an optional string lease id. */
export function parsePresented(input: { epoch?: unknown; lease_id?: unknown } | undefined): FencePresented | null {
	if (input === undefined || typeof input.epoch !== "number" || !Number.isSafeInteger(input.epoch) || input.epoch < 0) return null;
	if (input.lease_id !== undefined && (typeof input.lease_id !== "string" || input.lease_id === "")) return null;
	return { epoch: input.epoch, ...(input.lease_id === undefined ? {} : { lease_id: input.lease_id }) };
}
