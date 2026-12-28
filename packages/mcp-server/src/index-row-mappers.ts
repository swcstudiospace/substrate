/** Pure mappers from Postgres index rows to the shapes the substrate types. No query runs here. */

import type { CandidateEntry } from "./context-matrix-gate.ts";
import type { LeaseSnapshot } from "./lease.ts";
import { needsReverification } from "./memory-policy.ts";
import type { SkillRegistryRow, SkillState } from "./skills/registry.ts";
import type { Actor, GovernanceQueueRow, GraphNode, MemoryEntry } from "./types.ts";

/** Postgres hands back `Date`; every surface that reports a lease wants ISO. */
export function isoOrNull(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.toISOString();
	return String(value);
}

/**
 * A node row as the rest of the substrate types it.
 *
 * Two driver quirks are corrected here rather than at each reader. Postgres
 * hands back a BIGINT as a *string*, so `lease_epoch` would arrive as `"1"` —
 * which serialises into the MCP reply beside a numeric `lease.epoch` and reads
 * as two different values for one thing. And timestamps arrive as `Date`, which
 * every caller either has to normalise or accidentally compares as an object.
 */
export function toNode(row: GraphNode): GraphNode {
	return {
		...row,
		claimed_at: isoOrNull(row.claimed_at),
		lease_expires_at: isoOrNull(row.lease_expires_at),
		lease_heartbeat_at: isoOrNull(row.lease_heartbeat_at),
		lease_epoch: Number(row.lease_epoch ?? 0),
	};
}
/** A node row joined to its graph's repo, branch and status, for `graph_find`. */
export type LinearNodeMatch = GraphNode & { repo: string | null; branch: string | null; graph_status: string | null };

/**
 * A `findNodesByLinear` row as `graph_find` types it: the node columns
 * through `toNode` (Postgres hands `lease_epoch` back as a string, which
 * would otherwise serialise beside the numeric `lease.epoch` as a second
 * value for the same thing), with the joined graph columns carried across.
 * Exported for the mapping test: the SQL itself needs a live Postgres.
 */
export function toLinearNodeMatch(row: LinearNodeMatch): LinearNodeMatch {
	const { repo, branch, graph_status } = row;
	return { ...toNode(row), repo, branch, graph_status };
}
/**
 * Phase 92 file provenance, as recall carries it inline with the hit: no second
 * lookup. Field names are the spec's (`checksum`, `seq`, `generated-at`,
 * `ingested-at`, `class`). Values are ids/counts/checksums/enums/ISO instants
 * only, so the redaction allowlist holds by construction: no content, subjects,
 * bodies or full paths ever ride the sidecar.
 */
export type FileProvenanceClass = "verified" | "legacy" | "drifted";
export interface FileProvenance {
	checksum: string | null;
	seq: number | null;
	"generated-at": string | null;
	"ingested-at": string | null;
	class: FileProvenanceClass;
}

/** Whether a stored value is a recall-inline provenance class (type guard: narrows the stored `prov_class`). */
function isFileProvenanceClass(value: unknown): value is FileProvenanceClass {
	return value === "verified" || value === "legacy" || value === "drifted";
}

