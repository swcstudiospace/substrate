/**
 * Per-surface memory quotas and the vector payload safety check (v1.18 phase 123, NF29).
 *
 * Quota: `SUBSTRATE_MEMORY_QUOTA=<n>` caps the live (not superseded) entries one writer may hold. A write that would exceed it is
 * refused `quota.exceeded`; a supersession replaces an entry and does not grow the count, so editing is never blocked. Unset, `0`
 * or a bad value is no quota. The cap is soft: the count is read, not locked, so writes in flight together can pass it by the number in flight.
 *
 * Payload safety: what goes into a vector payload is the id, bank, hash, kind and time of an entry, never its text. This check
 * is the proof: only allowlisted fields, and no value the redactor would change (a secret-shaped string in an id or a hash is
 * a refused point, never a stored one).
 */
import { redact } from "./redact.ts";

export function parseMemoryQuota(raw: string | undefined): number | null {
	const n = Number((raw ?? "").trim());
	return Number.isSafeInteger(n) && n >= 1 ? n : null;
}

export interface QuotaDeps {
	max: number;
	/** Live entries the writer holds now. */
	countFor(writer: string): Promise<number>;
}

export type QuotaVerdict = { ok: true; used: number } | { ok: false; used: number; max: number };

/**
 * Throws only if `countFor` throws; the gate treats that as a write-path failure of its own. A superseding write
 * (an edit that replaces a standing entry, so the live count does not grow) is never refused, even at the cap.
 */
export async function checkQuota(deps: QuotaDeps, writer: string, opts?: { superseding?: boolean }): Promise<QuotaVerdict> {
	const used = await deps.countFor(writer);
	return opts?.superseding || used < deps.max ? { ok: true, used } : { ok: false, used, max: deps.max };
}

export const QUOTA_REFUSAL_REMEDY = "This surface already holds its allowed number of live memories, so nothing was stored. Supersede or forget an older entry first.";

export const PAYLOAD_FIELDS = ["bank", "content_hash", "kind", "created_at", "entry_id"] as const;

/** True when every field is allowlisted and no string value changes under the redactor. */
export function payloadIsSafe(payload: Readonly<Record<string, string | number | boolean | null>>): boolean {
	for (const [key, value] of Object.entries(payload)) {
		if (!(PAYLOAD_FIELDS as readonly string[]).includes(key)) return false;
		if (typeof value === "string" && redact(value) !== value) return false;
	}
	return true;
}
