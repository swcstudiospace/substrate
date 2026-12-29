/**
 * Guards for what the corpus routes accept: every field of a request body is narrowed here, and the first thing wrong refuses
 * the whole request with a closed reason instead of being guessed at. Pure: no I/O, no clock.
 *
 * The per-request bounds both sides share come from `@substrate/corpus`; the limits only the server needs live here.
 */
import {
	CORPUS_PROTOCOL,
	CORPUS_SOURCES,
	MAX_COVERAGE_PAIRS,
	MAX_INGEST_DOCUMENTS,
	MAX_INGEST_TOMBSTONES,
	MAX_NEARDUP_ITEMS,
	MAX_NEARDUP_PAIRS,
	MAX_NEARDUP_TEXT_CHARS,
	MAX_NEARDUP_THRESHOLD,
	MAX_PLAN_ENTRIES,
	MIN_NEARDUP_THRESHOLD,
	SKIP_REASONS,
	type SkipReason,
	hasControlCharacter,
	isCorpusSource,
	isDocKind,
	isDocTier,
	isSha256Hex,
	isValidPath,
	isValidRepo,
	type CorpusCoverage,
	type CorpusDocument,
	type CorpusEntry,
	type CorpusIngestRequest,
	type CorpusNeardupRequest,
	type CorpusPlanRequest,
	type CorpusReconcileRequest,
	type CorpusScope,
	type NeardupItem,
} from "@substrate/corpus";

const MAX_COMMIT_LENGTH = 100;
/** The `bytes` column is a Postgres integer. */
const MAX_ENTRY_BYTES = 2_147_483_647;

/** Why a whole request is refused. Closed: the CLI prints these and the tests pin them. */
export const REQUEST_REFUSALS = [
	"bad-request",
	"bad-protocol",
	"too-many-entries",
	"too-many-documents",
	"too-many-tombstones",
	"empty-request",
	"bad-scope",
	"bad-repo",
	"bad-path",
	"bad-kind",
	"bad-tier",
	"bad-sha256",
	"bad-bytes",
	"bad-source",
	"bad-commit",
	"bad-body",
	"too-many-items",
	"bad-text",
	"text-too-long",
	"bad-threshold",
	"bad-max-pairs",
	"duplicate-entry",
] as const;
export type RequestRefusal = (typeof REQUEST_REFUSALS)[number];

export type Parsed<T> = { ok: true; value: T } | { ok: false; reason: RequestRefusal; detail?: string | undefined };

function refuse(reason: RequestRefusal, detail?: string): { ok: false; reason: RequestRefusal; detail?: string | undefined } {
	return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail };
}

/** The one object guard the corpus module uses; fields stay `unknown` and the parsers narrow them. */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** One entry, narrowed field by field. `bytes` is the size of the raw file the sha256 describes. */
export function parseEntry(raw: unknown): Parsed<CorpusEntry> {
	if (!isRecord(raw)) return refuse("bad-request", "an entry must be an object");
	const { repo, path, kind, tier, sha256, bytes, source, commit, supersededBy } = raw;
	if (typeof repo !== "string" || !isValidRepo(repo)) return refuse("bad-repo", typeof repo === "string" ? repo.slice(0, 80) : undefined);
	if (typeof path !== "string" || !isValidPath(path)) return refuse("bad-path", `${repo}: ${typeof path === "string" ? path.slice(0, 80) : "not a string"}`);
	if (!isDocKind(kind)) return refuse("bad-kind", `${repo}:${path}`);
	if (!isDocTier(tier)) return refuse("bad-tier", `${repo}:${path}`);
	if (!isSha256Hex(sha256)) return refuse("bad-sha256", `${repo}:${path}`);
	if (typeof bytes !== "number" || !Number.isInteger(bytes) || bytes < 0 || bytes > MAX_ENTRY_BYTES) return refuse("bad-bytes", `${repo}:${path}`);
	if (!isCorpusSource(source)) return refuse("bad-source", `${repo}:${path}`);
	if (commit !== undefined && typeof commit !== "string") return refuse("bad-commit", `${repo}:${path}`);
	if (typeof commit === "string" && (commit.length === 0 || commit.length > MAX_COMMIT_LENGTH || hasControlCharacter(commit))) return refuse("bad-commit", `${repo}:${path}`);
	// The marker is advisory: a value that is not a valid repo-relative path is dropped, so one odd front-matter line never refuses a request.
	const marker = typeof supersededBy === "string" && isValidPath(supersededBy) ? supersededBy : undefined;
	return { ok: true, value: { repo, path, kind, tier, sha256, bytes, source, ...(typeof commit === "string" ? { commit } : {}), ...(marker === undefined ? {} : { supersededBy: marker }) } };
}

