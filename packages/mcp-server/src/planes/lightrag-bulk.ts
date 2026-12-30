/**
 * The LightRAG bulk plane: many documents in one request, one pipeline wait,
 * one id map, and delete by id. `docs_ingest` keeps its per-page upload, scan,
 * poll and track-status loop (`lightrag.ts`); this module is the path the
 * corpus ingest uses so thousands of documents do not pay that loop each.
 *
 * Endpoint map (LightRAG v1.5.7, recorded in
 * `__fixtures__/lightrag-v1.5.7-routes.json` as route `texts`):
 * - insert: `POST /documents/texts` `{ texts, file_sources }` (equal length,
 *   same order) answers `{ status, message, track_id }`. A same-name document
 *   is HTTP 409 for the WHOLE request (nothing is enqueued), so a batch with a
 *   clash is retried one document at a time.
 * - wait: none. An insert never waits for the global pipeline to idle:
 *   unrelated traffic (the reflect trickle, the corpus-sync sweeps, another
 *   writer's batch) must not be able to starve this batch.
 * - map: `GET /documents/track_status/{track_id}` is polled per accepted
 *   request until every listed document settles; each listed document is
 *   matched to its input by `file_path`. Only deletions still wait for a
 *   global idle, because a delete has no track status of its own.
 * - delete: `DELETE /documents/delete_document` (`deleteDocuments` of
 *   `lightrag.ts`), 50 ids per request. The clear-all route is refused by the
 *   one choke point in `lightrag.ts` and is never built here.
 * - list: `POST /documents/paginated` (`listDocuments`), read-only, 200 per page
 *   sorted by id, bounded in pages and time; only `corpus:`-named documents are
 *   returned. A listing the bounds cut short, or with an unreadable entry, is
 *   `truncated`: what it does not show is unknown, not absent.
 *
 * Document identity (upstream source, not guessed). For a known `file_source`
 * `apipeline_enqueue_documents` derives the document id from the NAME, not the
 * text: `compute_mdhash_id(file_path_canonical, prefix="doc-")`
 * (lightrag/pipeline.py:996-999 at v1.5.7; the text hash at lightrag.py:1927 is
 * `ainsert_custom_chunks`, which `/documents/texts` does not call). The same
 * text under another name is NOT stored twice: the content-hash dedup
 * (pipeline.py:1233-1265) enqueues nothing and writes a FAILED `dup-...` record
 * under this call's track id whose metadata names the original
 * (`is_duplicate`, `duplicate_kind: content_hash`, `original_doc_id`;
 * pipeline.py:1340-1409). Such a document is therefore `ingested` with the
 * ORIGINAL's id and `reason: "duplicate-content"`, so the caller knows the
 * plane document is shared with another name. Two names with equal text in one
 * batch resolve the same way (the later name points at the earlier one).
 *
 * Every function returns result values and never throws: a transport failure,
 * an open breaker or a timeout is a closed reason on the affected documents.
 */
import { CORPUS_NAME_PREFIX, isAcceptableFileSource } from "@substrate/corpus";
import type { LightragConfig } from "../config.ts";
import { deleteDocuments as deleteLightragDocuments, lightragCall, pollParseStatus, type FetchLike } from "./lightrag.ts";

export interface BulkTextDocument {
	name: string;
	text: string;
}

export interface BulkDocumentOutcome {
	name: string;
	status: "ingested" | "failed";
	documentId?: string | undefined;
	reason?: string | undefined;
}

/** A plane document as the listing names it: its id and the `file_source` it was stored under. */
export interface PlaneListedDocument {
	id: string;
	name: string;
}

/** What `listDocuments` answers: the `corpus:` documents it read, and whether the read is incomplete. */
export type PlaneListing =
	| {
			ok: true;
			/** The `corpus:`-named documents, by id and name. */
			documents: PlaneListedDocument[];
			/** The ids (never the names) of every other document: a corpus row may share one with identical text stored by another door. */
			otherDocumentIds: string[];
			truncated: boolean;
	  }
	| { ok: false; reason: string };

