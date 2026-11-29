/**
 * The corpus bulk ingest (v1.7 phase 63): puts new and changed documents into the docs plane in batches, removes tombstoned
 * ones, and keeps the manifest (`corpus_documents`) in step. Called by `POST /corpus/ingest` and the `corpus_ingest` tool.
 *
 * One request runs in three phases, and requests on one process are serialised (single flight, held across the whole
 * request including its plane deletes):
 * - T, tombstones: for each row the plane document is deleted first (unless an active row that stays shares it) and the row
 *   is marked removed only after that deletion is confirmed. A deletion that fails or is not confirmed leaves the row active
 *   (`delete-failed`), so a retry plans it again.
 * - I, inserts and replacements: batches may run concurrently; each row is written after the plane accepted its document.
 *   The only plane delete here is a renamed row's old document, removed in the sequential prepare loop before any batch is sent,
 *   so no delete overlaps an insert (identical text under another name shares one plane document id).
 * - S, superseded documents: only after every row of the request is recorded, the plane documents the changed documents
 *   replaced are deleted, when no active row holds their id. A crash between I and S leaves an orphan, never a dangling row.
 *
 * Other rules the order of work encodes:
 * - Nothing leaves this module for the plane unless the gates pass (`corpusGate`), the body hashes to its entry's sha256, and
 *   the redactor's secret findings are clean. A refused document is never sent and never recorded.
 * - A document the manifest already holds at that sha, kind, tier, commit, source and `superseded-by` marker is `unchanged` and
 *   not sent, so a re-run is a no-op and a killed run resumes with only what it had not recorded. The same sha under another
 *   kind, tier or commit is written again under the name those facts produce. Its old plane document is removed first, unless
 *   another active row still holds it, because the plane answers identical text with the document it already holds.
 *   The same sha under another source or marker alone is `updated`: the row is refreshed and the plane is not touched.
 * - A plane failure marks the affected documents `failed` and records nothing, so a retry sends only them.
 *
 * Tombstones run before the documents: a rename is a tombstone and an add of the same text, and deleting the old document
 * first makes the plane store the text under its new name, so a search citation names the new path.
 */
import { createHash } from "node:crypto";
import type { IngestLagTracker } from "@substrate/observability";
import {
	CORPUS_PROTOCOL,
	DOCUMENT_REFUSALS,
	corpusDocumentName,
	documentKey,
	documentRefusal,
	sourceUrl,
	stripRemoteImages,
	type CorpusDocument,
	type CorpusIngestRequest,
	type CorpusIngestResponse,
	type CorpusIngestResultItem,
	type IngestStatus,
} from "@substrate/corpus";
import { findingRules } from "../docs-ingest.ts";
import type { FileProvenanceClass } from "../index-store.ts";
import type { BulkDocumentOutcome, BulkTextDocument, LightragBulkPlane } from "../planes/lightrag-bulk.ts";
import type { EventInput, Surface } from "../types.ts";
import { checksumPrefix, detectDrift, fingerprintContent, type DriftFinding } from "./drift.ts";
import { AsyncMutex } from "./mutex.ts";
import { planeDocumentIdForName } from "./names.ts";
import type { CorpusStore, ManifestRow } from "./store.ts";

/** Ingest requests on this process run one at a time: plane writes and deletes of two requests never interleave. */
const ingestLock = new AsyncMutex();

/**
 * Runs `work` under the lock every plane write and plane delete of the corpus takes, so the reconcile's repairs and an ingest
 * never interleave.
 */
export function withCorpusLock<T>(work: () => Promise<T>): Promise<T> {
	return ingestLock.run(work);
}

/** Why a document is refused before anything is sent. Closed. */
export const REFUSAL_REASONS = [...DOCUMENT_REFUSALS, "sha-mismatch", "secret-findings"] as const;

/** Why a document or tombstone failed after it was accepted for work; a retry sends only these. Closed. */
export const FAILURE_REASONS = ["plane-unavailable", "timeout", "rejected", "conflict", "pipeline-failed", "duplicate-content", "manifest-unavailable", "delete-failed"] as const;

const PLANE_FAILURES: readonly string[] = ["plane-unavailable", "timeout", "rejected", "conflict", "pipeline-failed", "duplicate-content"];

/** Why the whole request is refused before any work. The HTTP status is the route's answer. Closed. */
export const GATE_REASONS = ["unauthenticated", "vm-guest", "corpus.disabled", "corpus.backend-unavailable"] as const;
export type GateReason = (typeof GATE_REASONS)[number];

export interface CorpusGate {
	status: 401 | 403 | 503;
	reason: GateReason;
}

/** The request-level refusal, decided from the caller and the deployment alone. Null means the request may proceed. */
export function corpusGate(input: { enabled: boolean; surface: Surface | null; vmGuest: boolean; backendReady: boolean }): CorpusGate | null {
	if (input.surface === null) return { status: 401, reason: "unauthenticated" };
	if (!input.enabled) return { status: 503, reason: "corpus.disabled" };
	if (input.vmGuest) return { status: 403, reason: "vm-guest" };
	if (!input.backendReady) return { status: 503, reason: "corpus.backend-unavailable" };
	return null;
}

export interface CorpusIngestSettings {
	concurrency: number;
	batchDocs: number;
	batchBytes: number;
}

export interface CorpusIngestDeps {
	store: CorpusStore;
	plane: LightragBulkPlane;
	settings: CorpusIngestSettings;
	emit: (event: EventInput) => Promise<unknown>;
	surface: Surface;
	sessionId: string;
	signal?: AbortSignal | undefined;
	/**
	 * Phase 93: the service-owned ingest-lag tracker. `prepareDocument` feeds
	 * it on a header-seen change entering the plane flow and `recordOutcome`
	 * on the plane reflection; absent (the census scratch runs) feeds
	 * nothing. The tracker never throws, so feeding never breaks the ingest.
	 */
	ingestLag?: IngestLagTracker | null | undefined;
}