/**
 * The plan's scope: `maxTier` and a `coverage` array of at most {@link MAX_COVERAGE_PAIRS} `{repo, source}` pairs, each repo
 * well formed and each source known, de-duplicated. An empty coverage is valid: a scan with no complete read still has entries
 * worth planning, and it simply tombstones nothing.
 */
export function parseScope(raw: unknown): Parsed<CorpusScope> {
	if (!isRecord(raw)) return refuse("bad-scope", "scope must be an object");
	const { coverage, maxTier } = raw;
	if (!Array.isArray(coverage) || !isDocTier(maxTier)) return refuse("bad-scope", "scope needs coverage and maxTier");
	if (coverage.length > MAX_COVERAGE_PAIRS) return refuse("bad-scope", `at most ${MAX_COVERAGE_PAIRS} coverage pairs`);
	const pairs = new Map<string, CorpusCoverage>();
	for (const item of coverage) {
		if (!isRecord(item)) return refuse("bad-scope", "a coverage pair must be an object");
		const { repo, source } = item;
		if (typeof repo !== "string" || !isValidRepo(repo)) return refuse("bad-repo", typeof repo === "string" ? repo.slice(0, 80) : undefined);
		if (!isCorpusSource(source)) return refuse("bad-source", `coverage source must be one of ${CORPUS_SOURCES.join(", ")}`);
		pairs.set(`${repo}\n${source}`, { repo, source });
	}
	return { ok: true, value: { coverage: [...pairs.values()], maxTier } };
}

function keyOf(entry: Pick<CorpusEntry, "repo" | "path">): string {
	return `${entry.repo}\n${entry.path}`;
}

/** `POST /corpus/plan`: the protocol version, at most {@link MAX_PLAN_ENTRIES} well-formed entries with unique keys, and a scope (its coverage may be empty). */
export function parsePlanRequest(raw: unknown): Parsed<CorpusPlanRequest> {
	if (!isRecord(raw)) return refuse("bad-request", "the body must be a JSON object");
	if (raw.protocol !== CORPUS_PROTOCOL) return refuse("bad-protocol", `this server speaks protocol ${CORPUS_PROTOCOL}`);
	if (!Array.isArray(raw.entries)) return refuse("bad-request", "entries must be an array");
	if (raw.entries.length > MAX_PLAN_ENTRIES) return refuse("too-many-entries", `at most ${MAX_PLAN_ENTRIES}`);
	const scope = parseScope(raw.scope);
	if (!scope.ok) return scope;
	const seen = new Set<string>();
	const entries: CorpusEntry[] = [];
	for (const item of raw.entries) {
		const entry = parseEntry(item);
		if (!entry.ok) return entry;
		const key = keyOf(entry.value);
		if (seen.has(key)) return refuse("duplicate-entry", `${entry.value.repo}:${entry.value.path}`);
		seen.add(key);
		entries.push(entry.value);
	}
	const skipped = parseSkipped(raw.skipped);
	if (!skipped.ok) return skipped;
	return { ok: true, value: { protocol: CORPUS_PROTOCOL, entries, scope: scope.value, ...(skipped.value === undefined ? {} : { skipped: skipped.value }) } };
}