export interface LightragBulkPlane {
	insertBatch(docs: readonly BulkTextDocument[], options?: { signal?: AbortSignal | undefined }): Promise<BulkDocumentOutcome[]>;
	deleteDocuments(ids: readonly string[]): Promise<{ deleted: string[]; failed: Array<{ id: string; reason: string }> }>;
	/** Read-only: the plane's `corpus:`-named documents. `truncated` means a missing document proves nothing. */
	listDocuments(options?: { signal?: AbortSignal | undefined }): Promise<PlaneListing>;
	/**
	 * Whether one document id is in the plane. A listing that reached the last page is not this check: other writers can
	 * shift a live id off the page it was on. `unknown` leaves the caller's row alone.
	 */
	lookupDocument(id: string, options?: { signal?: AbortSignal | undefined }): Promise<"present" | "absent" | "unknown">;
	/**
	 * Whether `documentId` is one this plane writes. A manifest row recorded by another backend is not held here, so its
	 * document is sent again even when unchanged. Absent: every recorded id is this plane's.
	 */
	holdsDocument?(documentId: string): boolean;
}

// The reasons a failed outcome carries: `plane-unavailable`, `timeout`, `rejected`, `conflict`, `pipeline-failed`
// (optionally `pipeline-failed: <short plane message>`), `unknown-document` and `duplicate-content`. An ingested
// outcome carries `reason: "duplicate-content"` when its plane document is shared with another name.

/** Most documents one `POST /documents/texts` carries from this client. */
export const BULK_MAX_DOCUMENTS_PER_REQUEST = 100;
/** Most text-plus-name bytes one request carries; a single larger document is `rejected`. */
export const BULK_MAX_BYTES_PER_REQUEST = 4_000_000;
/** Most ids one delete request carries. */
export const BULK_MAX_DELETE_IDS = 50;
/** Documents per page the listing asks for: the upstream maximum, so a listing costs the fewest requests. */
export const BULK_LIST_PAGE_SIZE = 200;
/** Most pages one listing reads; a plane holding more `corpus:` documents than this many pages is listed as `truncated`. */
export const BULK_LIST_MAX_PAGES = 250;
/** Longest one listing may take before it stops and reports `truncated`. */
export const BULK_LIST_MAX_ELAPSED_MS = 120_000;
const LIST_REQUEST_TIMEOUT_MS = 15_000;

const BATCH_BASE_TIMEOUT_MS = 60_000;
const BATCH_PER_DOCUMENT_TIMEOUT_MS = 600_000;
const BATCH_MAX_TIMEOUT_MS = 14_400_000;
const POLL_INTERVAL_MS = 1_000;
const POLL_REQUEST_TIMEOUT_MS = 4_000;
const DELETE_REQUEST_TIMEOUT_MS = 8_000;
const DELETE_BUSY_RETRIES = 5;
const ERROR_DETAIL_MAX = 200;
const PARSE_TIMEOUT = "parse-timeout";
// How many reads of the track status may list a document as absent before it is `unknown-document`: the enqueue behind the insert answer runs in the background.
const ABSENT_STATUS_READS = 3;
// How long a document may stay absent from its track status before it is `unknown-document`, however busy the
// pipeline is with other work: absence is judged on the batch's own track, never on a global idle instant.
const ABSENT_GRACE_MS = 30_000;
const NO_DOCUMENT = { dataset_id: "", document_id: "" };

/**
 * The time one batch of `count` documents may take, for the insert request and
 * for the track-status wait alike: 60 s plus 10 minutes per document (a slow
 * local extraction model needs minutes per chunk), never above 4 hours.
 */
export function bulkTimeoutMs(count: number): number {
	return Math.min(BATCH_MAX_TIMEOUT_MS, BATCH_BASE_TIMEOUT_MS + BATCH_PER_DOCUMENT_TIMEOUT_MS * Math.max(0, count));
}

// `isAcceptableFileSource` (what upstream accepts as a `file_source` unchanged) is the corpus package's rule, shared with the CLI.
export { isAcceptableFileSource };

function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

function shorten(text: string): string {
	return text.replace(/\s+/g, " ").trim().slice(0, ERROR_DETAIL_MAX);
}

function defaultSleep(ms: number): Promise<void> {
	const { promise, resolve } = Promise.withResolvers<void>();
	setTimeout(resolve, ms);
	return promise;
}