/**
 * Projection provenance (Phase 92 U1; spec-assumed wire format per N5-A1: N3(a)'s field table is the
 * contract until a Phase-1/4 header reference is cited in PLAN.md).
 *
 * A projection writer prepends one header line to the document body:
 * `<!-- substrate:projection runtimeId="..." seq="..." checksum="..." generated-at="..." correlation-id="..." -->`
 * All five fields are optional on read and unknown attributes are ignored. The header is recognized
 * only as the body's first line. `checksum` is the sha256 hex of the canonical bytes: the body with
 * the header line (and its line break) removed.
 *
 * Reads fail open: a missing header is `legacy-unverified` and never rejects; a present-but-bad header
 * degrades to `legacy-unverified` with a closed reason code and the document still ingests. The plane
 * flow is byte-identical for headerless files (same text, name and size); provenance travels only in
 * the request's events. U2 persists the sidecar; Wave 2 wires drift off these verdicts.
 */

/** Where the provenance of one document stands. `verified` needs a well-formed, present-tense, matching header. */
export const PROVENANCE_VERDICTS = ["verified", "legacy-unverified"] as const;
export type ProvenanceVerdict = (typeof PROVENANCE_VERDICTS)[number];

/**
 * Closed base reason codes. `malformed-field` always carries `:<field>` naming the field, never its
 * value; the field is one of `runtimeId`, `seq`, `checksum`, `generated-at`, `correlation-id`.
 */
export const PROVENANCE_REASONS = ["missing-header", "malformed-field", "future-dated", "checksum-mismatch", "unreadable-header"] as const;

/** Closed provenance reason codes. `malformed-field` always carries `:<field>` naming the offending field. */
export type ProvenanceReason =
	| Exclude<(typeof PROVENANCE_REASONS)[number], "malformed-field">
	| `malformed-field:${string}`;

/** What the header parse decided for one document. Field values are populated when well-formed, even under a legacy verdict. */
export interface ProjectionProvenance {
	verdict: ProvenanceVerdict;
	/** Closed reason code (`malformed-field:<field>` for a bad field), or null for a clean verified header. */
	reason: ProvenanceReason | null;
	runtimeId: string | null;
	seq: number | null;
	checksum: string | null;
	/** The instant as written; null when absent or unparseable. */
	generatedAt: string | null;
	correlationId: string | null;
}

/** Total plane attempts for a batch that carries a drift-suspect header (1 initial + 2 retries). */
export const PROVENANCE_RETRY_ATTEMPTS = 3;
/** Pause between plane attempts of a drift-suspect batch, so a transient blip can settle. */
export const PROVENANCE_RETRY_DELAY_MS = 20;

/** How far past the reader clock `generated-at` may lie before it reads as from-the-future; mirrors recall-snapshot's future skew. */
const PROJECTION_FUTURE_SKEW_MS = 60_000;

const PROJECTION_HEADER_OPEN = /^<!--\s+substrate:projection(?=\s|-->)/;
const PROJECTION_ID_PATTERN = /^[A-Za-z0-9._:/-]{1,64}$/;
const PROJECTION_CHECKSUM_PATTERN = /^[0-9a-fA-F]{64}$/;
const PROJECTION_ATTR_PATTERN = /([A-Za-z0-9-]+)="([^"]*)"/g;
const PROJECTION_KNOWN_FIELDS = ["runtimeId", "seq", "checksum", "generated-at", "correlation-id"] as const;

function legacyProvenance(reason: ProvenanceReason): ProjectionProvenance {
	return { verdict: "legacy-unverified", reason, runtimeId: null, seq: null, checksum: null, generatedAt: null, correlationId: null };
}

/**
 * Parses the projection header of one document body. Total: never throws and never rejects; the worst
 * answer is `legacy-unverified` with a closed reason code. `nowMs` is injectable for the future-dated bound.
 */
export function parseProjectionHeader(body: string, nowMs: number = Date.now()): ProjectionProvenance {
	try {
		return parseProjectionHeaderInner(body, nowMs);
	} catch {
		return legacyProvenance("unreadable-header");
	}
}

/** The body's first line and the bytes after its line break, split exactly the way the header parse splits them. */
function splitBody(body: string): { firstLine: string; canonical: string } {
	const newline = body.indexOf("\n");
	const firstLine = (newline === -1 ? body : body.slice(0, newline)).replace(/\r$/, "").replace(/^\uFEFF/, "");
	return { firstLine, canonical: newline === -1 ? "" : body.slice(newline + 1) };
}

/**
 * The canonical bytes a projection header's checksum covers: the body with the header line (and its
 * break) removed. Empty unless the body opens with a projection header, so a headerless file never
 * feeds the drift kernel. Shared with the header parse, so both hash the same bytes.
 */
export function canonicalProjectionBody(body: string): string {
	const { firstLine, canonical } = splitBody(body);
	return PROJECTION_HEADER_OPEN.test(firstLine) ? canonical : "";
}

function parseProjectionHeaderInner(body: string, nowMs: number): ProjectionProvenance {
	const { firstLine, canonical } = splitBody(body);
	const open = firstLine.match(PROJECTION_HEADER_OPEN);
	if (open === null) return legacyProvenance("missing-header");
	const close = firstLine.lastIndexOf("-->");
	if (close === -1) return legacyProvenance("unreadable-header");
	const inner = firstLine.slice(open[0].length, close);
	const attrs = new Map<string, string>();
	for (const match of inner.matchAll(PROJECTION_ATTR_PATTERN)) {
		const key = match[1];
		const value = match[2];
		if (key !== undefined && value !== undefined && (PROJECTION_KNOWN_FIELDS as readonly string[]).includes(key)) attrs.set(key, value);
	}
	if (attrs.size === 0) return legacyProvenance("unreadable-header");
	let firstBad: ProvenanceReason | null = null;
	const bad = (field: string): void => {
		if (firstBad === null) firstBad = `malformed-field:${field}`;
	};
	let runtimeId: string | null = null;
	const runtimeIdRaw = attrs.get("runtimeId");
	if (runtimeIdRaw !== undefined) {
		if (PROJECTION_ID_PATTERN.test(runtimeIdRaw)) runtimeId = runtimeIdRaw;
		else bad("runtimeId");
	}
	let seq: number | null = null;
	const seqRaw = attrs.get("seq");
	if (seqRaw !== undefined) {
		const parsed = /^\d+$/.test(seqRaw) ? Number(seqRaw) : Number.NaN;
		if (Number.isSafeInteger(parsed) && parsed >= 0) seq = parsed;
		else bad("seq");
	}
	let checksum: string | null = null;
	const checksumRaw = attrs.get("checksum");
	if (checksumRaw !== undefined) {
		if (PROJECTION_CHECKSUM_PATTERN.test(checksumRaw)) checksum = checksumRaw.toLowerCase();
		else bad("checksum");
	}
	let generatedAt: string | null = null;
	let generatedAtMs: number | null = null;
	const generatedAtRaw = attrs.get("generated-at");
	if (generatedAtRaw !== undefined) {
		const parsed = Date.parse(generatedAtRaw);
		if (Number.isNaN(parsed)) bad("generated-at");
		else {
			generatedAt = generatedAtRaw;
			generatedAtMs = parsed;
		}
	}
	let correlationId: string | null = null;
	const correlationIdRaw = attrs.get("correlation-id");
	if (correlationIdRaw !== undefined) {
		if (PROJECTION_ID_PATTERN.test(correlationIdRaw)) correlationId = correlationIdRaw;
		else bad("correlation-id");
	}
	let reason: ProvenanceReason | null = firstBad;
	if (reason === null && generatedAtMs !== null && generatedAtMs - nowMs > PROJECTION_FUTURE_SKEW_MS) reason = "future-dated";
	if (reason === null && checksum !== null && sha256Of(canonical) !== checksum) reason = "checksum-mismatch";
	if (reason !== null) return { verdict: "legacy-unverified", reason, runtimeId, seq, checksum, generatedAt, correlationId };
	return { verdict: "verified", reason: null, runtimeId, seq, checksum, generatedAt, correlationId };
}