function parseSkipped(raw: unknown): Parsed<CorpusPlanRequest["skipped"]> {
	if (raw === undefined) return { ok: true, value: undefined };
	if (!Array.isArray(raw) || raw.length > MAX_PLAN_ENTRIES) return refuse("bad-request", `skipped must be an array of at most ${MAX_PLAN_ENTRIES}`);
	const skipped: NonNullable<CorpusPlanRequest["skipped"]> = [];
	for (const item of raw) {
		if (!isRecord(item)) return refuse("bad-request", "a skipped path must be an object");
		const { repo, path, reason } = item;
		if (typeof repo !== "string" || !isValidRepo(repo)) return refuse("bad-repo");
		if (typeof path !== "string" || !isValidPath(path)) return refuse("bad-path");
		if (!SKIP_REASONS.includes(reason as SkipReason)) return refuse("bad-request", "unknown skip reason");
		skipped.push({ repo, path, reason: reason as SkipReason });
	}
	return { ok: true, value: skipped };
}

/**
 * `POST /corpus/ingest`: documents (an entry plus its text) and tombstone keys, within the per-request bounds, each key at most
 * once across both lists. A body over {@link MAX_DOCUMENT_BYTES} is not a request refusal: it is that one document's `too-large`.
 */
export function parseIngestRequest(raw: unknown): Parsed<CorpusIngestRequest> {
	if (!isRecord(raw)) return refuse("bad-request", "the body must be a JSON object");
	if (raw.protocol !== CORPUS_PROTOCOL) return refuse("bad-protocol", `this server speaks protocol ${CORPUS_PROTOCOL}`);
	const rawDocuments = raw.documents === undefined ? [] : raw.documents;
	const rawTombstones = raw.tombstones === undefined ? [] : raw.tombstones;
	if (!Array.isArray(rawDocuments) || !Array.isArray(rawTombstones)) return refuse("bad-request", "documents and tombstones must be arrays");
	if (rawDocuments.length === 0 && rawTombstones.length === 0) return refuse("empty-request");
	if (rawDocuments.length > MAX_INGEST_DOCUMENTS) return refuse("too-many-documents", `at most ${MAX_INGEST_DOCUMENTS}`);
	if (rawTombstones.length > MAX_INGEST_TOMBSTONES) return refuse("too-many-tombstones", `at most ${MAX_INGEST_TOMBSTONES}`);
	const seen = new Set<string>();
	const documents: CorpusDocument[] = [];
	for (const item of rawDocuments) {
		const entry = parseEntry(item);
		if (!entry.ok) return entry;
		const body = isRecord(item) ? item.body : undefined;
		if (typeof body !== "string") return refuse("bad-body", `${entry.value.repo}:${entry.value.path}`);
		const key = keyOf(entry.value);
		if (seen.has(key)) return refuse("duplicate-entry", `${entry.value.repo}:${entry.value.path}`);
		seen.add(key);
		documents.push({ ...entry.value, body });
	}
	const tombstones: Array<{ repo: string; path: string }> = [];
	for (const item of rawTombstones) {
		if (!isRecord(item)) return refuse("bad-request", "a tombstone must be an object");
		const { repo, path } = item;
		if (typeof repo !== "string" || !isValidRepo(repo)) return refuse("bad-repo", typeof repo === "string" ? repo.slice(0, 80) : undefined);
		if (typeof path !== "string" || !isValidPath(path)) return refuse("bad-path", `${repo}: ${typeof path === "string" ? path.slice(0, 80) : "not a string"}`);
		const key = keyOf({ repo, path });
		if (seen.has(key)) return refuse("duplicate-entry", `${repo}:${path}`);
		seen.add(key);
		tombstones.push({ repo, path });
	}
	const skipped = parseSkipped(raw.skipped);
	if (!skipped.ok) return skipped;
	return { ok: true, value: { protocol: CORPUS_PROTOCOL, documents, tombstones, ...(skipped.value === undefined ? {} : { skipped: skipped.value }) } };
}