function ingested(name: string, documentId: string, reason?: string): BulkDocumentOutcome {
	return { name, status: "ingested", documentId, ...(reason === undefined ? {} : { reason }) };
}

function failed(name: string, reason: string): BulkDocumentOutcome {
	return { name, status: "failed", reason };
}

interface Prepared {
	index: number;
	name: string;
	text: string;
	bytes: number;
}

interface Accepted {
	trackId: string;
	docs: Prepared[];
}

interface Slot {
	doc: Prepared;
	trackId: string;
	last: "none" | "absent" | "active";
	absentReads: number;
	absentSince?: number | undefined;
}

interface Context {
	config: LightragConfig;
	fetchImpl: FetchLike;
	sleep: (ms: number) => Promise<void>;
	now: () => number;
	signal?: AbortSignal | undefined;
}

type Outcomes = Array<BulkDocumentOutcome | undefined>;

/** Whether the caller's signal has fired. Read fresh on every call: a signal can fire during an await, so a narrowed `?.aborted` must not be reused. */
function aborted(context: Pick<Context, "signal">): boolean {
	return context.signal?.aborted === true;
}

/**
 * A client-side failure reason from `lightrag.ts` (`lightrag 409`, `lightrag
 * circuit open`, `lightrag unreachable: ...`, `parse-timeout`, ...) as one of the
 * closed bulk reasons. An aborted caller signal is always `timeout`.
 */
function closedReason(raw: string, context: Pick<Context, "signal">): string {
	if (aborted(context)) return "timeout";
	if (raw === "lightrag 409") return "conflict";
	if (/^lightrag (400|413|422)$/.test(raw) || /^lightrag (failure|failed|error)\b/.test(raw)) return "rejected";
	if (raw.startsWith("parse-failed")) {
		const detail = shorten(raw.replace(/^parse-failed:?\s*/, ""));
		return detail.length > 0 ? `pipeline-failed: ${detail}` : "pipeline-failed";
	}
	if (raw === PARSE_TIMEOUT || /timed out|timeout/i.test(raw)) return "timeout";
	return "plane-unavailable";
}

/** The request body size and count rules: split in input order, never above either limit. */
function splitRequests(docs: readonly Prepared[]): Prepared[][] {
	const groups: Prepared[][] = [];
	let current: Prepared[] = [];
	let bytes = 0;
	for (const doc of docs) {
		if (current.length > 0 && (current.length >= BULK_MAX_DOCUMENTS_PER_REQUEST || bytes + doc.bytes > BULK_MAX_BYTES_PER_REQUEST)) {
			groups.push(current);
			current = [];
			bytes = 0;
		}
		current.push(doc);
		bytes += doc.bytes;
	}
	if (current.length > 0) groups.push(current);
	return groups;
}

/**
 * One request for `docs`, appended to `accepted` when the plane takes it. A
 * same-name 409 refuses the whole request, so a multi-document request is
 * retried document by document; a 413 (the server's `MAX_TEXTS_PER_REQUEST`) is
 * retried in halves. Everything else fails the documents with a closed reason.
 */
async function submit(context: Context, docs: Prepared[], accepted: Accepted[], outcomes: Outcomes): Promise<void> {
	if (aborted(context)) {
		for (const doc of docs) outcomes[doc.index] = failed(doc.name, "timeout");
		return;
	}
	const answered = await lightragCall(context.config, context.fetchImpl, "/documents/texts", {
		method: "POST",
		json: true,
		body: JSON.stringify({ texts: docs.map((doc) => doc.text), file_sources: docs.map((doc) => doc.name) }),
		timeoutMs: bulkTimeoutMs(docs.length),
	});
	if (answered.ok) {
		const trackId = isRecord(answered.body) && typeof answered.body.track_id === "string" ? answered.body.track_id.trim() : "";
		if (trackId.length === 0) {
			for (const doc of docs) outcomes[doc.index] = failed(doc.name, "plane-unavailable");
			return;
		}
		accepted.push({ trackId, docs });
		return;
	}
	if (docs.length > 1 && !aborted(context)) {
		if (answered.reason === "lightrag 409") {
			for (const doc of docs) await submit(context, [doc], accepted, outcomes);
			return;
		}
		if (answered.reason === "lightrag 413") {
			const middle = Math.ceil(docs.length / 2);
			await submit(context, docs.slice(0, middle), accepted, outcomes);
			await submit(context, docs.slice(middle), accepted, outcomes);
			return;
		}
	}
	const reason = closedReason(answered.reason, context);
	for (const doc of docs) outcomes[doc.index] = failed(doc.name, reason);
}

