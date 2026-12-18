/**
 * Memory quality scoring (F20, SPE-51521): the per-memory quality block
 * `memory_recall` computes at recall time.
 *
 * Owner ruling (2026-12-18, Q-F20-1/Q-F20-2): freshness and verification are
 * computed from events/provenance ONLY. The memory-receipt store
 * (`SUBSTRATE_MEMORY_RECEIPTS` + index) is NOT enabled, is not read here,
 * and nothing in this module builds toward it. A memory is stale when it
 * was superseded by a newer memory OR when it is past its per-kind
 * lifetime; verification state is set by the surface that verified it.
 *
 * Evidence used, all of it already recorded by the write path:
 *
 * - Supersession: the governed index entry's `superseded_by` provenance
 *   link (`MemoryEntry.superseded_by`). The write gate sets it only when a
 *   newer entry with the same conflict identity — `conflictKey(scope,
 *   kind, subject)`, i.e. the same scope and the same subject lineage —
 *   replaces the entry (strategies `lww` / `versioned` in
 *   `memory-write.ts`). A `forgotten:` marker in that field is a tombstone,
 *   not a successor, and never counts as supersession. Within one recall
 *   reply, hits whose retain metadata carries the same scope + kind +
 *   subject lineage are also compared: a hit older than the newest hit of
 *   its lineage is superseded by that hit.
 * - Age: the entry's recorded creation (`MemoryEntry.created`, carried on
 *   the plane hit as retain metadata `created`), measured against the
 *   per-kind lifetime table below.
 * - Verification: the entry's provenance trust record. The closed trust
 *   vocabulary (`TRUST_LEVELS`) distinguishes a bare claim
 *   (`agent-claimed`) from a claim a surface actually verified
 *   (`verified-by-test`, `human-confirmed`): the gate records the trust a
 *   verified write carried, with the entry's `writer` as the surface that
 *   presented it and `created` as when it was recorded. A plane hit whose
 *   retain metadata carries `ledger_status: "verified"` (the status the
 *   retain carried, surfaced by `memory-recall.ts` since Phase 105 F6) is
 *   likewise verified, by the retaining surface named in its metadata.
 *   `memory_verify` itself is a read-only verdict and records no act, so
 *   it is not a source here.
 *
 * Pure: no I/O, no clock of its own (the caller hands in `nowMs`), no
 * store. The service supplies the provenance lookup; this module only
 * judges what it is handed, and judges unknown as unverified / not stale
 * on that leg — never guessed.
 */
import { isForgottenMarker } from "./memory-record.ts";
import { MEMORY_KINDS, type MemoryKind } from "./types.ts";

/**
 * The per-kind lifetimes, in days from the memory's recorded creation.
 * Follows the repo's table-in-code config pattern (`TRUST_SHELF_LIFE_DAYS`
 * in `memory-policy.ts` is the same shape, keyed by trust). Defaults:
 * handoffs are working state for the next session and go stale fastest;
 * warnings and todos are operational and short-lived; facts outlive them;
 * decisions are the longest-lived record a programme keeps.
 */
export const MEMORY_KIND_LIFETIME_DAYS: Record<MemoryKind, number> = {
	decision: 180,
	fact: 90,
	warning: 30,
	handoff: 14,
	todo: 30,
};

const DAY_MS = 86_400_000;

/** The lifetime table in milliseconds, keyed by kind. Kinds outside the closed vocabulary carry no lifetime. */
export function memoryKindLifetimeMs(kind: string | null | undefined, lifetimes: Readonly<Partial<Record<MemoryKind, number>>> = MEMORY_KIND_LIFETIME_DAYS): number | null {
	if (typeof kind !== "string" || !(MEMORY_KINDS as readonly string[]).includes(kind)) return null;
	const days = lifetimes[kind as MemoryKind] ?? MEMORY_KIND_LIFETIME_DAYS[kind as MemoryKind];
	return typeof days === "number" && Number.isFinite(days) && days > 0 ? days * DAY_MS : null;
}

/** The quality block one recalled memory carries, computed at recall time. Exactly the F20 shape. */
export interface MemoryQuality {
	freshness: "fresh" | "stale";
	stale_reason: "superseded" | "lifetime" | null;
	/** The newer memory's id when superseded; the index entry id when the provenance lookup named one, else the recall hit id. */
	superseded_by: string | null;
	verification: "verified" | "unverified";
	/** The surface that verified the memory, from its provenance record; null when unverified. */
	verified_by: string | null;
	/** When the verification was recorded (the entry's recorded creation), ISO; null when unverified. */
	verified_at: string | null;
}

/**
 * The provenance evidence for one memory, as the recall path can know it:
 * the governed index entry's fields (via the hit's `entry_id`) merged over
 * the plane hit's own retain metadata. Every field is optional because a
 * hit may carry no index entry; absent evidence is judged, never invented.
 */
export interface QualityEvidence {
	/** The memory's own id (index entry id when known, else the recall hit id). */
	id: string;
	kind?: string | undefined;
	scope?: string | undefined;
	/** The subject lineage the retain carried, when it carried one. */
	subject?: string | undefined;
	/** Recorded creation, ISO, from provenance / retain metadata. */
	created?: string | undefined;
	/** The index entry's `superseded_by` provenance link, verbatim. */
	supersededBy?: string | null | undefined;
	/** The index entry's recorded trust (`TRUST_LEVELS`). */
	trust?: string | undefined;
	/** The surface the provenance record names as writer. */
	writer?: string | undefined;
	/** The retain metadata's `ledger_status`, when the hit carried one. */
	ledgerStatus?: string | undefined;
	/** The retaining surface named in the hit's metadata. */
	surface?: string | undefined;
}

