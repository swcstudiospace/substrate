/**
 * The session briefing (Notion §5.4).
 *
 * Composed from the index (graphs, nodes, claims), Greptime (recent actions)
 * and memory (warnings, decisions). Every source is optional: a brief with
 * fewer sections is still useful, and a missing store must degrade rather than
 * throw, because this text sits on the critical path of every prompt. The
 * reads run together under one deadline (uplift-2 R1), so the brief costs its
 * slowest source rather than the sum, and a stalled store costs the budget.
 */
import { randomBytes } from "node:crypto";
import { renderBriefSection } from "./anda/formation.ts";
import type { RecallOutput } from "./anda/port.ts";
import { MAX_ENCODED_CHARS, foldLine, renderFullBrief, type BriefItem, type BriefSection, type BriefSectionId } from "./brief-profile.ts";
import { earliestRefreshAt } from "./cache.ts";
import { sharedDeadline } from "./deadline.ts";
import { formatDriftSnapshot, readDriftSnapshot, type DriftSnapshotDeps } from "./drift-snapshot.ts";
import { normalizeIdentifier } from "./event.ts";
import type { GreptimeClient } from "./greptime.ts";
import { quote } from "./sql-literal.ts";
import { leaseSnapshot } from "./index-row-mappers.ts";
import type { IndexStore } from "./index-store.ts";
import { leaseState } from "./lease.ts";
import { withContradictionMarks, type ContradictionMode } from "./memory-contradiction.ts";
import { BRIEF_RECALL_CAP_MS, recallSection, snapshotState, type RecallSnapshot } from "./recall-snapshot.ts";
import type { GraphView, MemoryEntry, Surface } from "./types.ts";

export interface BriefRequest {
	repo?: string | undefined;
	branch?: string | undefined;
	graph_id?: string | undefined;
	/** Historical self-exclusion and worktree attribution only; never private authority. */
	session_id?: string | undefined;
	/** Explicit private live handle; proof travels separately in trusted service options. */
	steering_session_id?: string | undefined;
	surface: Surface;
}

export interface BriefSources {
	index: IndexStore | null;
	greptime: GreptimeClient | null;
}

/** The four reads a brief is composed from, in the order their sections appear. */
export const BRIEF_SOURCES = ["graph", "recent actions", "open graphs", "memory"] as const;
export type BriefSource = (typeof BRIEF_SOURCES)[number];

/** uplift-2 R1: one deadline for every read, and a time bound on the ledger scan. */
export interface BriefOptions {
	/** Ledger rows the recent actions never show (CF-COLLECTORS-08). */
	filterActions?: ((rows: Array<Record<string, unknown>>) => Promise<Array<Record<string, unknown>>>) | undefined;
	/** Memory rows the brief never shows (CF-COLLECTORS-12). */
	filterMemory?: ((entries: MemoryEntry[]) => MemoryEntry[]) | undefined;
	/** Shared budget for all four reads, ms. `0` (or unset) means no deadline. */
	budgetMs?: number;
	/** How far back the recent-actions query may look. Default `DEFAULT_RECENT_WINDOW_DAYS`. */
	recentWindowDays?: number;
	now?: () => number;
	/**
	 * uplift-4 S5: the recall read (the cached fan-out answer, `read`), and `ttlS`, the snapshot TTL its freshness is judged against.
	 * Absent unless `SUBSTRATE_BRIEF_RECALL=enforce`: in `shadow` and `off` the text is exactly today's. The read is not one of
	 * the four reads and is not under the brief budget: the brief waits for it at most `capMs` (`BRIEF_RECALL_CAP_MS` unless a test injects one).
	 * At that cap a read still running is replaced by `partial()`: the answer from the parts that have completed, or null.
	 */
	recall?: { read: () => Promise<RecallSnapshot | null>; partial: () => RecallSnapshot | null; ttlS: number; capMs?: number };
	/** Receives the subjects of the composed memory's decisions and warnings, so the prefetcher can build its query from them. */
	noteSubjects?: (subjects: string[]) => void;
	/**
	 * uplift-5 U5-3: `lite` reads the graph with `getGraphForBrief` (index row and nodes together, no steps or
	 * edges); anything else, unset included, is `getGraph`. The brief prints neither steps nor edges, so the
	 * text is the same either way; a failed read is the same `graph` failure.
	 */
	graphRead?: "full" | "lite";
	/**
	 * Under repository scope, whether the caller is granted a repository. A memory row outside the grant is left out of the brief,
	 * whatever its scope. Absent while scoping is off.
	 */
	granted?: ((repo: string) => boolean) | undefined;
	/**
	 * Phase 93: ingest-freshness header. When present the brief gains fixed
	 * parseable header lines (`generated-at`, `graph-as-of`, `ingest-lag-ms`)
	 * plus one human line, read through U1's lag-read contract (`read`). Absent:
	 * the text is exactly today's. The read never throws the brief: a throwing
	 * or misshapen reader fails open to `unknown`.
	 */
	freshness?: { project: string; read: FreshnessReader };
	/**
	 * Phase 98: immediate drift snapshot (Wave B per-active-loop form). When
	 * present the brief gains a `drift` section of at most five lines after
	 * every read has settled, so `ledgerBehind` reflects this compose's
	 * actual ledger read: drift counts by watched view, the last reconcile
	 * time, the reconcile lag, the live ledger signal, plus one human line.
	 * A clean, fresh reconcile renders exactly one human line. Absent: the
	 * text is exactly today's. The section is never silently absent while
	 * the option is present: unknown signals render as `unknown` lines,
	 * never as a consistency claim. The read never throws the brief: a
	 * throwing or misshapen reader fails open to `unknown`.
	 */
	drift?: DriftSnapshotDeps;
	/**
	 * Docs-plane snapshot (planning corpus). When present the brief gains a
	 * `docs` section of at most five lines after every read has settled:
	 * the current `planning_hash`, the changed-page count, the last STATE
	 * reflect freshness, the corpus/manifest freshness, plus one human line
	 * pointing at `docs_search`. The reader returns untrusted local state;
	 * shape-checked, never trusted. Absent: the text is exactly today's.
	 * The read never throws the brief: a throwing or misshapen reader
	 * fails open and the section is absent.
	 */
	docs?: DocsReader;
	/**
	 * Anda Nexus snapshot (A1). When present and the reader reports a
	 * configured nexus, the brief gains an `anda` section of at most three
	 * lines: lifecycle state, version, last latency. The reader returns
	 * local client state only — never a nexus fetch on the brief path.
	 * Absent, unconfigured, or faulty: no section, exactly today's text.
	 */
	anda?: AndaReader;
	/** `SUBSTRATE_MEMORY_CONTRADICTIONS`. Only `enforce` marks the older item of each conflicting pair `superseded_by` the newer one; any other value, or absent, leaves the memory exactly as the index returned it (MF11). */
	contradictions?: ContradictionMode;
	/**
	 * Anda cognitive section (MF13, `SUBSTRATE_ANDA_BRIEF`): the recall output for this request, read under the brief's recall cap and
	 * rendered by `renderBriefSection` within `ANDA_BRIEF_TOKEN_BUDGET`. Absent (the flag off): the reader is never called and the text is
	 * exactly today's.
	 */
	andaRecall?: AndaRecallReader;
	/**
	 * Dragonfly gate verdict (A3, DG-1a). Sync reader over the last probe
	 * verdict the caller cached. When it reports a non-ok state, the heading
	 * gains a `dragonfly-gate:` line naming the state and first reason.
	 * Absent, ok, or faulty: no line, exactly today's text.
	 */
	dragonflyGate?: () => unknown;
	/**
	 * Data plane pointer (ADR 0033): how many features this process serves to the asking surface. When above zero the heading
	 * gains a `data-plane:` line saying how to find one, so an agent learns the features exist without being listed them.
	 * Absent or zero: no line, exactly today's text.
	 */
	dataPlaneFeatures?: number;
	/**
	 * Realm daemon socket presence (D16). Sync reader over local state only.
	 * When it reports a resolved state directory, the brief gains a `realm`
	 * section naming socket presence. Absent, unresolved, or faulty: no
	 * section, exactly today's text.
	 */
	realm?: () => unknown;
	/**
	 * Hindsight bank coverage (E24). Sync reader over the inventory's newest
	 * probe, memory only — never a plane call on the brief path. When it
	 * reports a numeric upstream bank count and a drift object, the brief
	 * gains a `hindsight-banks` section of one line. Absent, misshapen, or
	 * faulty: no section, exactly today's text.
	 */
	hindsightBanks?: () => unknown;
	/**
	 * Warehouse coverage (F2). When present the brief gains a `warehouse` section of one derived
	 * line after the recall section (or at that same late position without one), read through the
	 * injected reader bounded by `WAREHOUSE_BRIEF_CAP_MS`. Absent: no warehouse call, exactly
	 * today's text. The caller passes this only under `enforce`; a failed or late read omits the
	 * section and reports `absent` through `noteWarehouse`, never a claim.
	 */
	warehouse?: WarehouseReader;
	/** Receives `included` when the warehouse section was composed and `absent` when its read answered nothing, so the caller can count it and keep an unsectioned compose out of the cache. */
	noteWarehouse?: (result: "included" | "absent") => void;
}