type IdleReading = { kind: "idle" } | { kind: "busy" } | { kind: "failed"; reason: string };

/** One read of the pipeline state, through the helper `docs_ingest` waits with. */
async function pollIdleOnce(context: Context): Promise<IdleReading> {
	const polled = await pollParseStatus(context.config, NO_DOCUMENT, context.fetchImpl, {
		maxPolls: 1,
		timeoutMs: POLL_REQUEST_TIMEOUT_MS,
		sleep: context.sleep,
	});
	if (polled.ok) return { kind: "idle" };
	if (polled.reason === PARSE_TIMEOUT) return { kind: "busy" };
	return { kind: "failed", reason: closedReason(polled.reason, context) };
}

/** Wait until the pipeline is idle, for at most {@link bulkTimeoutMs} of `count` documents. */
async function waitIdle(context: Context, count: number): Promise<{ ok: true } | { ok: false; reason: string }> {
	const budgetMs = bulkTimeoutMs(count);
	const started = context.now();
	for (;;) {
		const reading = await pollIdleOnce(context);
		if (reading.kind === "idle") return { ok: true };
		if (reading.kind === "failed") return { ok: false, reason: reading.reason };
		if (context.now() - started >= budgetMs) return { ok: false, reason: "timeout" };
		await context.sleep(POLL_INTERVAL_MS);
	}
}

/** One document `GET /documents/track_status/{track_id}` lists, with what duplicate detection added. */
interface TrackedDocument {
	id: string;
	status: string;
	filePath: string;
	errorMsg: string;
	duplicate?: { kind: string; originalId?: string; originalStatus?: string };
}

const SUMMARY_DUPLICATE = /^\[DUPLICATE:([a-z_]+)\](?: Original document: (\S+))?/;
const ERROR_ORIGINAL = /Original doc_id: ([^,\s]+), Status: (\S+)/;

/** The duplicate facts of one status record: its metadata first, the summary and error text as fallback. */
function duplicateOf(entry: Record<string, unknown>, summary: string, errorMsg: string): TrackedDocument["duplicate"] {
	const metadata = isRecord(entry.metadata) ? entry.metadata : undefined;
	const fromSummary = SUMMARY_DUPLICATE.exec(summary);
	if (metadata?.is_duplicate !== true && fromSummary === null) return undefined;
	const fromError = ERROR_ORIGINAL.exec(errorMsg);
	const metaKind = typeof metadata?.duplicate_kind === "string" ? metadata.duplicate_kind : undefined;
	const metaOriginal = typeof metadata?.original_doc_id === "string" && metadata.original_doc_id.length > 0 ? metadata.original_doc_id : undefined;
	const originalId = metaOriginal ?? fromSummary?.[2] ?? fromError?.[1];
	const originalStatus = fromError?.[2]?.toLowerCase();
	return {
		kind: metaKind ?? fromSummary?.[1] ?? "unknown",
		...(originalId === undefined ? {} : { originalId }),
		...(originalStatus === undefined ? {} : { originalStatus }),
	};
}

function readTracked(body: unknown): TrackedDocument[] | null {
	if (!isRecord(body) || !Array.isArray(body.documents)) return null;
	const tracked: TrackedDocument[] = [];
	for (const entry of body.documents as unknown[]) {
		if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.file_path !== "string") continue;
		const errorMsg = typeof entry.error_msg === "string" ? entry.error_msg : "";
		const summary = typeof entry.content_summary === "string" ? entry.content_summary : "";
		const duplicate = duplicateOf(entry, summary, errorMsg);
		tracked.push({
			id: entry.id,
			status: typeof entry.status === "string" ? entry.status.toLowerCase() : "",
			filePath: entry.file_path,
			errorMsg,
			...(duplicate === undefined ? {} : { duplicate }),
		});
	}
	return tracked;
}