/**
 * File-identity drift wiring (Phase 92, Wave 2): after the header parse, the drift kernel recomputes
 * the content checksum and compares it with the header claim (`checksum` dimension), and the header
 * sequence is compared with the previously ingested one (`transition-seq` dimension). A mismatch or
 * regression records a finding and graphs the file as drifted, while the prior verified version's
 * identifiers stay on the entry so it remains referenceable. Findings carry ids, the field and at most
 * 12-character checksum prefixes only — never content or full hashes — and surface through the existing
 * report events (`docs.corpus.drift` warnings beside the ingest note), which is what the brief reads.
 * Fail-open throughout: a drifted file still ingests, and a clean re-ingest clears the drifted mark.
 */

/** The most files the drift graph and the header-seq baseline each hold; the oldest entry goes first. Bounded so a long-lived process cannot grow them without limit. */
export const DRIFT_GRAPH_MAX_FILES = 5000;

/** One file the wiring graphed as drifted. `class` is the recall-inline provenance class, so a row later marked this way reads as drifted inline with the hit. */
export interface DriftGraphEntry {
	ids: { repo: string; path: string };
	class: FileProvenanceClass;
	/** Kernel findings, in kernel order (`checksum` before `transition-seq`); each is ids, field and at most 12-char prefixes. */
	findings: DriftFinding[];
	/** The previously ingested version this ingest superseded, so it stays referenceable; null on first sight. Prefixes and ids only. */
	prior: { shaPrefix: string; seq: number | null; documentId: string | null } | null;
	/** The version just ingested. Prefixes and counters only. */
	observed: { shaPrefix: string; seq: number | null };
}

/** Files currently graphed as drifted, keyed by `(repo, path)`. Only drifted files are graphed: clean files leave no entry. */
const driftGraph = new Map<string, DriftGraphEntry>();

/** The last ingested header sequence per file, the baseline a regression is judged against. */
const lastHeaderSeq = new Map<string, number>();

function driftKey(repo: string, path: string): string {
	return `${repo}\n${path}`;
}

function boundDriftMap(map: Map<string, unknown>): void {
	while (map.size > DRIFT_GRAPH_MAX_FILES) {
		const oldest = map.keys().next();
		if (oldest.done) return;
		map.delete(oldest.value);
	}
}

/** The inputs one drift judgment needs. `priorSeq` is the previously ingested header sequence, null on first sight; an unknown past judges the checksum alone, never the sequence. */
export interface ProjectionDriftInput {
	repo: string;
	path: string;
	/** The bytes the header checksum covers (the body without its header line). */
	canonical: string;
	/** The header's checksum claim, null when the header carries none. */
	claim: string | null;
	/** The header's sequence, null when the header carries none. */
	observedSeq: number | null;
	/** The previously ingested sequence, null on first sight. */
	priorSeq: number | null;
}

/**
 * The pure drift decision the ingest wiring and the backfill census share. Headerless files (no claim
 * and no sequence) are never judged, like the kernel's legacy class. Never throws.
 */
export function projectionDriftFindings(input: ProjectionDriftInput): DriftFinding[] {
	const ids = { repo: input.repo, path: input.path };
	if (input.claim === null && input.observedSeq === null) return [];
	const recomputed = fingerprintContent(input.canonical);
	if (input.canonical.length === 0) {
		// The kernel treats empty content as unusable; a header-only body still has an identity (the
		// empty digest), so the claim is judged directly, with the same redacted-prefix shape.
		if (input.claim === null) return [];
		return input.claim.toLowerCase() === recomputed.toLowerCase()
			? []
			: [{ ids, field: "checksum", expectedPrefix: checksumPrefix(input.claim), actualPrefix: checksumPrefix(recomputed) }];
	}
	const observedSeq = input.observedSeq ?? 0;
	return detectDrift(
		ids,
		{ checksum: input.claim ?? recomputed, transitionSeq: input.priorSeq ?? observedSeq },
		{ content: input.canonical, transitionSeq: observedSeq },
	).findings;
}

/** Records a file's ingested header sequence as the baseline the next ingest judges a regression against. */
function rememberHeaderSeq(repo: string, path: string, seq: number | null): void {
	if (seq === null) return;
	lastHeaderSeq.set(driftKey(repo, path), seq);
	boundDriftMap(lastHeaderSeq);
}

/** The previously ingested header sequence for one file, or null when no ingest in this process recorded one. */
export function priorHeaderSeq(repo: string, path: string): number | null {
	return lastHeaderSeq.get(driftKey(repo, path)) ?? null;
}

/** One file's drift entry, copied, or null when the file is not graphed as drifted. */
export function driftStatusOf(repo: string, path: string): DriftGraphEntry | null {
	const entry = driftGraph.get(driftKey(repo, path));
	if (entry === undefined) return null;
	return { ...entry, ids: { ...entry.ids }, findings: entry.findings.map((finding) => ({ ...finding, ids: { ...finding.ids } })), prior: entry.prior === null ? null : { ...entry.prior }, observed: { ...entry.observed } };
}

