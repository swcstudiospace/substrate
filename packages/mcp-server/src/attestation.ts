/**
 * Identity attestations (F17, SPE-51520).
 *
 * An attestation is the fabric's signed statement about one surface: who it
 * is, and what the fabric's own records say it has done — conformance
 * verdicts on tables it submitted, Session Lane work orders it claimed, and
 * the ledger events (receipts) it left behind. Another tool can check the
 * statement instead of trusting the surface's word for it.
 *
 * **No new scheme, no new key** (Ove's ruling, 2026-12-18): an attestation
 * is signed and verified by the coord_handoff machinery itself —
 * {@link signHandoff} / {@link verifyHandoff} from `handoff.ts`, over the
 * same canonical JSON, with the same HMAC-SHA256 key (key id `k1`,
 * `SUBSTRATE_HANDOFF_KEY`). This module holds no HMAC of its own: the
 * attestation body is shaped so the handoff signer covers it whole (the
 * signer signs `{ ...packet, signature: header }`, whatever the packet's
 * fields are), and the handoff verifier recomputes exactly those bytes, so
 * an attestation also verifies through `coord_handoff_verify` unchanged.
 *
 * The track record is computed at issuance from the fabric's stores (see
 * `Substrate.identityAttestation` in `service.ts`). Nothing in this module
 * accepts a caller-supplied count: {@link buildTrackRecord} only summarises
 * the id lists the stores returned.
 */
import { signHandoff, verifyHandoff, type HandoffSignature, type HandoffVerdict, type SigningKey } from "./handoff.ts";
import type { Surface } from "./types.ts";

export const ATTESTATION_VERSION = 1 as const;

/** How many of the newest ids each track-record section names. The count is always the full count. */
export const TRACK_RECORD_LATEST = 5;

/** One section of a track record: how many records, and the newest ids among them (newest first). */
export interface TrackRecordSection {
	count: number;
	latest_ids: string[];
}

/**
 * A surface's track record, in the fabric's own terms:
 *
 * - `verdicts` — conformance verdicts on submissions the surface made
 *   (`submitted_by` = the surface), ids are verdict ids.
 * - `actions` — Session Lane work orders the surface claimed
 *   (`claimed_by` = the surface), ids are work-order ids.
 * - `receipts` — ledger events recorded under the surface, ids are event
 *   ids. Bounded to the newest {@link RECEIPTS_WINDOW} events; a surface
 *   with more is attested `degraded`, never silently under-counted.
 */
export interface TrackRecord {
	verdicts: TrackRecordSection;
	actions: TrackRecordSection;
	receipts: TrackRecordSection;
}

/** The ledger window a receipts section is computed over (the event query's own cap, `greptime.ts`). */
export const RECEIPTS_WINDOW = 500;

/**
 * The signed statement. `key_id` and `signature` are the handoff signature
 * pair: `key_id` names the key (`k1` in production) and `signature` is the
 * {@link HandoffSignature} the handoff signer produced over the whole body
 * with `value` removed — the same bytes a handoff packet is verified over.
 * With no key configured the attestation is emitted unsigned and says so
 * (`signature: null`), exactly as a handoff packet is.
 */
export interface IdentityAttestation {
	version: typeof ATTESTATION_VERSION;
	surface: Surface;
	issued_at: string;
	track_record: TrackRecord;
	/** True when a store could not answer and a section is a floor, not the full record. An attestation never hides this. */
	degraded: boolean;
	key_id: string | null;
	signature: HandoffSignature | null;
}

/** Summarise one store's ids (oldest first, as the stores return them) into a section. */
export function summarizeIds(ids: readonly string[]): TrackRecordSection {
	return { count: ids.length, latest_ids: ids.slice(-TRACK_RECORD_LATEST).reverse() };
}

/** Build a track record from the three stores' id lists. The only way a track record is made. */
export function buildTrackRecord(input: { verdict_ids: readonly string[]; action_ids: readonly string[]; receipt_ids: readonly string[] }): TrackRecord {
	return {
		verdicts: summarizeIds(input.verdict_ids),
		actions: summarizeIds(input.action_ids),
		receipts: summarizeIds(input.receipt_ids),
	};
}

/**
 * The unsigned attestation body. `key_id` is fixed here, before signing,
 * because the signer covers the whole body: naming the key afterwards
 * would change the signed bytes. With no signer the id is null and the
 * attestation goes out unsigned.
 */
export function buildAttestation(input: {
	surface: Surface;
	track_record: TrackRecord;
	degraded: boolean;
	key_id: string | null;
	now?: Date;
}): IdentityAttestation {
	return {
		version: ATTESTATION_VERSION,
		surface: input.surface,
		issued_at: (input.now ?? new Date()).toISOString(),
		track_record: input.track_record,
		degraded: input.degraded,
		key_id: input.key_id,
		signature: null,
	};
}

/**
 * Sign an attestation through the handoff signer — the same code path, key
 * handling and canonicalisation as `coord_handoff` (see the module note).
 * Returns the attestation unsigned when no signer is configured.
 */
export function signAttestation(attestation: IdentityAttestation, signer: SigningKey | null, now = new Date()): IdentityAttestation {
	// `signHandoff` is generic over the signed body, so the attestation goes
	// through it whole — no re-typed copy, no second HMAC implementation.
	const signed = signHandoff(attestation, signer, now);
	return { ...signed, key_id: signed.signature?.key_id ?? attestation.key_id };
}

function isSection(value: unknown): value is TrackRecordSection {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
	const section = value as TrackRecordSection;
	return (
		typeof section.count === "number" &&
		Number.isInteger(section.count) &&
		section.count >= 0 &&
		Array.isArray(section.latest_ids) &&
		section.latest_ids.every((id) => typeof id === "string")
	);
}

/** The shape an attestation must have before its signature is even judged. */
export function isAttestationShape(value: unknown): value is IdentityAttestation {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
	const candidate = value as IdentityAttestation;
	if (candidate.version !== ATTESTATION_VERSION) return false;
	if (typeof candidate.surface !== "string" || candidate.surface.length === 0) return false;
	if (typeof candidate.issued_at !== "string" || candidate.issued_at.length === 0) return false;
	if (candidate.track_record === null || typeof candidate.track_record !== "object") return false;
	if (!isSection(candidate.track_record.verdicts) || !isSection(candidate.track_record.actions) || !isSection(candidate.track_record.receipts)) return false;
	if (candidate.signature !== null && candidate.signature !== undefined) {
		if (typeof candidate.signature !== "object" || Array.isArray(candidate.signature)) return false;
		// The key the body names and the key the signature names are one claim; a body that
		// disagrees with its own signature header is malformed, not merely unverifiable.
		if (candidate.key_id !== candidate.signature.key_id) return false;
	} else if (candidate.key_id !== null && candidate.key_id !== undefined) {
		return false;
	}
	return true;
}

/**
 * Verify an attestation through the handoff verifier — the same machinery
 * `coord_handoff_verify` uses. This adapter only refuses shapes that are
 * not attestations at all; every signature judgement (unsigned, unknown
 * key, bad signature) is the handoff verifier's own verdict, unchanged.
 */
export function verifyAttestation(value: unknown, keys: Map<string, string>): HandoffVerdict {
	if (!isAttestationShape(value)) return { ok: false, reason: "malformed" };
	return verifyHandoff(value, keys);
}