/**
 * The outcome one tracked document settles a slot with, or `undefined` while the
 * plane is still working on it. A failed `content_hash` duplicate is the same
 * text already stored under another name: `ingested` with the original's id.
 * `failedPlaneIds` collects the ids of documents that failed in the pipeline so
 * a duplicate that points at one of them is not reported as ingested.
 */
function settleEntry(name: string, entry: TrackedDocument, failedPlaneIds: Set<string>): BulkDocumentOutcome | undefined {
	if (entry.status === "processed") return ingested(name, entry.id);
	if (entry.status !== "failed") return undefined;
	const duplicate = entry.duplicate;
	if (duplicate === undefined) {
		failedPlaneIds.add(entry.id);
		const detail = shorten(entry.errorMsg);
		return failed(name, detail.length > 0 ? `pipeline-failed: ${detail}` : "pipeline-failed");
	}
	if (duplicate.kind !== "content_hash") return failed(name, "conflict");
	if (duplicate.originalId === undefined || duplicate.originalStatus === "failed") return failed(name, "duplicate-content");
	return ingested(name, duplicate.originalId, "duplicate-content");
}

/** Read each accepted request's track status once and settle what it lists; returns the slots still open. */
async function readStatuses(context: Context, pending: readonly Slot[], outcomes: Outcomes, failedPlaneIds: Set<string>): Promise<Slot[]> {
	const byTrack = new Map<string, Slot[]>();
	for (const slot of pending) byTrack.set(slot.trackId, [...(byTrack.get(slot.trackId) ?? []), slot]);
	const open: Slot[] = [];
	for (const [trackId, slots] of byTrack) {
		const answered = await lightragCall(context.config, context.fetchImpl, `/documents/track_status/${encodeURIComponent(trackId)}`, {
			method: "GET",
			timeoutMs: POLL_REQUEST_TIMEOUT_MS,
		});
		const tracked = answered.ok ? readTracked(answered.body) : null;
		if (tracked === null) {
			const reason = answered.ok ? "plane-unavailable" : closedReason(answered.reason, context);
			for (const slot of slots) outcomes[slot.doc.index] = failed(slot.doc.name, reason);
			continue;
		}
		for (const slot of slots) {
			const entries = tracked.filter((entry) => entry.filePath === slot.doc.name);
			const entry = entries.find((candidate) => candidate.status === "processed") ?? entries[0];
			if (entry === undefined) {
				open.push({ ...slot, last: "absent", absentReads: slot.absentReads + 1, absentSince: slot.absentSince ?? context.now() });
				continue;
			}
			const settled = settleEntry(slot.doc.name, entry, failedPlaneIds);
			if (settled === undefined) open.push({ ...slot, last: "active", absentReads: 0, absentSince: undefined });
			else outcomes[slot.doc.index] = settled;
		}
	}
	return open;
}

/**
 * The wait of a batch: poll each accepted request's own track status until
 * every document settles. The global pipeline state is never consulted — the
 * pipeline may stay busy with unrelated work for the whole wait without
 * starving this batch. A document the track status never lists, across
 * {@link ABSENT_STATUS_READS} reads spanning {@link ABSENT_GRACE_MS}, was
 * never enqueued: `unknown-document`. Anything else still open when the
 * batch budget is spent is `timeout`: a stuck batch fails loudly in bounded
 * time, never hangs.
 */
async function settleAll(context: Context, groups: readonly Accepted[], outcomes: Outcomes, failedPlaneIds: Set<string>): Promise<void> {
	let pending: Slot[] = groups.flatMap((group) => group.docs.map((doc): Slot => ({ doc, trackId: group.trackId, last: "none", absentReads: 0 })));
	const budgetMs = bulkTimeoutMs(pending.length);
	const started = context.now();
	while (pending.length > 0) {
		if (aborted(context)) {
			for (const slot of pending) outcomes[slot.doc.index] = failed(slot.doc.name, "timeout");
			return;
		}
		pending = await readStatuses(context, pending, outcomes, failedPlaneIds);
		const now = context.now();
		pending = pending.filter((slot) => {
			if (slot.last === "absent" && slot.absentReads >= ABSENT_STATUS_READS && slot.absentSince !== undefined && now - slot.absentSince >= ABSENT_GRACE_MS) {
				outcomes[slot.doc.index] = failed(slot.doc.name, "unknown-document");
				return false;
			}
			return true;
		});
		if (pending.length === 0) return;
		if (now - started >= budgetMs) {
			for (const slot of pending) outcomes[slot.doc.index] = failed(slot.doc.name, "timeout");
			return;
		}
		await context.sleep(POLL_INTERVAL_MS);
	}
}