const VERIFIED_TRUSTS: readonly string[] = ["verified-by-test", "human-confirmed"];

/** The verification half of the block, from the provenance evidence alone. */
function verificationOf(evidence: QualityEvidence): Pick<MemoryQuality, "verification" | "verified_by" | "verified_at"> {
	const at = typeof evidence.created === "string" && evidence.created.length > 0 ? evidence.created : null;
	if (typeof evidence.trust === "string" && VERIFIED_TRUSTS.includes(evidence.trust)) {
		return { verification: "verified", verified_by: evidence.writer ?? null, verified_at: at };
	}
	if (evidence.ledgerStatus === "verified") {
		return { verification: "verified", verified_by: evidence.surface ?? evidence.writer ?? null, verified_at: at };
	}
	return { verification: "unverified", verified_by: null, verified_at: null };
}

/**
 * The quality block for one memory. `supersededByOverride` is the successor
 * a same-reply lineage comparison found (see `attachQuality`); the
 * provenance link on the entry itself always wins over it. Supersession
 * outranks lifetime when both hold: the caller is told what replaced the
 * memory, not merely that it aged out.
 */
export function qualityOf(
	evidence: QualityEvidence,
	nowMs: number,
	lifetimes: Readonly<Partial<Record<MemoryKind, number>>> = MEMORY_KIND_LIFETIME_DAYS,
	supersededByOverride?: string | null,
): MemoryQuality {
	const linked = typeof evidence.supersededBy === "string" && evidence.supersededBy.length > 0 && !isForgottenMarker(evidence.supersededBy) ? evidence.supersededBy : null;
	const supersededBy = linked ?? supersededByOverride ?? null;
	const verification = verificationOf(evidence);
	if (supersededBy !== null) {
		return { freshness: "stale", stale_reason: "superseded", superseded_by: supersededBy, ...verification };
	}
	const lifetimeMs = memoryKindLifetimeMs(evidence.kind, lifetimes);
	const createdMs = typeof evidence.created === "string" ? Date.parse(evidence.created) : Number.NaN;
	if (lifetimeMs !== null && Number.isFinite(createdMs) && nowMs - createdMs > lifetimeMs) {
		return { freshness: "stale", stale_reason: "lifetime", superseded_by: null, ...verification };
	}
	return { freshness: "fresh", stale_reason: null, superseded_by: null, ...verification };
}

/** The structural shape `attachQuality` judges: the fields a derived recall hit carries for quality. */
export interface QualityHit {
	id: string;
	entry_id?: string | undefined;
	kind?: string | undefined;
	scope?: string | undefined;
	subject?: string | undefined;
	created?: string | undefined;
	ledgerStatus?: string | undefined;
}

/**
 * Attach the quality block to every hit of one recall reply. Provenance
 * evidence is keyed by index entry id (`provenanceByEntryId`, from the
 * service's index lookup); a hit with no entry keeps its own retain
 * metadata as its only evidence. Hits sharing a scope + kind + subject
 * lineage within the reply are compared by recorded creation: every hit
 * but the newest is superseded by the newest (named by its entry id when
 * it has one, else its hit id). Input hits are not mutated.
 */
export function attachQuality<T extends QualityHit>(
	hits: readonly T[],
	provenanceByEntryId: ReadonlyMap<string, QualityEvidence>,
	nowMs: number,
	lifetimes: Readonly<Partial<Record<MemoryKind, number>>> = MEMORY_KIND_LIFETIME_DAYS,
): Array<T & { quality: MemoryQuality }> {
	const newestByLineage = new Map<string, { createdMs: number; successorId: string }>();
	for (const hit of hits) {
		if (typeof hit.subject !== "string" || hit.subject.length === 0 || typeof hit.created !== "string") continue;
		const createdMs = Date.parse(hit.created);
		if (!Number.isFinite(createdMs)) continue;
		const lineage = `${hit.scope ?? ""}\u0000${hit.kind ?? ""}\u0000${hit.subject}`;
		const successorId = hit.entry_id ?? hit.id;
		const current = newestByLineage.get(lineage);
		if (current === undefined || createdMs > current.createdMs) newestByLineage.set(lineage, { createdMs, successorId });
	}
	return hits.map((hit) => {
		const provenance = hit.entry_id !== undefined ? provenanceByEntryId.get(hit.entry_id) : undefined;
		const evidence: QualityEvidence = {
			id: hit.entry_id ?? hit.id,
			kind: provenance?.kind ?? hit.kind,
			scope: provenance?.scope ?? hit.scope,
			subject: provenance?.subject ?? hit.subject,
			created: provenance?.created ?? hit.created,
			supersededBy: provenance?.supersededBy,
			trust: provenance?.trust,
			writer: provenance?.writer,
			ledgerStatus: hit.ledgerStatus,
			surface: provenance?.surface,
		};
		let override: string | null = null;
		if (typeof hit.subject === "string" && hit.subject.length > 0 && typeof evidence.created === "string") {
			const createdMs = Date.parse(evidence.created);
			const newest = newestByLineage.get(`${hit.scope ?? ""}\u0000${hit.kind ?? ""}\u0000${hit.subject}`);
			if (newest !== undefined && Number.isFinite(createdMs) && createdMs < newest.createdMs && newest.successorId !== (hit.entry_id ?? hit.id)) {
				override = newest.successorId;
			}
		}
		return { ...hit, quality: qualityOf(evidence, nowMs, lifetimes, override) };
	});
}