/** Every file currently graphed as drifted, copied and ordered by `(repo, path)`. */
export function driftedFiles(): DriftGraphEntry[] {
	return [...driftGraph.values()]
		.map((entry) => ({ ...entry, ids: { ...entry.ids }, findings: entry.findings.map((finding) => ({ ...finding, ids: { ...finding.ids } })), prior: entry.prior === null ? null : { ...entry.prior }, observed: { ...entry.observed } }))
		.sort((left, right) => (left.ids.repo === right.ids.repo ? (left.ids.path < right.ids.path ? -1 : 1) : left.ids.repo < right.ids.repo ? -1 : 1));
}

/** The drift entries for exactly these files, for one request's report. */
export function driftedFilesFor(keys: ReadonlyArray<{ repo: string; path: string }>): DriftGraphEntry[] {
	const wanted = new Set(keys.map((key) => driftKey(key.repo, key.path)));
	return driftedFiles().filter((entry) => wanted.has(driftKey(entry.ids.repo, entry.ids.path)));
}

/** Empties the drift graph and the header-seq baseline. Tests only: production baselines accumulate across requests. */
export function clearDriftGraph(): void {
	driftGraph.clear();
	lastHeaderSeq.clear();
}

/** A plane failure worth one more attempt: the request never saw an answer, so nothing was recorded. */
function isRetryablePlaneOutcome(outcome: BulkDocumentOutcome | undefined): boolean {
	return outcome !== undefined && outcome.status === "failed" && (outcome.reason === undefined || outcome.reason === "plane-unavailable" || outcome.reason === "timeout");
}

/** A document that passed every check and waits to be sent. */
interface PreparedDocument {
	document: CorpusDocument;
	name: string;
	text: string;
	/** Bytes the batch budget counts: the text and the name. */
	size: number;
	/** The active row this document replaces, when it is a change. */
	prior: ManifestRow | null;
	/** Fail-open projection verdict: parsed from the body header, never a refusal. */
	provenance: ProjectionProvenance;
	/** Drift kernel findings for this ingest (empty when clean or headerless). Committed to the drift graph only when the plane accepts the document. */
	driftFindings: DriftFinding[];
	/** The previously ingested version this ingest supersedes, for the drift entry's prior link; null on first sight. Prefixes and ids only. */
	driftPrior: { shaPrefix: string; seq: number | null; documentId: string | null } | null;
}

function sha256Of(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex");
}

function failureReason(reason: string | undefined): string {
	if (reason === undefined || reason.length === 0) return "plane-unavailable";
	if (reason.startsWith("pipeline-failed")) return "pipeline-failed";
	return PLANE_FAILURES.includes(reason) ? reason : "plane-unavailable";
}

/**
 * Groups prepared documents into batches of at most `maxDocs` documents and `maxBytes` bytes, in order. A document larger than
 * `maxBytes` is a batch of its own: it is sent, not dropped.
 */
export function chunkByLimits<T extends { size: number }>(items: readonly T[], maxDocs: number, maxBytes: number): T[][] {
	const chunks: T[][] = [];
	let current: T[] = [];
	let bytes = 0;
	for (const item of items) {
		if (current.length > 0 && (current.length >= maxDocs || bytes + item.size > maxBytes)) {
			chunks.push(current);
			current = [];
			bytes = 0;
		}
		current.push(item);
		bytes += item.size;
	}
	if (current.length > 0) chunks.push(current);
	return chunks;
}

/** Runs `work` over `items` with at most `limit` in flight. `work` must not throw. */
async function runBounded<T>(items: readonly T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
	let next = 0;
	const worker = async (): Promise<void> => {
		for (;;) {
			const item = items[next];
			next += 1;
			if (item === undefined) return;
			await work(item);
		}
	};
	await Promise.all(Array.from({ length: Math.min(Math.max(limit, 1), items.length) }, worker));
}

interface Tally {
	results: Map<string, CorpusIngestResultItem>;
	/** Rule names per refusal reason, for the refusal events (names only, never text). */
	rules: Map<string, Set<string>>;
	/** Superseded plane documents that could not be deleted: they stay on the plane, unreferenced. */
	orphaned: number;
	batches: number;
	/** Plane document ids the request's changed documents replaced; phase S deletes those nobody references. */
	superseded: Set<string>;
	/** Documents the plane answered `conflict` for (a same-name leftover); resolved after every batch has recorded. */
	conflicts: PreparedDocument[];
	/** Provenance verdicts of the documents that entered the plane flow (tombstones carry no body). */
	provenance: { verified: number; legacy: number };
	/** Closed provenance reason codes and their counts, for the provenance events (codes only, never values). */
	provenanceReasons: Map<string, number>;
	/** Extra plane attempts the bounded drift retry spent. */
	provenanceRetries: number;
}

function settle(tally: Tally, repo: string, path: string, status: IngestStatus, extra: { reason?: string; documentId?: string | null } = {}): void {
	tally.results.set(documentKey(repo, path), {
		repo,
		path,
		status,
		...(extra.reason === undefined ? {} : { reason: extra.reason }),
		...(extra.documentId === undefined || extra.documentId === null ? {} : { documentId: extra.documentId }),
	});
}

function refuse(tally: Tally, document: CorpusDocument, reason: (typeof REFUSAL_REASONS)[number], rules?: readonly string[]): void {
	settle(tally, document.repo, document.path, "refused", { reason });
	if (rules !== undefined) {
		const known = tally.rules.get(reason) ?? new Set<string>();
		for (const rule of rules) known.add(rule);
		tally.rules.set(reason, known);
	}
}

/**
 * A document whose bytes the manifest already holds under the same name, but whose source or superseded-by marker changed:
 * refreshes those columns with no plane write. True when the document is settled here (`updated`, `refused` or `failed`);
 * false when the active row at that sha256 vanished meanwhile, so the document takes the full path.
 */