/** `POST /corpus/reconcile`: the protocol version and `execute`. An absent `execute` is a dry run, so a body that forgot it repairs nothing. */
export function parseReconcileRequest(raw: unknown): Parsed<CorpusReconcileRequest> {
	if (!isRecord(raw)) return refuse("bad-request", "the body must be a JSON object");
	if (raw.protocol !== CORPUS_PROTOCOL) return refuse("bad-protocol", `this server speaks protocol ${CORPUS_PROTOCOL}`);
	if (raw.execute !== undefined && typeof raw.execute !== "boolean") return refuse("bad-request", "execute must be true or false");
	return { ok: true, value: { protocol: CORPUS_PROTOCOL, execute: raw.execute === true } };
}

/**
 * `POST /corpus/neardup`: the protocol version, at most {@link MAX_NEARDUP_ITEMS} items with a valid repo and path (unique
 * as a pair) and a string `text` of at most {@link MAX_NEARDUP_TEXT_CHARS} characters, an optional threshold and an
 * optional pair cap. A refusal never echoes a text. Absent `threshold` and `maxPairs` stay absent: the handler applies its defaults.
 */
export function parseNeardupRequest(raw: unknown): Parsed<CorpusNeardupRequest> {
	if (!isRecord(raw)) return refuse("bad-request", "the body must be a JSON object");
	if (raw.protocol !== CORPUS_PROTOCOL) return refuse("bad-protocol", `this server speaks protocol ${CORPUS_PROTOCOL}`);
	if (!Array.isArray(raw.items)) return refuse("bad-request", "items must be an array");
	if (raw.items.length > MAX_NEARDUP_ITEMS) return refuse("too-many-items", `at most ${MAX_NEARDUP_ITEMS}`);
	const { threshold, maxPairs } = raw;
	if (threshold !== undefined && (typeof threshold !== "number" || !Number.isFinite(threshold) || threshold < MIN_NEARDUP_THRESHOLD || threshold > MAX_NEARDUP_THRESHOLD)) {
		return refuse("bad-threshold", `a number from ${MIN_NEARDUP_THRESHOLD} to ${MAX_NEARDUP_THRESHOLD}`);
	}
	if (maxPairs !== undefined && (typeof maxPairs !== "number" || !Number.isInteger(maxPairs) || maxPairs < 1 || maxPairs > MAX_NEARDUP_PAIRS)) {
		return refuse("bad-max-pairs", `a whole number from 1 to ${MAX_NEARDUP_PAIRS}`);
	}
	const seen = new Set<string>();
	const items: NeardupItem[] = [];
	for (const item of raw.items) {
		if (!isRecord(item)) return refuse("bad-request", "an item must be an object");
		const { repo, path, text } = item;
		if (typeof repo !== "string" || !isValidRepo(repo)) return refuse("bad-repo", typeof repo === "string" ? repo.slice(0, 80) : undefined);
		if (typeof path !== "string" || !isValidPath(path)) return refuse("bad-path", `${repo}: ${typeof path === "string" ? path.slice(0, 80) : "not a string"}`);
		if (typeof text !== "string") return refuse("bad-text", `${repo}:${path}`);
		if (text.length > MAX_NEARDUP_TEXT_CHARS) return refuse("text-too-long", `${repo}:${path}: at most ${MAX_NEARDUP_TEXT_CHARS} characters`);
		const key = keyOf({ repo, path });
		if (seen.has(key)) return refuse("duplicate-entry", `${repo}:${path}`);
		seen.add(key);
		items.push({ repo, path, text });
	}
	return {
		ok: true,
		value: {
			protocol: CORPUS_PROTOCOL,
			items,
			...(typeof threshold === "number" ? { threshold } : {}),
			...(typeof maxPairs === "number" ? { maxPairs } : {}),
		},
	};
}
