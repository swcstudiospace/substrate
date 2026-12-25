/**
 * Phase 100 (F1): cache-aside STATE ingest into LightRAG with last-good fallback.
 *
 * One STATE/SUMMARY document goes through the existing LightRAG client
 * (`uploadDocument` → `resolveDocumentIds` → `scanDocuments` + `pollParseStatus`;
 * a 409 same-name conflict deletes the document stored under this same name,
 * never another page's, waits for the pipeline and uploads once more — the
 * delete-first path the client already owns, not a new route). A busy pipeline
 * is retried on a bounded back-off, and a failure that only says "busy" is
 * marked so the caller sends the page again later. Success records `last_good_state_reflect` plus a freshness
 * timestamp; failure keeps last-good, stamps `last_attempt` with the reason
 * (never a secret), and returns `{ ok: false, reason, last_good }` — it never
 * throws into an agent turn and never fails silently.
 *
 * The shared `docs_ingest` plane contract is untouched (Phase 102/F3 reuses
 * this same path). Storage is injected (`StateIngestStore`) so tests run fake;
 * `fileStateIngestStore` is the file-backed store over `.lightrag_ingest_state.json`.
 */
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { LightragConfig } from "./config.ts";
import {
	deleteDocuments,
	documentName,
	findDocumentIdByName,
	LIGHTRAG_SAME_NAME_CONFLICT,
	pollParseStatus,
	resolveDocumentIds,
	scanDocuments,
	uploadDocument,
	type FetchLike,
} from "./planes/lightrag.ts";
import { redact } from "./redact.ts";
import { validateT0Provenance, type T0Provenance } from "./t0-provenance.ts";

/**
 * The document name one page's reflect copy is stored under: its own per page, so two phases' SUMMARY files or the
 * docs ingest's copy never collide. The flattened key alone is not an identity (`a/b` and `a__b` read the same), so a
 * digest of the key follows it.
 */
export function stateReflectDocumentName(pageKey: string): string {
	const digest = createHash("sha256").update(pageKey).digest("hex").slice(0, 16);
	return `state-reflect:${documentName(pageKey)}:${digest}`;
}

/** The last successfully ingested STATE reflection. */
export interface LastGoodStateReflect {
	track_id: string;
	doc_ids: string[];
	/** ISO instant of the successful ingest. */
	ingested_at: string;
	commit: string;
	graph_id: string;
	phase: string;
}

/** The durable ingest file: last-good plus the freshness timestamp of the latest attempt. */
export interface StateIngestFile {
	last_good_state_reflect: LastGoodStateReflect | null;
	last_attempt: { at: string; ok: boolean; reason: string | null } | null;
}

/** The document one reflect ingest stores: lineage plus T0 provenance (kind `context`). */
export interface StateReflectDocument {
	/** The LightRAG document name (repo path flattened, e.g. `STATE.md` namespaced per caller). */
	name: string;
	content: string;
	source_url: string;
	commit: string;
	graph_id: string;
	phase: string;
	provenance: T0Provenance;
}

export type StateIngestOutcome =
	| { ok: true; track_id: string; doc_ids: string[] }
	/** `busy`: the pipeline stayed busy past the bounded waits, so the same document is worth sending again. */
	| { ok: false; reason: string; last_good: LastGoodStateReflect | null; busy?: true };

/** Injected durability: load is fail-open (missing/corrupt reads as empty). */
export interface StateIngestStore {
	load(): Promise<StateIngestFile>;
	save(file: StateIngestFile): Promise<void>;
}

export function emptyStateIngestFile(): StateIngestFile {
	return { last_good_state_reflect: null, last_attempt: null };
}

function isStateIngestFile(value: unknown): value is StateIngestFile {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
	const record = value as Record<string, unknown>;
	const good = record["last_good_state_reflect"];
	const attempt = record["last_attempt"];
	if (good !== null && (typeof good !== "object" || Array.isArray(good))) return false;
	if (attempt !== null && (typeof attempt !== "object" || Array.isArray(attempt))) return false;
	return true;
}

/**
 * The file-backed store over `.lightrag_ingest_state.json`. `load` never
 * throws (a missing or corrupt file reads as empty, so a fresh checkout
 * ingests everything); `save` creates parent directories. Never carries secrets.
 */
export function fileStateIngestStore(path: string): StateIngestStore {
	return {
		async load(): Promise<StateIngestFile> {
			try {
				const raw = await readFile(path, "utf8");
				const parsed: unknown = JSON.parse(raw);
				return isStateIngestFile(parsed) ? parsed : emptyStateIngestFile();
			} catch {
				return emptyStateIngestFile();
			}
		},
		async save(file: StateIngestFile): Promise<void> {
			await mkdir(dirname(path), { recursive: true });
			await writeFile(path, `${JSON.stringify(file, null, 2)}\n`, "utf8");
		},
	};
}

/** How long one wait on the pipeline (a delete, the track ids, the parse) may last: about half a minute. */
const PIPELINE_WAIT_POLLS = 30;
const PIPELINE_WAIT_INTERVAL_MS = 1000;
/** The waits before each further attempt while a 409 or a busy delete refuses the document: about half a minute in all. */
const BUSY_BACKOFF_MS: readonly number[] = [1000, 2000, 4000, 8000, 16000];

export interface StateIngestOptions {
	timeoutMs?: number;
	maxTrackPolls?: number;
	/** Injected so tests never really wait. */
	sleep?: (ms: number) => Promise<void>;
	/** Injected clock so tests pin the freshness timestamp. */
	nowMs?: () => number;
}

function cleanReason(reason: string): string {
	return redact(reason).slice(0, 300);
}