/** A fetch that also aborts when the caller's signal does. */
function withSignal(base: FetchLike, signal: AbortSignal | undefined): FetchLike {
	if (signal === undefined) return base;
	return (input, init) => base(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, signal]) : signal });
}

/**
 * Delete one request's ids. The route answers `deletion_started` without
 * looking the ids up and the background job skips an id it does not hold, so an
 * unknown id counts as deleted (deleting twice is a no-op). A `busy` answer (a
 * writer holds the pipeline) waits for idle and retries a bounded number of
 * times. The deletion itself runs in the background and holds the destructive
 * slot, which would answer the next insert with a 409; the pipeline is waited on to idle before this returns, and a wait
 * that fails (timeout, failed poll, fenced plane) makes the ids `failed`, never `deleted`: the deletion is unconfirmed.
 */
async function deleteRequest(context: Context, ids: string[]): Promise<{ deleted: true } | { deleted: false; reason: string }> {
	for (let attempt = 0; attempt <= DELETE_BUSY_RETRIES; attempt += 1) {
		const answered = await deleteLightragDocuments(context.config, "", ids, context.fetchImpl, DELETE_REQUEST_TIMEOUT_MS);
		if (answered.ok) {
			// `deletion_started` is only the route's acknowledgement; an idle pipeline is the confirmation.
			const idle = await waitIdle(context, ids.length);
			return idle.ok ? { deleted: true } : { deleted: false, reason: idle.reason };
		}
		if (answered.retryable !== true) {
			return { deleted: false, reason: answered.reason.includes("not_allowed") ? "rejected" : closedReason(answered.reason, context) };
		}
		if (attempt === DELETE_BUSY_RETRIES) break;
		const idle = await waitIdle(context, ids.length);
		if (!idle.ok) return { deleted: false, reason: idle.reason };
	}
	return { deleted: false, reason: "plane-unavailable" };
}

/**
 * Lists the `corpus:`-named documents the plane holds, read-only: `POST /documents/paginated`, pages of
 * {@link BULK_LIST_PAGE_SIZE} sorted by id, until `pagination.has_next` is false. A page that fails fails the whole listing
 * (a partial read says nothing about what is absent). The read is bounded by page count and by elapsed time; when either
 * bound ends it, or an entry on a page could not be read, the listing is `truncated` and a caller must not conclude that a
 * document is missing from it. A document whose name does not start with `corpus:` is dropped here, so no caller sees it.
 */
async function listCorpusDocuments(context: Context): Promise<PlaneListing> {
	const documents: PlaneListedDocument[] = [];
	const otherDocumentIds: string[] = [];
	const started = context.now();
	let unreadable = false;
	for (let page = 1; page <= BULK_LIST_MAX_PAGES; page += 1) {
		if (aborted(context)) return { ok: false, reason: "timeout" };
		const answered = await lightragCall(context.config, context.fetchImpl, "/documents/paginated", {
			method: "POST",
			json: true,
			body: JSON.stringify({ page, page_size: BULK_LIST_PAGE_SIZE, sort_field: "id", sort_direction: "asc" }),
			timeoutMs: LIST_REQUEST_TIMEOUT_MS,
		});
		if (!answered.ok) return { ok: false, reason: closedReason(answered.reason, context) };
		const body = answered.body;
		if (!isRecord(body) || !Array.isArray(body.documents) || !isRecord(body.pagination)) return { ok: false, reason: "plane-unavailable" };
		for (const entry of body.documents as unknown[]) {
			if (!isRecord(entry) || typeof entry.id !== "string" || typeof entry.file_path !== "string" || entry.id.length === 0) {
				unreadable = true;
			} else if (entry.file_path.startsWith(CORPUS_NAME_PREFIX)) {
				documents.push({ id: entry.id, name: entry.file_path });
			} else {
				otherDocumentIds.push(entry.id);
			}
		}
		if (body.pagination.has_next !== true) return { ok: true, documents, otherDocumentIds, truncated: unreadable };
		if (context.now() - started >= BULK_LIST_MAX_ELAPSED_MS) return { ok: true, documents, otherDocumentIds, truncated: true };
	}
	return { ok: true, documents, otherDocumentIds, truncated: true };
}