async function refreshMetadata(deps: CorpusIngestDeps, tally: Tally, document: CorpusDocument, prior: ManifestRow): Promise<boolean> {
	// The commit lands in the manifest and in citation URLs, so it gets the scan the full path gives a name and a URL.
	const rules = findingRules(`${sourceUrl(document.repo, document.path, document.commit)}\n${document.commit ?? ""}`);
	if (rules.length > 0) {
		refuse(tally, document, "secret-findings", rules);
		return true;
	}
	try {
		const refreshed = await deps.store.refreshMetadata({
			repo: document.repo,
			path: document.path,
			sha256: document.sha256,
			kind: document.kind,
			tier: document.tier,
			source: document.source,
			commit: document.commit,
			supersededBy: document.supersededBy,
		});
		if (!refreshed) return false;
	} catch {
		settle(tally, document.repo, document.path, "failed", { reason: "manifest-unavailable" });
		return true;
	}
	settle(tally, document.repo, document.path, "updated", { documentId: prior.documentId });
	return true;
}

/**
 * Removes the old plane document of a row whose kind, tier or commit changed, before the document is written under its new
 * name. The plane answers identical text with the document it already holds, so a write made first could collapse into the old
 * document, and a delete made after it would take the new name's text with it. The delete is skipped when another active row
 * still holds the same document. True when the write may proceed. False when the delete failed or could not be checked: the
 * document is settled `failed` and its row stays active, so a retry plans it again.
 */
async function removeRenamed(deps: CorpusIngestDeps, tally: Tally, document: CorpusDocument, replaced: ManifestRow): Promise<boolean> {
	const id = replaced.documentId;
	if (id === null) return true;
	let holders: number;
	try {
		holders = await deps.store.activeReferences(id);
	} catch {
		settle(tally, document.repo, document.path, "failed", { reason: "manifest-unavailable" });
		return false;
	}
	if (holders > 1) return true;
	try {
		const outcome = await deps.plane.deleteDocuments([id]);
		if (!outcome.failed.some((failure) => failure.id === id)) return true;
	} catch {
		// Not confirmed: settled below as a failed delete.
	}
	settle(tally, document.repo, document.path, "failed", { reason: "delete-failed", documentId: id });
	return false;
}

/** Decides one document: refused, unchanged, or ready to send. A store read that fails fails the document, never the request. */
async function prepareDocument(deps: CorpusIngestDeps, tally: Tally, document: CorpusDocument): Promise<PreparedDocument | null> {
	// Fail-open provenance: parsed before every check from the body alone, never throws, never refuses.
	// Headerless bodies take exactly the path they always took; the verdict only marks the request's events.
	const provenance = parseProjectionHeader(document.body);
	const broken = documentRefusal(document);
	if (broken !== null) {
		refuse(tally, document, broken);
		return null;
	}
	if (sha256Of(document.body) !== document.sha256) {
		refuse(tally, document, "sha-mismatch");
		return null;
	}
	let prior: ManifestRow | null;
	// The row a renamed document replaces; its plane document is removed once the document has passed the secret scan.
	let replaced: ManifestRow | null = null;
	try {
		prior = await deps.store.rowFor(document.repo, document.path);
	} catch {
		settle(tally, document.repo, document.path, "failed", { reason: "manifest-unavailable" });
		return null;
	}
	// The previously ingested version's identifiers for the drift entry's prior link, taken before any
	// branch below narrows `prior`. Prefixes and ids only, so the prior version stays referenceable.
	const driftPrior: PreparedDocument["driftPrior"] =
		prior?.state === "active" ? { shaPrefix: checksumPrefix(prior.sha256), seq: priorHeaderSeq(document.repo, document.path), documentId: prior.documentId } : null;
	if (prior?.state === "active" && prior.sha256 === document.sha256) {
		// Same bytes as the recorded version: the header sequence on this body is the file's current
		// baseline, so a later regression has something to judge against (covers the unchanged and
		// metadata-refresh paths, which return before the plane flow).
		rememberHeaderSeq(document.repo, document.path, provenance.seq);
		// A row recorded before the facts were in the name holds its plane document under the sha-only name: it is written again,
		// and that document is superseded by the write.
		const legacy = prior.documentId === planeDocumentIdForName(corpusDocumentName(prior.repo, prior.path, prior.sha256));
		if (!legacy) {
			// The kind, tier or commit the name carries changed: the document is written again under its new name. The row's old
			// plane document is removed before that write (see removeRenamed), so the write cannot collapse into it.
			const renamed = prior.kind !== document.kind || prior.tier !== document.tier || prior.commit !== (document.commit ?? null) || corpusDocumentName(document.repo, document.path, document.sha256, prior) !== corpusDocumentName(document.repo, document.path, document.sha256, document);
			if (renamed) {
				replaced = prior;
				prior = null;
			} else {
				const same = prior.source === document.source && prior.supersededBy === (document.supersededBy ?? null);
				if (same) {
					settle(tally, document.repo, document.path, "unchanged", { documentId: prior.documentId });
					return null;
				}
				// The same bytes under another source or marker: only the row's columns change, and the plane document stays as it is.
				if (await refreshMetadata(deps, tally, document, prior)) return null;
				prior = null;
			}
		}
	}
	const name = corpusDocumentName(document.repo, document.path, document.sha256, document);
	const text = stripRemoteImages(document.body).body;
	const rules = findingRules(`${text}\n${name}\n${sourceUrl(document.repo, document.path, document.commit)}\n${document.commit ?? ""}`);
	if (rules.length > 0) {
		refuse(tally, document, "secret-findings", rules);
		return null;
	}
	if (replaced !== null && !(await removeRenamed(deps, tally, document, replaced))) return null;
	// Drift wiring: the kernel recomputes the content checksum and compares it with the header claim,
	// and the header sequence is judged against the previously ingested one. Headerless files carry no
	// claim and no sequence, so they take exactly the path they always took.
	const driftFindings = projectionDriftFindings({
		repo: document.repo,
		path: document.path,
		canonical: canonicalProjectionBody(document.body),
		claim: provenance.checksum,
		observedSeq: provenance.seq,
		priorSeq: driftPrior?.seq ?? null,
	});
	// Counts cover the documents that entered the plane flow (unchanged/updated/refused return above).
	if (provenance.verdict === "verified") tally.provenance.verified += 1;
	else tally.provenance.legacy += 1;
	if (provenance.reason !== null) tally.provenanceReasons.set(provenance.reason, (tally.provenanceReasons.get(provenance.reason) ?? 0) + 1);
	// Phase 93: the header seen on a change entering the plane flow feeds the
	// service-owned lag tracker. A missing `generated-at` (headerless files)
	// feeds nothing — the tracker ignores it — so headerless batches behave
	// exactly as before; refused/unchanged documents returned above never feed.
	deps.ingestLag?.noteChange(document.repo, provenance.generatedAt);
	return { document, name, text, size: Buffer.byteLength(text, "utf8") + Buffer.byteLength(name, "utf8"), prior: prior?.state === "active" ? prior : null, provenance, driftFindings, driftPrior };
}