/**
 * Ingest one STATE/SUMMARY document cache-aside. Order: T0 provenance first
 * (fail-closed: no upload without it), upload, 409 → delete this name's document
 * and upload again (bounded back-off while the pipeline is busy), resolve doc ids, scan + poll. Every exit stamps
 * `last_attempt`; only a full pass replaces last-good. Never throws.
 */
export async function ingestStateReflectDocument(
	config: LightragConfig,
	doc: StateReflectDocument,
	fetchImpl: FetchLike,
	store: StateIngestStore,
	opts: StateIngestOptions = {},
): Promise<StateIngestOutcome> {
	const nowMs = opts.nowMs ?? Date.now;
	const stamp = (): string => new Date(nowMs()).toISOString();
	const sleep = opts.sleep ?? ((ms: number) => Bun.sleep(ms));
	const wait = { maxPolls: PIPELINE_WAIT_POLLS, intervalMs: PIPELINE_WAIT_INTERVAL_MS, sleep };
	const fail = async (reason: string, busy = false): Promise<StateIngestOutcome> => {
		const file = await store.load().catch(() => emptyStateIngestFile());
		const next: StateIngestFile = { ...file, last_attempt: { at: stamp(), ok: false, reason: cleanReason(reason) } };
		await store.save(next).catch(() => {});
		return { ok: false, reason: cleanReason(reason), last_good: file.last_good_state_reflect, ...(busy ? { busy: true as const } : {}) };
	};
	try {
		const proven = validateT0Provenance("context", doc.provenance);
		if (!proven.ok) return fail(`state-ingest refused: ${proven.reason}`);
		if (doc.name.trim().length === 0 || doc.content.trim().length === 0) {
			return fail("state-ingest refused: document needs a non-blank name and content");
		}
		const timeoutMs = opts.timeoutMs ?? 8000;
		const upload = () =>
			uploadDocument(
				config,
				{ name: doc.name, content: doc.content, metadata: { source_url: doc.source_url, commit: doc.commit, heading_path: "" } },
				fetchImpl,
				timeoutMs,
			);
		let uploaded = await upload();
		// A 409 is either a same-name document (delete it) or a pipeline too busy to take the upload (nothing listed).
		for (let attempt = 0; !uploaded.ok && uploaded.conflict === true; attempt += 1) {
			// Only the document under this name may go: the last-good ids can belong to a different page.
			const found = await findDocumentIdByName(config, doc.name, fetchImpl, timeoutMs);
			if (!found.ok) return fail(`state-ingest 409 lookup failed: ${found.reason}`);
			let blocked: string | null = null;
			if (found.id === null) {
				blocked = `state-ingest: ${LIGHTRAG_SAME_NAME_CONFLICT}, but no document is listed under this name`;
				// Only a busy pipeline is worth waiting out: an idle one that refuses a second upload will keep refusing it.
				if (attempt > 0) {
					const pipeline = await pollParseStatus(config, { dataset_id: "", document_id: "" }, fetchImpl, { ...wait, maxPolls: 1 });
					if (pipeline.ok || pipeline.reason !== "parse-timeout") return fail(blocked);
				}
			} else {
				const removed = await deleteDocuments(config, "", [found.id], fetchImpl, timeoutMs);
				if (removed.ok) {
					// The delete runs in the pipeline, and an upload before it finishes would 409 again.
					const idle = await pollParseStatus(config, { dataset_id: "", document_id: found.id }, fetchImpl, wait);
					if (!idle.ok) return fail(`state-ingest delete wait failed: ${idle.reason}`, idle.reason === "parse-timeout");
				} else {
					blocked = `state-ingest 409 delete-first failed: ${removed.reason}`;
					if (removed.retryable !== true) return fail(blocked);
				}
			}
			const backoff = BUSY_BACKOFF_MS[attempt];
			if (backoff === undefined) return fail(blocked ?? `state-ingest upload failed: ${uploaded.reason}`, true);
			// The first upload after a finished delete needs no wait; anything else is the pipeline being busy.
			if (blocked !== null || attempt > 0) await sleep(backoff);
			uploaded = await upload();
		}
		if (!uploaded.ok) return fail(`state-ingest upload failed: ${uploaded.reason}`);
		const tracked = await resolveDocumentIds(config, uploaded.track_id, fetchImpl, { ...wait, maxPolls: opts.maxTrackPolls ?? PIPELINE_WAIT_POLLS });
		if (!tracked.ok) return fail(`state-ingest track_status failed: ${tracked.reason}`, tracked.reason.endsWith("no documents"));
		const scanned = await scanDocuments(config, fetchImpl, timeoutMs);
		if (!scanned.ok) return fail(`state-ingest scan failed: ${scanned.reason}`);
		const parsed = await pollParseStatus(config, { dataset_id: "", document_id: tracked.ids[0] ?? "" }, fetchImpl, wait);
		if (!parsed.ok) return fail(`state-ingest parse failed: ${parsed.reason}`, parsed.reason === "parse-timeout");
		const last_good: LastGoodStateReflect = {
			track_id: uploaded.track_id,
			doc_ids: tracked.ids,
			ingested_at: stamp(),
			commit: doc.commit,
			graph_id: doc.graph_id,
			phase: doc.phase,
		};
		await store.save({ last_good_state_reflect: last_good, last_attempt: { at: stamp(), ok: true, reason: null } }).catch(() => {});
		return { ok: true, track_id: uploaded.track_id, doc_ids: tracked.ids };
	} catch (cause) {
		return fail(`state-ingest failed: ${cause instanceof Error ? cause.message : String(cause).slice(0, 120)}`);
	}
}