/**
 * Phase 93: U1's lag-read contract (packages/observability ingest-lag),
 * restated structurally so the brief never imports the implementation (the
 * orchestrator proves the integration; unit tests mock the reader). `lagMs`
 * is null when nothing is waiting (or the project is unknown); `asOf` is the
 * newest unreflected `generated-at` as written, or null with no waiting
 * change; `degraded` is the stale label. The reader never throws.
 */
export interface FreshnessReading {
	lagMs: number | null;
	asOf: string | null;
	degraded: boolean;
}

/** Phase 93: `(project, nowMs) => FreshnessReading`. Mocked in unit tests. */
export type FreshnessReader = (project: string, nowMs: number) => FreshnessReading;

/** Phase 93: what a missing or faulty freshness read degrades to — unknown, never stale. */
const FRESHNESS_UNKNOWN_READING: FreshnessReading = { lagMs: null, asOf: null, degraded: false };

/** Phase 93: read through the injected lag reader, failing open to `unknown` on any fault. */
function readFreshness(reader: FreshnessReader, project: string, nowMs: number): FreshnessReading {
	try {
		const reading = reader(project, nowMs);
		if (!reading || typeof reading.degraded !== "boolean") return { ...FRESHNESS_UNKNOWN_READING };
		return {
			lagMs: typeof reading.lagMs === "number" && Number.isFinite(reading.lagMs) ? Math.max(0, reading.lagMs) : null,
			asOf: typeof reading.asOf === "string" ? reading.asOf : null,
			degraded: reading.degraded,
		};
	} catch {
		return { ...FRESHNESS_UNKNOWN_READING };
	}
}

/** Whole minutes, hours or days, coarse so two calls a second apart print the same text. */
function freshnessAge(lagMs: number): string {
	const minutes = Math.floor(lagMs / 60_000);
	if (minutes < 1) return "under a minute";
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 48) return `${hours}h`;
	return `${Math.floor(hours / 24)}d`;
}

/**
 * Phase 93: the brief's fixed parseable freshness header lines plus one human
 * line. `generated-at` is when this brief was composed; `graph-as-of` is the
 * newest unreflected change the lag reader reported (`unknown` with nothing
 * waiting); `ingest-lag-ms` is the lag (`unknown` ditto).
 */
export function freshnessHeaderLines(generatedAtMs: number, reading: FreshnessReading): string[] {
	const asOf = reading.asOf ?? "unknown";
	const lag = reading.lagMs === null ? "unknown" : String(Math.floor(reading.lagMs));
	const human =
		reading.lagMs === null
			? "Freshness: no unreflected changes; the graph is current."
			: reading.degraded
				? `Freshness: STALE — the graph is ${freshnessAge(reading.lagMs)} behind (as of ${asOf}).`
				: `Freshness: the graph is ${freshnessAge(reading.lagMs)} behind, within budget (as of ${asOf}).`;
	return [`generated-at: ${new Date(generatedAtMs).toISOString()}`, `graph-as-of: ${asOf}`, `ingest-lag-ms: ${lag}`, human];
}

/** Docs-plane snapshot the brief renders. Every field is nullable: unknown, never a freshness claim. */
export interface DocsSnapshot {
	/** Current `planning_hash` from the latest `docs.planning` note. */
	planningHash: string | null;
	/** Changed-page count of the latest planning pass. */
	changedPages: number | null;
	/** Epoch ms of the last STATE reflect. */
	lastStateReflectMs: number | null;
	/** Epoch ms of the newest corpus/manifest change. */
	corpusFreshnessMs: number | null;
}

/**
 * The docs-plane reader: `() => DocsSnapshot`-shaped unknown, sourced from
 * local state/ledger only — never a LightRAG fetch on the brief path.
 */
export type DocsReader = () => unknown;

/** The most lines `formatDocsSnapshot` ever returns; the brief inserts at most this many. */
export const MAX_DOCS_SNAPSHOT_LINES = 5;

/** The longest `planning_hash` the `docs-planning` line prints; longer hashes truncate. */
const MAX_PLANNING_HASH_CHARS = 128;