/** A `timestamptz` column as an ISO instant, or null for no value or an unparseable one. */
export function instantOf(value: unknown): string | null {
	const at = value instanceof Date ? value : typeof value === "string" && value.length > 0 ? new Date(value) : null;
	return at === null || Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/**
 * A `corpus_documents` row's provenance sidecar, for the recall line that cites
 * the file. `checksum`, `seq` and `ingested-at` reuse the row's `sha256`,
 * `manifest_seq` and `ingested_at` (falling back to `updated_at`, like the
 * manifest mapping does); `generated-at` and `class` read the step-53 columns.
 * Exported for the mapping test: the SQL itself needs a live Postgres.
 */
export function toFileProvenance(row: Record<string, unknown>): FileProvenance {
	const checksum = typeof row.sha256 === "string" && row.sha256.length > 0 ? row.sha256 : null;
	const rawSeq = row.manifest_seq;
	const seqNumber = rawSeq === null || rawSeq === undefined || rawSeq === "" ? NaN : Number(rawSeq);
	return {
		checksum,
		seq: Number.isFinite(seqNumber) && seqNumber >= 0 ? Math.trunc(seqNumber) : null,
		"generated-at": instantOf(row.prov_generated_at),
		"ingested-at": instantOf(row.ingested_at) ?? instantOf(row.updated_at),
		// A row written before step 53, or holding a class outside the closed list,
		// reads as legacy: the reader never upgrades a file to verified on its own,
		// and a partial sidecar is a legacy file, not a confident one.
		class: isFileProvenanceClass(row.prov_class) ? row.prov_class : "legacy",
	};
}


/** The lease columns of a node row, in the shape `lease.ts` reasons about. */
export function leaseSnapshot(node: GraphNode): LeaseSnapshot {
	return {
		lease_id: node.lease_id ?? null,
		surface: node.claimed_by ?? null,
		session_id: node.claim_session ?? null,
		claimed_at: node.claimed_at ?? null,
		heartbeat_at: node.lease_heartbeat_at ?? null,
		expires_at: node.lease_expires_at ?? null,
		// A row written before the column existed reads as NULL through the driver.
		epoch: Number(node.lease_epoch ?? 0),
	};
}

/** Absent, null and the empty string all mean "not set" on the way out of Postgres. */
export function optional(value: unknown): string | undefined {
	if (value === null || value === undefined) return undefined;
	const text = value instanceof Date ? value.toISOString() : String(value);
	return text.length > 0 ? text : undefined;
}

export function timestamp(value: unknown): string {
	return value instanceof Date ? value.toISOString() : String(value);
}

export function toQueueRow(row: Record<string, unknown>): GovernanceQueueRow {
	const subject = optional(row.subject);
	const ttl = optional(row.ttl);
	const detail = optional(row.detail);
	return {
		id: String(row.id),
		scope: String(row.scope),
		kind: row.kind as MemoryEntry["kind"],
		writer: String(row.writer),
		reason: String(row.reason),
		created: timestamp(row.created),
		text: String(row.body),
		...(subject ? { subject } : {}),
		// Review rows only: the quarantine table holds no retention, because a
		// quarantined write never got as far as being kept for anything.
		...(ttl ? { ttl } : {}),
		...(detail ? { detail } : {}),
	};
}

export function toSkillRow(row: Record<string, unknown>): SkillRegistryRow {
	const text = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));
	const time = (value: unknown): string | null => (value === null || value === undefined ? null : timestamp(value));
	return {
		repo: String(row.repo),
		name: String(row.name),
		pr_number: Number(row.pr_number),
		// '' is a value here (a pull request not proposed through the substrate), not "unset".
		content_sha256: String(row.content_sha256),
		state: String(row.state) as SkillState,
		proposed_by: text(row.proposed_by),
		pr_url: text(row.pr_url),
		branch: text(row.branch),
		merge_sha: text(row.merge_sha),
		decided_by: text(row.decided_by),
		decided_at: time(row.decided_at),
		reason: text(row.reason),
		version: Number(row.version),
		created: timestamp(row.created),
		updated: timestamp(row.updated),
	};
}

export function toContextCandidate(row: Record<string, unknown>): CandidateEntry {
	return {
		entryId: String(row.entry_id),
		realm: String(row.realm),
		milestone: String(row.milestone),
		phase: String(row.phase),
		sourcePath: String(row.source_path),
		sourceSha256: String(row.source_sha256),
		entryKind: row.entry_kind as CandidateEntry["entryKind"],
		bodyRedacted: String(row.body_redacted),
	};
}

export function toMemoryEntry(row: Record<string, unknown>, now = Date.now()): MemoryEntry {
	const reverifyAfter = optional(row.reverify_after);
	const subject = optional(row.subject);
	const sourceEvent = optional(row.source_event);
	const sessionId = optional(row.session_id);
	const graphId = optional(row.graph_id);
	const repo = optional(row.repo);
	const supersedes = optional(row.supersedes);
	const supersededBy = optional(row.superseded_by);
	const idempotencyKey = optional(row.idempotency_key);
	return {
		id: String(row.id),
		scope: String(row.scope),
		kind: row.kind as MemoryEntry["kind"],
		text: String(row.body),
		...(subject === undefined ? {} : { subject }),
		...(sourceEvent === undefined ? {} : { source_event: sourceEvent }),
		...(sessionId === undefined ? {} : { session_id: sessionId }),
		...(graphId === undefined ? {} : { graph_id: graphId }),
		...(repo === undefined ? {} : { repo }),
		writer: String(row.writer),
		actor: (row.actor === "human" ? "human" : "agent") as Actor,
		trust: row.trust as MemoryEntry["trust"],
		ttl: String(row.ttl),
		created: timestamp(row.created),
		// `version` predates the gate on rows written in Phase 0, where the column
		// default backfilled it to 1 — which is what those entries honestly were.
		version: Number(row.version ?? 1),
		...(supersedes === undefined ? {} : { supersedes }),
		...(supersededBy === undefined ? {} : { superseded_by: supersededBy }),
		entry_hash: String(row.entry_hash ?? ""),
		...(reverifyAfter ? { reverify_after: reverifyAfter } : {}),
		// Derived, not stored: an entry decays where it sits, without a sweeper job.
		needs_reverification: needsReverification(reverifyAfter, now),
		...(idempotencyKey === undefined ? {} : { idempotency_key: idempotencyKey }),
	};
}