function toBulk(item: PreparedDocument): BulkTextDocument {
	return { name: item.name, text: item.text };
}

/**
 * A same-name document the plane already holds but the manifest does not: an earlier run was killed between the plane write
 * and the manifest write. If an active row already shares that plane document it is live and is adopted; otherwise it is
 * deleted and the document written again, once, so the row records a document the plane has just processed. Runs after every
 * batch of the request has recorded its rows and one document at a time, so its delete never overlaps an insert and the
 * reference count it reads includes every row of the request.
 */
async function resolveConflict(deps: CorpusIngestDeps, item: PreparedDocument): Promise<BulkDocumentOutcome> {
	const id = planeDocumentIdForName(item.name);
	try {
		if ((await deps.store.activeReferences(id)) > 0) return { name: item.name, status: "ingested", documentId: id };
		const cleared = await deps.plane.deleteDocuments([id]);
		if (cleared.failed.length > 0) return { name: item.name, status: "failed", reason: "conflict" };
		const retried = await deps.plane.insertBatch([toBulk(item)], { signal: deps.signal });
		return retried.find((outcome) => outcome.name === item.name) ?? { name: item.name, status: "failed", reason: "plane-unavailable" };
	} catch {
		return { name: item.name, status: "failed", reason: "plane-unavailable" };
	}
}

/** Records one plane outcome: the row is written after the plane accepted the document, and the document it replaces is queued for phase S. */
async function recordOutcome(deps: CorpusIngestDeps, tally: Tally, item: PreparedDocument, outcome: BulkDocumentOutcome): Promise<void> {
	const { repo, path } = item.document;
	if (outcome.status !== "ingested") {
		settle(tally, repo, path, "failed", { reason: failureReason(outcome.reason) });
		return;
	}
	if (outcome.documentId === undefined || outcome.documentId.length === 0) {
		settle(tally, repo, path, "failed", { reason: "pipeline-failed" });
		return;
	}
	try {
		await deps.store.recordIngested({
			repo,
			path,
			kind: item.document.kind,
			tier: item.document.tier,
			sha256: item.document.sha256,
			bytes: item.document.bytes,
			source: item.document.source,
			commit: item.document.commit,
			supersededBy: item.document.supersededBy,
			documentId: outcome.documentId,
		});
	} catch {
		// The plane holds the document and the manifest does not: the next run finds the same name, answers `conflict` and
		// resolves it, so nothing is lost and nothing is sent twice unrecorded.
		settle(tally, repo, path, "failed", { reason: "manifest-unavailable" });
		return;
	}
	if (!(await commitFileState(deps, item))) {
		// The sidecar write failed after the row was recorded: the commit fails, so the graph keeps the
		// pre-commit state and never disagrees with the store. The recorded row stays for the conflict
		// path to adopt on retry, like a `recordIngested` failure.
		settle(tally, repo, path, "failed", { reason: "manifest-unavailable" });
		return;
	}
	settle(tally, repo, path, "ingested", { documentId: outcome.documentId });
	// Phase 93: the plane reflection feeds the service-owned lag tracker with
	// the row's `generated-at` and the reflection instant, clearing the change
	// this request's header-seen feed noted. Only recorded reflections feed,
	// so a failed commit keeps its backlog instead of hiding pending work;
	// headerless documents carry no `generated-at` and feed nothing, so a
	// headerless batch exports exactly the metrics it always did.
	if (item.provenance.generatedAt !== null) {
		deps.ingestLag?.noteIngested(repo, item.provenance.generatedAt, new Date().toISOString());
	}
	const old = item.prior?.documentId;
	if (old !== undefined && old !== null && old !== outcome.documentId) tally.superseded.add(old);
}

/**
 * Commits one ingested document's drift state: the step-53 sidecar is stored first, then its header
 * sequence becomes the baseline, a finding graphs the file as drifted (keeping the prior version's
 * identifiers on the entry), and a clean ingest clears a stale drifted mark (the file recovered).
 * Only recorded versions move the baseline, so a failed plane write never advances it. False when the
 * sidecar write fails: the caller fails the commit and the graph keeps its pre-commit state, so the
 * graph and the store never disagree in either direction.
 */
async function commitFileState(deps: CorpusIngestDeps, item: PreparedDocument): Promise<boolean> {
	const { repo, path } = item.document;
	// The recall-inline class this commit stores: drifted when the kernel found drift, otherwise the
	// header verdict (verified, or legacy when the header is absent or degraded).
	const provClass = item.driftFindings.length > 0 ? "drifted" : item.provenance.verdict === "verified" ? "verified" : "legacy";
	try {
		if (!(await deps.store.markProvenance({ repo, path, provClass, provGeneratedAt: item.provenance.generatedAt }))) return false;
	} catch {
		return false;
	}
	rememberHeaderSeq(repo, path, item.provenance.seq);
	const key = driftKey(repo, path);
	if (item.driftFindings.length === 0) {
		driftGraph.delete(key);
		return true;
	}
	driftGraph.set(key, {
		ids: { repo, path },
		class: "drifted",
		findings: item.driftFindings.map((finding) => ({ ...finding, ids: { ...finding.ids } })),
		prior: item.driftPrior,
		observed: { shaPrefix: checksumPrefix(item.document.sha256), seq: item.provenance.seq },
	});
	boundDriftMap(driftGraph);
	return true;
}
/** Sends one batch and records the rows the plane accepted. It never deletes from the plane and never throws. */
async function sendBatch(deps: CorpusIngestDeps, tally: Tally, batch: readonly PreparedDocument[]): Promise<void> {
	tally.batches += 1;
	const failAll = (reason: string): void => {
		for (const item of batch) settle(tally, item.document.repo, item.document.path, "failed", { reason });
	};
	if (deps.signal?.aborted === true) return failAll("timeout");
	let outcomes: BulkDocumentOutcome[];
	try {
		outcomes = await deps.plane.insertBatch(batch.map(toBulk), { signal: deps.signal });
	} catch {
		return failAll("plane-unavailable");
	}
	const merged = new Map(outcomes.map((outcome) => [outcome.name, outcome]));
	// A batch that carries a drift-suspect header (parsed but not verified: checksum mismatch, malformed
	// or future-dated) earns a bounded retry: the plane may hold a racing write, so one blip is not the
	// document's verdict. Headerless batches settle below exactly as before.
	if (batch.some((item) => item.provenance.reason !== null && item.provenance.reason !== "missing-header")) {
		await retryProvenanceBatch(deps, tally, batch, merged);
	}
	for (const item of batch) {
		const outcome: BulkDocumentOutcome = merged.get(item.name) ?? { name: item.name, status: "failed", reason: "plane-unavailable" };
		if (outcome.status === "failed" && outcome.reason === "conflict") tally.conflicts.push(item);
		else await recordOutcome(deps, tally, item, outcome);
	}
}