function asDocsHash(value: unknown): string | null {
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function asDocsCount(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

function asDocsEpochMs(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function docsField(value: unknown, key: string): unknown {
	return value !== null && typeof value === "object" && key in (value as Record<string, unknown>) ? (value as Record<string, unknown>)[key] : undefined;
}

/**
 * Read the docs-plane snapshot through the injected reader. Never throws:
 * a throwing reader or a non-object return degrades to null, and the
 * compose omits the section — fail-open, like the four reads.
 */
export function readDocsSnapshot(reader: DocsReader | undefined): DocsSnapshot | null {
	if (typeof reader !== "function") return null;
	try {
		const raw: unknown = reader();
		if (raw === null || typeof raw !== "object") return null;
		return {
			planningHash: asDocsHash(docsField(raw, "planningHash")),
			changedPages: asDocsCount(docsField(raw, "changedPages")),
			lastStateReflectMs: asDocsEpochMs(docsField(raw, "lastStateReflectMs")),
			corpusFreshnessMs: asDocsEpochMs(docsField(raw, "corpusFreshnessMs")),
		};
	} catch {
		return null;
	}
}

/** Whole minutes, hours or days, coarse so two briefs a second apart print the same text. */
function docsAge(diffMs: number): string {
	const minutes = Math.floor(Math.max(0, diffMs) / 60_000);
	if (minutes < 1) return "under a minute";
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	if (hours < 48) return `${hours}h`;
	return `${Math.floor(hours / 24)}d`;
}

/**
 * Brief-ready lines: at most `MAX_DOCS_SNAPSHOT_LINES` lines, machine lines
 * first, one human line last. Unknown signals render as `unknown` lines,
 * never as freshness claims. Never throws.
 */
export function formatDocsSnapshot(snap: DocsSnapshot, nowMs: number = Date.now()): string[] {
	try {
		const now = Number.isFinite(nowMs) ? nowMs : Date.now();
		const hash = snap.planningHash !== null ? (snap.planningHash.length > MAX_PLANNING_HASH_CHARS ? `${snap.planningHash.slice(0, MAX_PLANNING_HASH_CHARS - 1)}…` : snap.planningHash) : "unknown";
		const changed = snap.changedPages !== null ? String(snap.changedPages) : "unknown";
		const reflect = snap.lastStateReflectMs !== null ? `${docsAge(now - snap.lastStateReflectMs)} ago (as of ${new Date(snap.lastStateReflectMs).toISOString()})` : "unknown";
		const corpus = snap.corpusFreshnessMs !== null ? `${docsAge(now - snap.corpusFreshnessMs)} ago (as of ${new Date(snap.corpusFreshnessMs).toISOString()})` : "unknown";
		return [`docs-planning: ${hash}`, `docs-changed: ${changed}`, `docs-reflect: ${reflect}`, `docs-corpus: ${corpus}`, "Query planning docs with docs_search (graph mode)."].slice(0, MAX_DOCS_SNAPSHOT_LINES);
	} catch {
		return ["docs-planning: unknown", "docs-changed: unknown", "docs-reflect: unknown", "docs-corpus: unknown", "Query planning docs with docs_search (graph mode)."];
	}
}

/** The Anda recall reader (MF13): the recall output for this brief's request. A rejection is no section. */
export type AndaRecallReader = (request: BriefRequest) => Promise<RecallOutput | null>;

/** The F5 section's budget in approximate tokens (four characters each): the section never outgrows it. */
export const ANDA_BRIEF_TOKEN_BUDGET = 300;

/**
 * The F5 read under the brief's recall cap: a read still running at the cap, or one that throws, is no section.
 * Never rejects.
 */
function capAndaRecall(read: AndaRecallReader, request: BriefRequest, capMs: number): Promise<RecallOutput | null> {
	const { promise: atCap, resolve: resolveAtCap } = Promise.withResolvers<null>();
	const timer = setTimeout(() => resolveAtCap(null), capMs);
	timer.unref?.();
	const answered = Promise.resolve()
		.then(() => read(request))
		.catch(() => null);
	return Promise.race([answered, atCap]).finally(() => clearTimeout(timer));
}

/** Anda Nexus snapshot the brief renders (A1). Null lifecycle/version/latency render as `unknown`. */
export interface AndaBriefSnapshot {
	lifecycle: string | null;
	version: string | null;
	lastLatencyMs: number | null;
}

/** The Anda reader: `() => AndaSnapshot`-shaped unknown from local client state only. */
export type AndaReader = () => unknown;

/** The most lines `formatAndaSnapshot` ever returns; the brief inserts at most this many. */
export const MAX_ANDA_SNAPSHOT_LINES = 3;

/**
 * Read the Anda snapshot through the injected reader. Never throws.
 * Returns null (section omitted) when the reader is absent, faulty, or
 * reports the unconfigured lifecycle — today's text exactly.
 */
export function readAndaSnapshot(reader: AndaReader | undefined): AndaBriefSnapshot | null {
	if (typeof reader !== "function") return null;
	try {
		const raw: unknown = reader();
		if (raw === null || typeof raw !== "object") return null;
		const lifecycle = asDocsHash(docsField(raw, "lifecycle"));
		if (lifecycle === null || lifecycle === "unconfigured") return null;
		const latency = docsField(raw, "lastLatencyMs");
		return {
			lifecycle,
			version: asDocsHash(docsField(raw, "version")),
			lastLatencyMs: typeof latency === "number" && Number.isFinite(latency) && latency >= 0 ? Math.floor(latency) : null,
		};
	} catch {
		return null;
	}
}

/** Brief-ready lines: lifecycle, version, latency. Unknowns render as `unknown`, never a health claim. */
export function formatAndaSnapshot(snap: AndaBriefSnapshot): string[] {
	try {
		const lifecycle = snap.lifecycle ?? "unknown";
		const version = snap.version !== null ? (snap.version.length > MAX_PLANNING_HASH_CHARS ? `${snap.version.slice(0, MAX_PLANNING_HASH_CHARS - 1)}…` : snap.version) : "unknown";
		const latency = snap.lastLatencyMs !== null ? `${snap.lastLatencyMs}ms` : "unknown";
		return [`anda: ${lifecycle}`, `anda-version: ${version}`, `anda-latency: ${latency}`].slice(0, MAX_ANDA_SNAPSHOT_LINES);
	} catch {
		return ["anda: unknown", "anda-version: unknown", "anda-latency: unknown"];
	}
}


/** Warehouse coverage snapshot the brief renders (F2). Counts and stamps only; never a URL or a credential. */
export interface WarehouseBriefSnapshot {
	database: string;
	/** How many warehouse tables the coverage reading returned. */
	tables: number;
	totalRows: number;
	newestIngestedAt: string | null;
	/** Docs stale by more than 7 days against the newest doc stamp. */
	docsStale: number;
	/** Docs missing a commit or a source path (the provenance gap, WH-10). */
	docsProvenanceMissing: number;
}

/** The warehouse reader: the caller's coverage read, injected so the brief never imports a plane. */
const warehouseSnapshotPromise = Promise.resolve(null as WarehouseBriefSnapshot | null);
export type WarehouseReader = () => typeof warehouseSnapshotPromise;

/** The brief's wait for its warehouse read in `enforce`: outside the brief budget, and never longer than this. Not an env knob. */
export const WAREHOUSE_BRIEF_CAP_MS = 3000;

function warehouseField(value: unknown, key: string): unknown {
	return value !== null && typeof value === "object" && key in value ? Reflect.get(value, key) : undefined;
}

function warehouseCount(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? Math.floor(value) : null;
}

/** The injected snapshot, shape-checked, or null: a misshapen or partial answer is no section, never a claim. */
export function validateWarehouseSnapshot(value: unknown): WarehouseBriefSnapshot | null {
	const database = warehouseField(value, "database");
	const tables = warehouseCount(warehouseField(value, "tables"));
	const totalRows = warehouseCount(warehouseField(value, "totalRows"));
	const docsStale = warehouseCount(warehouseField(value, "docsStale"));
	// WH-10: the provenance-gap count defaults to 0 when the reading lacks it (a path
	// with no docs coverage), so a snapshot built before the field existed still validates.
	const docsProvenanceMissing = warehouseCount(warehouseField(value, "docsProvenanceMissing")) ?? 0;
	const newest = warehouseField(value, "newestIngestedAt");
	if (typeof database !== "string" || database === "" || tables === null || totalRows === null || docsStale === null) return null;
	if (newest !== null && typeof newest !== "string") return null;
	return { database, tables, totalRows, newestIngestedAt: newest === "" ? null : newest, docsStale, docsProvenanceMissing };
}

/**
 * The warehouse read, bounded by `capMs`: at the cap a read still running is replaced by no answer,
 * and a read that throws is no answer. A cap already spent starts no read. The timer is cleared as
 * soon as the read settles. The underlying promise is not cancelled — the warehouse client's own
 * per-request timeout bounds it — but nobody waits for it any more.
 */
export async function readWarehouseSnapshot(read: WarehouseReader, capMs: number) {
	if (0 >= capMs) return null;
	let timer = setTimeout(() => {}, 0);
	const atCap = Promise.withResolvers();
	timer = setTimeout(() => atCap.resolve(null), capMs);
	timer.unref?.();
	const settled = Promise.resolve().then(read).then((snap) => validateWarehouseSnapshot(snap)).catch(() => null);
	const winner = await Promise.race([settled, atCap.promise]).finally(() => clearTimeout(timer));
	return validateWarehouseSnapshot(winner);
}

/** The `warehouse` section's one line: coverage counts, the newest ingest and its lag, and the stale-docs count. */
export function formatWarehouseSnapshot(snap: WarehouseBriefSnapshot, nowMs: number): string[] {
	const newestMs = snap.newestIngestedAt === null ? Number.NaN : Date.parse(snap.newestIngestedAt);
	const lag = Number.isFinite(newestMs) ? freshnessAge(Math.max(0, nowMs - newestMs)) : "unknown";
	const line = `Warehouse (derived): ${snap.database} — ${snap.tables} tables, ${snap.totalRows} rows, newest ingested ${snap.newestIngestedAt ?? "unknown"}, lag ${lag}, ${snap.docsStale} docs stale (over 7d)`;
	const lines = ["", line];
	if (snap.docsProvenanceMissing > 0) lines.push(`Warehouse docs provenance missing: ${snap.docsProvenanceMissing}`);
	return lines;
}
/**
 * A3: the heading's dragonfly-gate line(s) from a sync reader over the last
 * cached DG-1a verdict. Only a non-ok state with a bounded reason phrase
 * renders; ok/absent/faulty renders nothing. Never throws.
 */
export function dragonflyGateLines(reader: (() => unknown) | undefined): string[] {
	if (typeof reader !== "function") return [];
	try {
		const raw: unknown = reader();
		if (raw === null || typeof raw !== "object") return [];
		const state = asDocsHash(docsField(raw, "state"));
		if (state === null || state === "ok") return [];
		const reasons = docsField(raw, "reasons");
		const first = Array.isArray(reasons) ? asDocsHash(reasons[0]) : null;
		return [first !== null ? `dragonfly-gate: ${state} (${first})` : `dragonfly-gate: ${state}`];
	} catch {
		return [];
	}
}

/** The heading's pointer to the data plane's feature search. Fixed for a process, so it never churns a brief's tag. */
export function dataPlaneLines(features: number | undefined): string[] {
	if (features === undefined || features <= 0) return [];
	return [`data-plane: ${features} features. Find one: dataplane_describe {"search": "what you want to do"}`];
}

/**
 * D16: the realm section line from a sync reader over local state. Only a
 * reader that resolved a state directory renders; `present` must be an
 * explicit boolean. Never throws.
 */
export function realmSocketLines(reader: (() => unknown) | undefined): string[] {
	if (typeof reader !== "function") return [];
	try {
		const raw: unknown = reader();
		if (raw === null || typeof raw !== "object") return [];
		const present = docsField(raw, "present");
		if (present !== true && present !== false) return [];
		return [`realm-socket: ${present ? "present" : "absent"}`];
	} catch {
		return [];
	}
}

/**
 * E24: the hindsight bank-coverage line from a sync reader over the cached
 * inventory health. Only a numeric `upstreamBanks` and a drift object whose
 * `missing`/`unconfigured` are string arrays render; a true `truncated`
 * appends a suffix, and a present relations bank with failed or pending
 * work appends its counts. Never throws.
 */
export function hindsightBankLines(reader: (() => unknown) | undefined): string[] {
	if (typeof reader !== "function") return [];
	try {
		const raw: unknown = reader();
		if (raw === null || typeof raw !== "object") return [];
		const upstreamBanks = docsField(raw, "upstreamBanks");
		if (typeof upstreamBanks !== "number" || !Number.isFinite(upstreamBanks)) return [];
		const drift = docsField(raw, "drift");
		if (drift === null || typeof drift !== "object") return [];
		const missing = docsField(drift, "missing");
		const unconfigured = docsField(drift, "unconfigured");
		const isStringArray = (value: unknown): value is string[] =>
			Array.isArray(value) && value.every((entry) => typeof entry === "string");
		if (!isStringArray(missing) || !isStringArray(unconfigured)) return [];
		const suffix = docsField(raw, "truncated") === true ? ", truncated" : "";
		const line = `hindsight-banks: ${upstreamBanks} upstream, ${missing.length} missing, ${unconfigured.length} unconfigured${suffix}`;
		const relationsBank = docsField(raw, "relationsBank");
		const banks = docsField(raw, "banks");
		if (typeof relationsBank !== "string" || relationsBank.length === 0 || !Array.isArray(banks)) return [line];
		const entry = banks.find((bank) => docsField(bank, "bank") === relationsBank);
		if (entry === undefined || docsField(entry, "present") !== true) return [line];
		const failedValue = docsField(entry, "failedOperations");
		const pendingValue = docsField(entry, "pendingOperations");
		const failed = typeof failedValue === "number" && Number.isFinite(failedValue) ? failedValue : 0;
		const pending = typeof pendingValue === "number" && Number.isFinite(pendingValue) ? pendingValue : 0;
		if (failed <= 0 && pending <= 0) return [line];
		return [`${line}, relations ${failed} failed, ${pending} pending`];
	} catch {
		return [];
	}
}

/** The most nodes one brief lists; past it the line says how many were left out (the cached encoding caps a section at 2000 items). */
export const MAX_BRIEF_NODES = 1000;
/*
 * Derived from the cache encoding's size cap, not chosen: every node description is stored twice in a
 * section (its `lines` and its `items`), JSON escaping can at worst double a character, and the other
 * sections need headroom, so MAX_BRIEF_NODES labels of this length encode to about a quarter of
 * MAX_ENCODED_CHARS (131 characters: 1000 x 131 x 2 x 2 = 524k of 1,048,576).
 */
/** The longest node label (id and tracker identifier) a brief prints, in code points; a longer one is cut with an ellipsis. */
export const MAX_NODE_LABEL_CHARS = Math.floor(MAX_ENCODED_CHARS / (8 * MAX_BRIEF_NODES));
const RECENT_ACTION_LIMIT = 5;
export const DEFAULT_RECENT_WINDOW_DAYS = 30;
const DAY_MS = 86_400_000;

/**
 * Greptime returns a TIMESTAMP column as an integer, not an ISO string, at
 * whatever precision the column was declared with. `new Date(1790186361859)`
 * and `new Date("1790186361859")` disagree, so normalise before formatting.
 */
export function toDate(value: unknown): Date | null {
	if (value instanceof Date) return value;
	if (typeof value === "number" || (typeof value === "string" && /^\d{10,20}$/.test(value))) {
		const epoch = Number(value);
		// Disambiguate by magnitude: s → ms → µs → ns.
		const ms =
			epoch < 1e11 ? epoch * 1000 : epoch < 1e14 ? epoch : epoch < 1e17 ? epoch / 1000 : epoch / 1_000_000;
		const date = new Date(ms);
		return Number.isNaN(date.getTime()) ? null : date;
	}
	if (typeof value === "string") {
		const date = new Date(value);
		return Number.isNaN(date.getTime()) ? null : date;
	}
	return null;
}

function relativeTime(value: unknown, now = Date.now()): string {
	const date = toDate(value);
	if (!date) return "at an unknown time";
	const delta = now - date.getTime();
	if (delta < 0) return "just now";
	const minutes = Math.floor(delta / 60000);
	if (minutes < 1) return "just now";
	if (minutes < 60) return `${minutes} min ago`;
	const hours = Math.floor(minutes / 60);
	if (hours < 24) return `${hours}h ago`;
	return `${Math.floor(hours / 24)}d ago`;
}

function clock(value: unknown): string {
	return toDate(value)?.toISOString().slice(11, 16) ?? "--:--";
}

/**
 * One node, as a line in the brief.
 *
 * The lease state matters more than `claimed_by` here. A node whose lease has
 * lapsed is *free* — the next claim takes it — so reporting it as "started by
 * hermes" would tell the reading agent the one thing it must not believe, and
 * would keep it off a node it is entitled to. It is named as stale instead,
 * because who was there last is still worth knowing.
 */
function describeNode(node: GraphView["nodes"][number], now = Date.now()): string {
	// Bounded: a node id is a caller's string, and the cached sections must fit the encoding's size cap.
	const full = node.linear_identifier ? `${node.node_id} ${node.linear_identifier}` : String(node.node_id);
	// Cut on a code-point boundary, so a surrogate pair is never split.
	const points = Array.from(full);
	const label = points.length > MAX_NODE_LABEL_CHARS ? `${points.slice(0, MAX_NODE_LABEL_CHARS - 1).join("")}…` : full;
	if (node.state === "completed") return `${label} done${node.claimed_by ? ` (${node.claimed_by})` : ""}`;
	if (node.claimed_by) {
		const state = leaseState(leaseSnapshot(node), now);
		if (state === "held") {
			const since = node.claimed_at ? ` ${relativeTime(node.claimed_at, now)}` : "";
			return `${label} held by ${node.claimed_by}${since}`;
		}
		const lapsed = node.lease_expires_at ? ` ${relativeTime(node.lease_expires_at, now)}` : "";
		return `${label} free — ${node.claimed_by}'s lease expired${lapsed}`;
	}
	if (node.state === "canceled") return `${label} canceled`;
	return `${label} ${node.state ?? "todo"}`;
}

/**
 * Mark an entry whose trust has decayed, or whose lifetime has run out.
 *
 * A decayed entry is still shown — dropping it would quietly lose the only record
 * that a decision was ever taken. What changes is that the brief stops presenting
 * it as settled, which is the whole point of `needs_reverification`: the next agent
 * is told to check before acting, not left to assume a year-old agent-claimed fact
 * still holds.
 *
 * An expired entry (uplift-3 N4) reaches here only under `SUBSTRATE_MEMORY_EXPIRY=report`,
 * where the index still serves it; the brief says so rather than presenting a
 * `30d` note from last quarter as current. Under `enforce` the index leaves it out.
 */
function staleness(entry: MemoryEntry): string {
	const chain = entry.superseded_by ? ` — superseded by ${entry.superseded_by}` : entry.supersedes ? ` — supersedes ${entry.supersedes}` : "";
	if (entry.expired === true) return ` — expired${chain}`;
	return entry.needs_reverification ? ` — needs reverification${chain}` : chain;
}

/** Fail open, but never silently: a swallowed error still reaches the log. */
function swallow<T>(what: string, fallback: T): (cause: unknown) => T {
	return (cause) => {
		process.stderr.write(`[substrate] brief: ${what} unavailable — ${String(cause)}\n`);
		return fallback;
	};
}

/**
 * The recall read the brief awaits, bounded by `capMs`. At the cap a read still running is replaced by `partial()`, what it has completed,
 * so one slow part does not drop the parts that finished; a read that throws is no answer. A cap already spent takes `partial()` at once and
 * starts no read. The timer is cleared as soon as the read settles.
 */
function boundedRecall(
	read: () => Promise<RecallSnapshot | null>,
	partial: () => RecallSnapshot | null,
	capMs: number,
): Promise<RecallSnapshot | null> {
	if (capMs <= 0) return Promise.resolve().then(partial).catch(swallow("recall", null));
	let timer: ReturnType<typeof setTimeout> | undefined;
	const atCap = new Promise<RecallSnapshot | null>((resolve) => {
		timer = setTimeout(() => resolve(Promise.resolve().then(partial).catch(swallow("recall", null))), capMs);
		timer.unref?.();
	});
	const settled = Promise.resolve().then(read).catch(() => null);
	return Promise.race([settled, atCap]).finally(() => clearTimeout(timer));
}

/**
 * One node's rank in the compact profile: held first, then free (a lapsed
 * lease), then open work, then done, then canceled.
 */
function nodeRank(node: GraphView["nodes"][number]): number {
	if (node.state === "completed") return 3;
	if (node.claimed_by) return leaseState(leaseSnapshot(node), Date.now()) === "held" ? 0 : 1;
	return node.state === "canceled" ? 4 : 2;
}

/** A memory entry as a compact item: its text is clippable, its writer, trust and staleness are not. */
function memoryItem(body: string, rest: string): BriefItem {
	const folded = foldLine(body);
	return { text: `- ${folded}${rest}`, clip: [2, 2 + folded.length] };
}

/**
 * Build the Markdown brief. Never throws — a partial brief beats a blocked prompt.
 *
 * The four reads (graph, recent actions, open graphs, memory) are independent,
 * so they start together and are awaited in section order: an uncached brief
 * costs the slowest source, not the sum. Every read races one shared deadline
 * (`options.budgetMs`); a read that misses it is a failed read, no different
 * from a store that threw.
 *
 * `noteRefreshAt` receives the soonest lease expiry or reverify time the text
 * depends on, so a cache can drop the brief when that moment arrives.
 * `noteReadFailed` runs once per source whose read threw or timed out, in
 * section order, after every read has settled. The text is still returned —
 * a partial brief beats a blocked prompt — but a cache must not store it, or
 * the outage would outlive the store.
 */
export async function composeBrief(
	request: BriefRequest,
	sources: BriefSources,
	noteRefreshAt?: (at: number | null) => void,
	noteReadFailed?: (source: BriefSource) => void,
	options: BriefOptions = {},
): Promise<string> {
	return renderFullBrief(await composeBriefSections(request, sources, noteRefreshAt, noteReadFailed, options));
}

/**
 * The brief as structured sections (uplift-4 S1), from one set of source
 * reads: `composeBrief` is their `full` rendering, and the compact profile
 * (`brief-profile.ts`) selects from the same sections, so a second rendering
 * never costs a second read. Same contract as `composeBrief`.
 */
export async function composeBriefSections(
	request: BriefRequest,
	sources: BriefSources,
	noteRefreshAt?: (at: number | null) => void,
	noteReadFailed?: (source: BriefSource) => void,
	options: BriefOptions = {},
): Promise<BriefSection[]> {
	const { repo = null, branch = null, graph_id: graphId = null, surface } = request;
	const now = options.now ?? Date.now;
	const budgetMs = options.budgetMs ?? 0;
	const windowDays = options.recentWindowDays ?? DEFAULT_RECENT_WINDOW_DAYS;
	const sections: BriefSection[] = [];
	const section = (id: BriefSectionId, lines: string[], items: BriefItem[], title?: string, unlisted = 0, memoryIds?: string[]): void => {
		// A row without an id is left out of the receipt ids, so the sections stay decodable and cacheable.
		sections.push({ id, lines, ...(title !== undefined ? { title } : {}), items, ...(unlisted > 0 ? { unlisted } : {}), ...(memoryIds === undefined ? {} : { memoryIds: memoryIds.filter((memoryId) => typeof memoryId === "string") }) });
	};
	const deadlines: Array<string | null | undefined> = [];
	const failed = new Set<BriefSource>();
	const failOpen = <T>(what: BriefSource, fallback: T): ((cause: unknown) => T) => {
		return (cause) => {
			failed.add(what);
			return swallow(what, fallback)(cause);
		};
	};
	// One shared deadline (`deadline.ts`) for every read; a read that misses it
	// is a failed read, no different from a store that threw. The underlying
	// promise is not cancelled — a Postgres query has no abort handle — but
	// nobody waits for it any more, and the Greptime read carries the same
	// bound as its own fetch timeout.
	// MF13: the cognitive section's read starts with the others and is awaited at its own position. Flag off, no reader is called.
	const andaRecallRead = options.andaRecall === undefined ? null : capAndaRecall(options.andaRecall, request, BRIEF_RECALL_CAP_MS);
	const deadline = sharedDeadline(budgetMs, "brief budget");
	// Start a read now, under the deadline, already failed open. A source whose
	// call throws synchronously (a fake, a client refusing before the socket) is
	// a failed read too, not an exception out of the brief.
	const start = <T>(what: BriefSource, read: () => Promise<T>, fallback: T): Promise<T> => {
		let flight: Promise<T>;
		try {
			flight = read();
		} catch (cause) {
			flight = Promise.reject(cause);
		}
		return deadline.race(flight).catch(failOpen(what, fallback));
	};

	// All four reads leave now; the sections below await them in order.
	const { index, greptime } = sources;
	const graphRead =
		index && graphId
			? start("graph", () => (options.graphRead === "lite" ? index.getGraphForBrief(graphId) : index.getGraph(graphId)), null as GraphView | null)
			: null;
	// Recent actions in this repo, from any surface. The repo is matched in the form
	// the write path stores it, not as the caller spelled it — see normalizeIdentifier.
	// Bounded in time so an uncached brief never scans the repo's whole history,
	// and in wall time by the same budget the deadline enforces, so a stalled
	// ledger is released by the client itself rather than left running. With no
	// budget the client's own default timeout applies.
	const actionsRead =
		greptime && repo
			? start(
					"recent actions",
					async () => {
						const rows = await greptime.sql(recentActionsSql(repo, now() - windowDays * DAY_MS, greptime.escapesBackslashes, options.filterActions !== undefined), budgetMs > 0 ? budgetMs : undefined);
						return options.filterActions === undefined ? rows : options.filterActions(rows);
					},
					[] as Array<Record<string, unknown>>,
				)
			: null;
	// Other graphs open in this repo.
	const othersRead = index && repo ? start("open graphs", () => index.openGraphs(repo, graphId ?? undefined), [] as GraphView[]) : null;
	// Warnings and decisions worth carrying into this session.
	const memoryRead = index ? start("memory", () => index.memoryForBrief(repo, graphId, undefined, { surface, granted: options.granted }), [] as MemoryEntry[]) : null;
	// The recall read rides the same start line as the reads above. It is not one of the four
	// sources, and it is not under the brief budget: it has its own cap, and a failed or late read is a missing section.
	const recallRead: Promise<RecallSnapshot | null> | null = options.recall ? boundedRecall(options.recall.read, options.recall.partial, options.recall.capMs ?? BRIEF_RECALL_CAP_MS) : null;

	const heading = [repo ?? "unknown repo", branch ? `@ ${branch}` : null, graphId ? `— ${graphId}` : null]
		.filter(Boolean)
		.join(" ");
	const headingLine = `## Substrate brief: ${heading}`;
	// Phase 93: the freshness header rides the heading section, so both profiles
	// print it and no cached encoding has to learn a new section. Absent without
	// `options.freshness`: the text is exactly today's.
	const generatedAtMs = now();
	const freshnessLines = options.freshness
		? freshnessHeaderLines(generatedAtMs, readFreshness(options.freshness.read, options.freshness.project, generatedAtMs))
		: [];
	const gateLines = dragonflyGateLines(options.dragonflyGate);
	const headingExtras = [...freshnessLines, ...gateLines, ...dataPlaneLines(options.dataPlaneFeatures)];
	section("heading", [headingLine, ...headingExtras], [{ text: headingLine }, ...headingExtras.map((text) => ({ text }))]);

	const graph: GraphView | null = graphRead !== null ? await graphRead : null;

	if (graph) {
		const summary = [
			graph.status ? graph.status : "status unknown",
			graph.surface ? `Agent ${graph.surface}` : null,
			graph.pr_url ? `PR ${graph.pr_url}` : "PR none yet",
		]
			.filter(Boolean)
			.join(" · ");
		section("graph", [summary], [{ text: summary }]);
		if (graph.nodes.length > 0) {
			// Not `map(describeNode)`: map would pass the array index as the `now`
			// argument, and every lease would read as live against a clock at epoch 0.
			// Bounded at compose time so the cached sections always fit the encoding's caps: a graph past
			// the bound lists its first MAX_BRIEF_NODES and says how many it left out.
			const shown = graph.nodes.slice(0, MAX_BRIEF_NODES);
			const left = graph.nodes.length - shown.length;
			const described = shown.map((node) => describeNode(node));
			const items: BriefItem[] = shown.map((node, i) => ({ text: `- ${described[i]}`, rank: nodeRank(node) }));
			// The notice is its own line after the nodes in the full text; in the compact profile it is not
			// an item but a count (`unlisted`) that joins the omitted line, so no node cap can drop it or miscount it.
			const lines = [`Nodes: ${described.join(" · ")}`];
			if (left > 0) lines.push(`… and ${left} more node${left === 1 ? "" : "s"} not listed`);
			section("nodes", lines, items, "Nodes:", left);
			for (const node of graph.nodes) deadlines.push(node.lease_expires_at);
		}
	} else if (graphId) {
		const missing = "This graph is not in the index yet.";
		section("graph", [missing], [{ text: missing }]);
	}

	if (actionsRead !== null) {
		const rows = await actionsRead;
		if (rows.length > 0) {
			const title = `Last ${rows.length} agent action${rows.length === 1 ? "" : "s"} in this repo`;
			const described = rows.map((row) => {
				const where = row.node_id ? ` (${row.node_id}${row.step ? ` step ${row.step}` : ""})` : "";
				return `- ${clock(row.ts)} ${String(row.surface).padEnd(12)} ${String(row.summary)}${where}`;
			});
			section("actions", ["", title, ...described], described.map((text) => ({ text })), title);
		}
	}

	if (othersRead !== null) {
		const others = await othersRead;
		if (others.length > 0) {
			const described = others.slice(0, 4).map((other) => {
				// Live leases only. A graph whose every lease has lapsed has nobody
				// on it, and counting those as started would make the repo look busier
				// than it is — which is the reading that stops an agent picking work up.
				const started = other.nodes.filter((n) => leaseState(leaseSnapshot(n), Date.now()) === "held").length;
				const parts = [
					other.surface,
					other.status,
					started > 0 ? `${started} node${started === 1 ? "" : "s"} held` : null,
				].filter(Boolean);
				for (const node of other.nodes) deadlines.push(node.lease_expires_at);
				return `${other.graph_id} (${parts.join(", ")})`;
			});
			section("others", ["", `Other open graphs here: ${described.join(" · ")}`], described.map((text) => ({ text: `- ${text}` })), "Other open graphs here:");
		}
	}

	const memoryRows = memoryRead !== null ? await memoryRead : [];
	const memory: MemoryEntry[] = withContradictionMarks(options.filterMemory?.(memoryRows) ?? memoryRows, options.contradictions);
	const warnings = memory.filter((entry) => entry.kind === "warning");
	const decisions = memory.filter((entry) => entry.kind === "decision");
	if (decisions.length > 0) {
		const lines = ["", "Decisions in force"];
		const items: BriefItem[] = [];
		for (const entry of decisions.slice(0, 4)) {
			const version = entry.version > 1 ? `, v${entry.version}` : "";
			const rest = ` (${entry.writer}, ${entry.trust}${version})${staleness(entry)}`;
			lines.push(`- ${entry.text}${rest}`);
			items.push(memoryItem(entry.text, rest));
		}
		section("decisions", lines, items, "Decisions in force", 0, decisions.slice(0, 4).map((entry) => entry.id));
	}
	if (warnings.length > 0) {
		const lines = ["", "Warnings"];
		const items: BriefItem[] = [];
		for (const entry of warnings.slice(0, 4)) {
			const rest = ` (${entry.writer}, ${relativeTime(entry.created)})${staleness(entry)}`;
			lines.push(`- ${entry.text}${rest}`);
			items.push(memoryItem(entry.text, rest));
		}
		section("warnings", lines, items, "Warnings", 0, warnings.slice(0, 4).map((entry) => entry.id));
	}

	// uplift-4 S5: the recall snapshot, from a cache read the caller injected; the brief never
	// reaches a plane. Only a fresh-enough snapshot becomes a section, so a cold, stale or
	// failed read simply omits it. It sits before the empty check: a brief with recalled
	// context is not the first session here.
	if (recallRead !== null) {
		const recalled = await recallRead;
		if (recalled !== null && snapshotState(recalled, now(), options.recall?.ttlS ?? 0) === "fresh") {
			sections.push(recallSection(recalled, now()));
		}
	}
	// F2: the warehouse line, from a coverage read the caller injected; the brief never reaches
	// a plane. It sits right after the recall section (or at that same late position when there
	// is none), before the empty check for the same reason recall does, and a failed or late
	// read simply omits it. The caller passes the reader only under `enforce`.
	if (options.warehouse !== undefined) {
		const snap = await readWarehouseSnapshot(options.warehouse, WAREHOUSE_BRIEF_CAP_MS);
		if (snap !== null) {
			const lines = formatWarehouseSnapshot(snap, now());
			section("warehouse", lines, lines.map((text) => ({ text })));
			options.noteWarehouse?.("included");
		} else {
			options.noteWarehouse?.("absent");
		}
	}
	options.noteSubjects?.(
		memory.flatMap((entry) => ((entry.kind === "decision" || entry.kind === "warning") && typeof entry.subject === "string" && entry.subject.length > 0 ? [entry.subject] : [])),
	);

	for (const entry of memory) {
		if (!entry.needs_reverification) deadlines.push(entry.reverify_after);
		// A cached brief must not outlive an entry's lifetime either: at `expires_at`
		// the index would hide (enforce) or mark (report) it, and the brief should too.
		if (entry.expired !== true) deadlines.push(entry.expires_at);
	}

	if (sections.length === 1) {
		const first = `No substrate history for this repo yet. You are the first ${surface} session here.`;
		section("empty", [first], [{ text: first }]);
	}
	// Phase 98: the immediate drift snapshot (Wave B per-active-loop form).
	// The ledger-behind probe reads this compose's own outcome (the Greptime
	// "recent actions" read failed or it did not; no Greptime source means
	// unknown, never a claim). Explicit readers in options.drift win over
	// these layer defaults. The section is never silently absent: with no
	// known signal the lines render as `unknown`, and a clean, fresh
	// reconcile renders exactly one human line. The lines join the sections
	// after every read has settled.
	if (options.drift !== undefined) {
		const snap = readDriftSnapshot({
			readLedgerBehind: () => (sources.greptime === null ? null : failed.has("recent actions")),
			...options.drift,
		});
		const lines = formatDriftSnapshot(snap, generatedAtMs);
		section("drift", lines, lines.map((text) => ({ text })));
	}
	// The docs-plane snapshot, from a local-state reader the caller injected;
	// the brief never fetches LightRAG on this path. Absent or faulty reader:
	// no section, exactly today's text.
	if (options.docs !== undefined) {
		const snap = readDocsSnapshot(options.docs);
		if (snap !== null) {
			const lines = formatDocsSnapshot(snap, generatedAtMs);
			section("docs", lines, lines.map((text) => ({ text })));
		}
	}
	// The Anda Nexus snapshot (A1), from local client state the caller injected;
	// the brief never fetches the nexus on this path. Absent, unconfigured, or
	// faulty reader: no section, exactly today's text.
	if (options.anda !== undefined) {
		const snap = readAndaSnapshot(options.anda);
		if (snap !== null) {
			const lines = formatAndaSnapshot(snap);
			section("anda", lines, lines.map((text) => ({ text })));
		}
	}
	// MF13 (`SUBSTRATE_ANDA_BRIEF`): the Anda cognitive section, from the recall read under the brief's recall cap. Absent, late, failed or
	// empty: no section, exactly today's text.
	if (andaRecallRead !== null) {
		const output = await andaRecallRead;
		const lines = output === null ? [] : renderBriefSection(output, { tokenBudget: ANDA_BRIEF_TOKEN_BUDGET });
		if (lines.length > 0) section("anda", lines, lines.map((text) => ({ text })));
	}
	// The Realm daemon socket line (D16), from local state the caller injected.
	// Absent or unresolved reader: no section, exactly today's text.
	if (options.realm !== undefined) {
		const lines = realmSocketLines(options.realm);
		if (lines.length > 0) section("realm", lines, lines.map((text) => ({ text })));
	}
	// The Hindsight bank-coverage line (E24), from the cached inventory probe
	// the caller injected; memory only, never a plane call on this path.
	// Absent or misshapen reader: no section, exactly today's text.
	if (options.hindsightBanks !== undefined) {
		const lines = hindsightBankLines(options.hindsightBanks);
		if (lines.length > 0) section("hindsight-banks", lines, lines.map((text) => ({ text })));
	}


	deadline.clear();
	for (const source of BRIEF_SOURCES) {
		if (failed.has(source)) noteReadFailed?.(source);
	}
	noteRefreshAt?.(earliestRefreshAt(deadlines));
	return sections;
}

/**
 * The recent-actions statement. Exported so a test can read the bound without
 * a ledger; the SQL itself stays in this file (store lock). `since` is the
 * ISO form `queryEvents` already compares `ts` against on the live store.
 * `backslashEscapes` is the client's dialect (`GreptimeClient.escapesBackslashes`): the repo is stored in the form that
 * dialect writes, so it is matched in that same form.
 */
export function recentActionsSql(repo: string, sinceMs: number, backslashEscapes = true, withId = false): string {
	return `SELECT ${withId ? `"id", ` : ""}"ts", "surface", "summary", "node_id", "step" FROM "agent_events"
				 WHERE "repo" = ${quote(normalizeIdentifier(repo) ?? repo, backslashEscapes)} AND "kind" NOT IN ('session.start','session.end')
				 AND "ts" >= ${quote(new Date(sinceMs).toISOString(), backslashEscapes)}
				 ORDER BY "ts" DESC LIMIT ${RECENT_ACTION_LIMIT}`;
}

/**
 * Per-brief trace chain (phase 98 U1). One id is minted per brief response
 * (`tr_` + 26 `[0-9a-z]`, the repo's id style) and the caller links responses
 * by echoing the last id it saw: the next answer carries that id in
 * `past_trace_ids` (bounded to the last 5). The chain is stateless — the
 * server stores nothing and the client carries the linkage, so a caller that
 * sends no id starts a fresh chain that is still valid. No new storage.
 *
 * Transport contract (documented choice — explicit params, NOT an
 * `If-None-Match`-style header): `If-None-Match` is already the ETag cache
 * validator on both doors (`POST /brief` header, `memory_brief`
 * `if_none_match` argument), and overloading it would conflate "skip this
 * unchanged text" with "link this answer to that one" — a 304 carries no text
 * yet still mints a fresh trace and links it. So the chain rides explicit
 * params instead: request `last_trace_id` (+ `past_trace_ids`), answered as
 * `X-Substrate-Trace` / `X-Substrate-Trace-Past` headers on REST and
 * `trace_id` / `past_trace_ids` in MCP `structuredContent`.
 *
 * The trace never enters the brief text (and so never the ETag): every answer
 * with the same text keeps the same tag and 304s keep working, which the
 * untouched fast-path equality tests (`other.text() === text`,
 * `rest.text() === tool.text`) pin down.
 */
/** Header carrying the fresh id on every `POST /brief` answer, 304s included. */
export const BRIEF_TRACE_HEADER = "x-substrate-trace";
/** Header carrying the linked chain on `POST /brief`, comma-joined; absent when the chain just started. */
export const BRIEF_TRACE_PAST_HEADER = "x-substrate-trace-past";
/** How many linked ids an answer carries at most. */
export const MAX_BRIEF_TRACE_PAST = 5;
/** `tr_` + 26 `[0-9a-z]`. */
export const BRIEF_TRACE_ID_RE = /^tr_[0-9a-z]{26}$/;
const BRIEF_TRACE_ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyz";

/** Mint one fresh trace id. Random per response; never derived from the text, so tags stay stable. */
export function mintBriefTraceId(): string {
	const bytes = randomBytes(26);
	let id = "tr_";
	for (const byte of bytes) id += BRIEF_TRACE_ALPHABET[byte % BRIEF_TRACE_ALPHABET.length];
	return id;
}

/** Whether `value` is a well-formed trace id; anything else is ignored, never an error (fail-open, like the brief). */
export function isBriefTraceId(value: unknown): value is string {
	return typeof value === "string" && BRIEF_TRACE_ID_RE.test(value);
}

/** The chain a caller offers: the last id it saw, plus any older ones it still holds. */
export interface BriefTraceInput {
	last_trace_id?: unknown;
	past_trace_ids?: unknown;
}

/** One answer's chain: its fresh id, and the bounded linkage the caller offered. */
export interface BriefTraceChain {
	trace_id: string;
	past_trace_ids: string[];
}

/**
 * Link one answer into the caller's chain. Sanitises (well-formed ids only,
 * order kept, de-duplicated), appends a well-formed `last_trace_id`, trims to
 * the last `MAX_BRIEF_TRACE_PAST`, and mints the answer's own id. No linkage
 * offered (or none well-formed) is a fresh chain: a new id and an empty past.
 */
export function chainBriefTrace(input: BriefTraceInput = {}): BriefTraceChain {
	const past: string[] = [];
	if (Array.isArray(input.past_trace_ids)) {
		for (const id of input.past_trace_ids) {
			if (isBriefTraceId(id) && !past.includes(id)) past.push(id);
		}
	}
	if (isBriefTraceId(input.last_trace_id) && !past.includes(input.last_trace_id)) past.push(input.last_trace_id);
	return { trace_id: mintBriefTraceId(), past_trace_ids: past.slice(-MAX_BRIEF_TRACE_PAST) };
}
