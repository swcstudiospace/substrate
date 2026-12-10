/**
 * E27: the realm daemon's lease hints, read-only. The realm writes `<realmStateDir>/leases.json`;
 * the substrate only parses it. Pure: any shape failure answers null, never throws.
 */

/** One lease hint as the realm daemon wrote it, with the expiry normalised to epoch ms. */
export interface RealmLeaseHint {
	holder: string;
	expiresAtMs: number;
}

/** At most this many entries are read; the rest of a larger file is ignored. */
export const REALM_LEASE_HINT_CAP = 1000;

/**
 * Parses `{leases: [{holder, expires_at}]}` where `expires_at` is an ISO string or epoch ms.
 * Duplicate holders count once (last wins). `expired` counts hints at or before `nowMs`;
 * `held` is the number of distinct holders parsed. Any shape failure is null.
 */
export function parseRealmLeaseHints(raw: unknown, nowMs: number): { held: number; expired: number } | null {
	if (typeof raw !== "object" || raw === null || !("leases" in raw)) return null;
	const leases = raw.leases;
	if (!Array.isArray(leases)) return null;
	const byHolder = new Map<string, RealmLeaseHint>();
	for (const entry of leases.slice(0, REALM_LEASE_HINT_CAP)) {
		if (typeof entry !== "object" || entry === null || !("holder" in entry) || !("expires_at" in entry)) return null;
		const { holder, expires_at } = entry;
		if (typeof holder !== "string") return null;
		const expiresAtMs = typeof expires_at === "number" ? expires_at : typeof expires_at === "string" ? Date.parse(expires_at) : Number.NaN;
		if (!Number.isFinite(expiresAtMs)) return null;
		byHolder.set(holder, { holder, expiresAtMs });
	}
	let expired = 0;
	for (const hint of byHolder.values()) {
		if (hint.expiresAtMs <= nowMs) expired += 1;
	}
	return { held: byHolder.size, expired };
}