interface IdPage {
	ids: string[];
	/** Each id's lower-cased document status, in the order of `ids`; empty when the entry names none. */
	statuses: string[];
	totalPages: number;
	totalCount: number;
}

/** One id-sorted page. Null is a failed read: the caller must not treat that as absence. */
async function idPage(context: Context, page: number): Promise<IdPage | null> {
	if (aborted(context)) return null;
	const answered = await lightragCall(context.config, context.fetchImpl, "/documents/paginated", {
		method: "POST",
		json: true,
		body: JSON.stringify({ page, page_size: BULK_LIST_PAGE_SIZE, sort_field: "id", sort_direction: "asc" }),
		timeoutMs: LIST_REQUEST_TIMEOUT_MS,
	});
	if (!answered.ok || !isRecord(answered.body) || !Array.isArray(answered.body.documents) || !isRecord(answered.body.pagination)) return null;
	const ids: string[] = [];
	const statuses: string[] = [];
	for (const entry of answered.body.documents as unknown[]) {
		if (!isRecord(entry) || typeof entry.id !== "string" || entry.id.length === 0) continue;
		ids.push(entry.id);
		statuses.push(typeof entry.status === "string" ? entry.status.toLowerCase() : "");
	}
	const totalPages = typeof answered.body.pagination.total_pages === "number" ? answered.body.pagination.total_pages : 0;
	const totalCount = typeof answered.body.pagination.total_count === "number" ? answered.body.pagination.total_count : -1;
	if (!Number.isInteger(totalPages) || totalPages < 0 || !Number.isInteger(totalCount) || totalCount < 0) return null;
	return { ids, statuses, totalPages, totalCount };
}

function brackets(page: IdPage, id: string): boolean {
	const first = page.ids[0];
	const last = page.ids[page.ids.length - 1];
	if (first === undefined || last === undefined) return page.totalCount === 0;
	return id < first || id > last || (id > first && id < last && !page.ids.includes(id));
}

/**
 * A point check for one id. The page that should hold it is read twice; a count that moved, or a read that failed, is
 * `unknown` rather than absence. Reaching the last page of a full listing is not this check.
 */
async function lookupDocumentId(context: Context, id: string): Promise<{ status: string } | "absent" | "unknown"> {
	const wanted = id.trim();
	if (wanted.length === 0) return "unknown";
	const first = await idPage(context, 1);
	if (first === null) return "unknown";
	const found = (page: IdPage): { status: string } | null => {
		const at = page.ids.indexOf(wanted);
		return at === -1 ? null : { status: page.statuses[at] ?? "" };
	};
	const onFirst = found(first);
	if (onFirst !== null) return onFirst;
	if (first.totalCount === 0) return "absent";
	let lo = 1;
	let hi = Math.max(1, first.totalPages);
	let home = 1;
	while (lo <= hi) {
		const mid = Math.floor((lo + hi) / 2);
		const page = mid === 1 ? first : await idPage(context, mid);
		if (page === null || page.totalCount !== first.totalCount) return "unknown";
		const held = found(page);
		if (held !== null) return held;
		const start = page.ids[0];
		const end = page.ids[page.ids.length - 1];
		if (start === undefined || end === undefined) return "unknown";
		home = mid;
		if (wanted < start) hi = mid - 1;
		else if (wanted > end) lo = mid + 1;
		else return "absent";
	}
	const again = home === 1 ? first : await idPage(context, home);
	if (again === null || again.totalCount !== first.totalCount) return "unknown";
	const held = found(again);
	if (held !== null) return held;
	return brackets(again, wanted) ? "absent" : "unknown";
}