/**
 * Resends the failed-and-unanswered items of a drift-suspect batch, at most PROVENANCE_RETRY_ATTEMPTS
 * plane attempts in total, then the normal settle path runs. Only unanswered failures are resent, so a
 * retry never duplicates a recorded write; a `conflict` is not retried here (resolveConflict owns it).
 * One warning carries the attempts (bounded: one event per batch); the emit never throws.
 */
async function retryProvenanceBatch(deps: CorpusIngestDeps, tally: Tally, batch: readonly PreparedDocument[], merged: Map<string, BulkDocumentOutcome>): Promise<void> {
	let attempts = 1;
	let retryable = batch.filter((item) => isRetryablePlaneOutcome(merged.get(item.name)));
	// The failure that earned the retry; the post-retry outcomes may have moved on by the time this logs.
	const triggerRaw = retryable.map((item) => merged.get(item.name)?.reason).find((reason) => reason !== undefined);
	while (retryable.length > 0 && attempts < PROVENANCE_RETRY_ATTEMPTS) {
		attempts += 1;
		const { promise: pause, resolve: resume } = Promise.withResolvers<void>();
		setTimeout(resume, PROVENANCE_RETRY_DELAY_MS);
		await pause;
		if (deps.signal?.aborted === true) break;
		try {
			const redone = await deps.plane.insertBatch(retryable.map(toBulk), { signal: deps.signal });
			for (const outcome of redone) merged.set(outcome.name, outcome);
		} catch {
			break;
		}
		retryable = batch.filter((item) => isRetryablePlaneOutcome(merged.get(item.name)));
	}
	if (attempts <= 1) return;
	tally.provenanceRetries += attempts - 1;
	await deps
		.emit({
			surface: deps.surface,
			kind: "warning",
			summary: "corpus ingest provenance retry",
			session_id: deps.sessionId,
			payload: { action: "docs.corpus.provenance-retry", reason: failureReason(triggerRaw), attempts, documents: batch.length },
		})
		.then(
			() => undefined,
			() => undefined,
		);
}

/**
 * Phase S: deletes the plane documents the request's changes superseded, when no active row holds their id any more. The
 * count is read after every row of the request is recorded. A failure leaves an orphan that is counted, never a failed document.
 */
async function deleteSuperseded(deps: CorpusIngestDeps, tally: Tally): Promise<void> {
	const unreferenced: string[] = [];
	for (const id of tally.superseded) {
		try {
			if ((await deps.store.activeReferences(id)) === 0) unreferenced.push(id);
		} catch {
			tally.orphaned += 1;
		}
	}
	if (unreferenced.length === 0) return;
	try {
		const deleted = await deps.plane.deleteDocuments(unreferenced);
		tally.orphaned += deleted.failed.length;
	} catch {
		tally.orphaned += unreferenced.length;
	}
}

/**
 * Phase T, tombstones. The plane document goes first and the row second: a row is marked removed only after its plane
 * deletion is confirmed, or when the plane document is shared with an active row that stays (nothing to delete). A key with
 * no active row is `unchanged`. A plane deletion that fails or is not confirmed (`delete-failed`) leaves its row ACTIVE, so
 * a retry plans and deletes it again (the plane counts an unknown id as deleted).
 */
async function tombstone(deps: CorpusIngestDeps, tally: Tally, keys: ReadonlyArray<{ repo: string; path: string }>): Promise<void> {
	const active: ManifestRow[] = [];
	for (const { repo, path } of keys) {
		try {
			const row = await deps.store.rowFor(repo, path);
			if (row === null || row.state !== "active") settle(tally, repo, path, "unchanged");
			else active.push(row);
		} catch {
			settle(tally, repo, path, "failed", { reason: "manifest-unavailable" });
		}
	}
	const holders = new Map<string, ManifestRow[]>();
	for (const row of active) {
		if (row.documentId === null) continue;
		holders.set(row.documentId, [...(holders.get(row.documentId) ?? []), row]);
	}
	// An id is deleted only when every active row holding it is being tombstoned in this request.
	const toDelete: string[] = [];
	for (const [id, rows] of holders) {
		try {
			if ((await deps.store.activeReferences(id)) <= rows.length) toDelete.push(id);
		} catch {
			for (const row of rows) settle(tally, row.repo, row.path, "failed", { reason: "manifest-unavailable" });
			holders.delete(id);
		}
	}
	const undeleted = new Set<string>();
	if (toDelete.length > 0) {
		try {
			const outcome = await deps.plane.deleteDocuments(toDelete);
			for (const failure of outcome.failed) undeleted.add(failure.id);
		} catch {
			for (const id of toDelete) undeleted.add(id);
		}
	}
	for (const row of active) {
		const key = documentKey(row.repo, row.path);
		if (tally.results.has(key)) continue;
		if (row.documentId !== null && undeleted.has(row.documentId)) {
			settle(tally, row.repo, row.path, "failed", { reason: "delete-failed", documentId: row.documentId });
			continue;
		}
		try {
			await deps.store.markTombstoned(row.repo, row.path);
			settle(tally, row.repo, row.path, "tombstoned", { documentId: row.documentId });
		} catch {
			settle(tally, row.repo, row.path, "failed", { reason: "manifest-unavailable" });
		}
	}
}