/**
 * The lower-cased status of one document id (`processed`, `failed`, `processing`, ...), found as `lookupDocument` finds
 * it, or `absent` or `unknown`. LightRAG has no read of one document by id.
 */
export async function lightragDocumentStatus(
	config: LightragConfig,
	id: string,
	deps: { fetch?: FetchLike; sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): Promise<string> {
	const found = await lookupDocumentId({ config, fetchImpl: deps.fetch ?? fetch, sleep: deps.sleep ?? defaultSleep, now: deps.now ?? Date.now }, id);
	return typeof found === "string" ? found : found.status;
}

export function createLightragBulkPlane(
	config: LightragConfig,
	deps: { fetch?: FetchLike; sleep?: (ms: number) => Promise<void>; now?: () => number } = {},
): LightragBulkPlane {
	const baseFetch: FetchLike = deps.fetch ?? fetch;
	const sleep = deps.sleep ?? defaultSleep;
	const now = deps.now ?? Date.now;

	return {
		async insertBatch(docs, options = {}) {
			const context: Context = { config, fetchImpl: withSignal(baseFetch, options.signal), sleep, now, signal: options.signal };
			const outcomes: Outcomes = Array.from({ length: docs.length }, (): BulkDocumentOutcome | undefined => undefined);
			const prepared: Prepared[] = [];
			const seen = new Set<string>();
			docs.forEach((doc, index) => {
				const text = doc.text.trim();
				const bytes = Buffer.byteLength(text) + Buffer.byteLength(doc.name);
				if (!isAcceptableFileSource(doc.name) || text.length === 0 || bytes > BULK_MAX_BYTES_PER_REQUEST) {
					outcomes[index] = failed(doc.name, "rejected");
				} else if (seen.has(doc.name)) {
					// The route requires unique names in one request; the later one is the clash.
					outcomes[index] = failed(doc.name, "conflict");
				} else {
					seen.add(doc.name);
					prepared.push({ index, name: doc.name, text, bytes });
				}
			});

			const accepted: Accepted[] = [];
			for (const group of splitRequests(prepared)) await submit(context, group, accepted, outcomes);

			const failedPlaneIds = new Set<string>();
			if (accepted.length > 0) await settleAll(context, accepted, outcomes, failedPlaneIds);

			// A duplicate whose original failed in this batch has no plane document behind it.
			return outcomes.map((outcome, index): BulkDocumentOutcome => {
				const name = docs[index]?.name ?? "";
				if (outcome === undefined) return failed(name, "plane-unavailable");
				if (outcome.status === "ingested" && outcome.reason === "duplicate-content" && outcome.documentId !== undefined && failedPlaneIds.has(outcome.documentId)) {
					return failed(name, "pipeline-failed");
				}
				return outcome;
			});
		},

		async listDocuments(options = {}) {
			return listCorpusDocuments({ config, fetchImpl: withSignal(baseFetch, options.signal), sleep, now, signal: options.signal });
		},

		async lookupDocument(id, options = {}) {
			const found = await lookupDocumentId({ config, fetchImpl: withSignal(baseFetch, options.signal), sleep, now, signal: options.signal }, id);
			return typeof found === "string" ? found : "present";
		},

		async deleteDocuments(ids) {
			const context: Context = { config, fetchImpl: baseFetch, sleep, now };
			const deleted: string[] = [];
			const failures: Array<{ id: string; reason: string }> = [];
			const unique: string[] = [];
			const seen = new Set<string>();
			for (const raw of ids) {
				const id = raw.trim();
				if (id.length === 0) failures.push({ id: raw, reason: "rejected" });
				else if (!seen.has(id)) {
					seen.add(id);
					unique.push(id);
				}
			}
			for (let start = 0; start < unique.length; start += BULK_MAX_DELETE_IDS) {
				const chunk = unique.slice(start, start + BULK_MAX_DELETE_IDS);
				const result = await deleteRequest(context, chunk);
				if (result.deleted) deleted.push(...chunk);
				else for (const id of chunk) failures.push({ id, reason: result.reason });
			}
			return { deleted, failed: failures };
		},
	};
}