function countOf(results: readonly CorpusIngestResultItem[]): Record<IngestStatus, number> {
	const counts: Record<IngestStatus, number> = { ingested: 0, updated: 0, unchanged: 0, tombstoned: 0, refused: 0, failed: 0 };
	for (const result of results) counts[result.status] += 1;
	return counts;
}

/** One `note` for the request (counts only), one `warning` per refusal reason (reason, count, rule names) and one `warning` per drifted file (ids, fields, redacted prefixes). Never throws. */
async function report(deps: CorpusIngestDeps, tally: Tally, results: readonly CorpusIngestResultItem[], counts: Record<IngestStatus, number>, manifestVersion: number, drifted: readonly DriftGraphEntry[]): Promise<void> {
	const safe = (event: EventInput): Promise<void> =>
		deps.emit(event).then(
			() => undefined,
			() => undefined,
		);
	await safe({
		surface: deps.surface,
		kind: "note",
		summary: `corpus ingest: ${counts.ingested} ingested, ${counts.updated} updated, ${counts.unchanged} unchanged, ${counts.tombstoned} tombstoned, ${counts.refused} refused, ${counts.failed} failed, ${drifted.length} drifted`,
		session_id: deps.sessionId,
		payload: {
			action: "docs.corpus.ingest",
			ingested: counts.ingested,
			updated: counts.updated,
			unchanged: counts.unchanged,
			tombstoned: counts.tombstoned,
			refused: counts.refused,
			failed: counts.failed,
			drifted: drifted.length,
			batches: tally.batches,
			orphaned_documents: tally.orphaned,
			manifest_version: manifestVersion,
			provenance_verified: tally.provenance.verified,
			provenance_legacy_unverified: tally.provenance.legacy,
			provenance_retries: tally.provenanceRetries,
		},
	});
	// Drift findings, after the note so the counts land first. Ids, fields and redacted prefixes only:
	// each entry finding already carries exactly that shape, and no content or full hash ever rides along.
	for (const entry of drifted) {
		await safe({
			surface: deps.surface,
			kind: "warning",
			summary: `corpus ingest drift: ${entry.ids.repo}:${entry.ids.path}`,
			session_id: deps.sessionId,
			payload: {
				action: "docs.corpus.drift",
				repo: entry.ids.repo,
				path: entry.ids.path,
				class: entry.class,
				findings: entry.findings.map((finding) => ({ field: finding.field, expectedPrefix: finding.expectedPrefix, actualPrefix: finding.actualPrefix })),
				prior: entry.prior,
				observed: entry.observed,
			},
		});
	}
	const refusals = new Map<string, number>();
	for (const result of results) if (result.status === "refused" && result.reason !== undefined) refusals.set(result.reason, (refusals.get(result.reason) ?? 0) + 1);
	for (const [reason, count] of refusals) {
		const rules = [...(tally.rules.get(reason) ?? [])].sort();
		await safe({
			surface: deps.surface,
			kind: "warning",
			summary: `corpus ingest refused: ${reason}`,
			session_id: deps.sessionId,
			payload: { action: "docs.corpus.refused", status: "refused", reason, count, ...(rules.length > 0 ? { rules } : {}) },
		});
	}
	// Provenance markings, after the refusal warnings so existing readers see refusals first. Codes only, never values.
	const provenance = [...tally.provenanceReasons.entries()].sort(([left], [right]) => (left < right ? -1 : 1));
	for (const [reason, count] of provenance) {
		await safe({
			surface: deps.surface,
			kind: "warning",
			summary: `corpus ingest provenance: ${reason}`,
			session_id: deps.sessionId,
			payload: { action: "docs.corpus.provenance", reason, count },
		});
	}
}

/**
 * The ingest, one request, in three phases. Request bounds and field shapes were checked by `parseIngestRequest`; the gates by
 * `corpusGate`. Returns one result per document and tombstone, in request order, and never throws for a plane or manifest
 * failure. Requests on this process run one at a time (`ingestLock`), the lock held across the whole request including its
 * plane deletes.
 */
export function ingestCorpus(deps: CorpusIngestDeps, request: CorpusIngestRequest): Promise<CorpusIngestResponse> {
	return ingestLock.run(() => runIngest(deps, request));
}

async function runIngest(deps: CorpusIngestDeps, request: CorpusIngestRequest): Promise<CorpusIngestResponse> {
	const tally: Tally = { results: new Map(), rules: new Map(), orphaned: 0, batches: 0, superseded: new Set(), conflicts: [], provenance: { verified: 0, legacy: 0 }, provenanceReasons: new Map(), provenanceRetries: 0 };
	// Phase T: every tombstone, deletes included, finishes before the first insert.
	await tombstone(deps, tally, request.tombstones);

	// Phase I: inserts and replacements. Batches may run concurrently; the renamed rows' old documents were removed while the documents were prepared, before the first batch.
	const prepared: PreparedDocument[] = [];
	for (const document of request.documents) {
		const item = await prepareDocument(deps, tally, document);
		if (item !== null) prepared.push(item);
	}
	const batches = chunkByLimits(prepared, deps.settings.batchDocs, deps.settings.batchBytes);
	await runBounded(batches, deps.settings.concurrency, (batch) => sendBatch(deps, tally, batch));
	// A same-name leftover is cleared and rewritten only once every batch has recorded its rows, one document at a time.
	for (const item of tally.conflicts) await recordOutcome(deps, tally, item, await resolveConflict(deps, item));

	// Phase S: only now, with every row of the request recorded, are the plane documents the changes superseded deleted.
	await deleteSuperseded(deps, tally);

	const results: CorpusIngestResultItem[] = [];
	for (const { repo, path } of [...request.documents, ...request.tombstones]) {
		const result = tally.results.get(documentKey(repo, path));
		if (result !== undefined) results.push(result);
	}
	const counts = countOf(results);
	let manifestVersion = 0;
	try {
		manifestVersion = await deps.store.manifestVersion();
	} catch {
		// The work is done and recorded; the version is only a freshness hint, so a failed read does not fail the reply.
	}
	// The drift the request's own files carry, read after every row recorded so the graph is settled.
	const drifted = driftedFilesFor(request.documents.map((document) => ({ repo: document.repo, path: document.path })));
	await report(deps, tally, results, counts, manifestVersion, drifted);
	return { protocol: CORPUS_PROTOCOL, results, counts, manifestVersion };
}
