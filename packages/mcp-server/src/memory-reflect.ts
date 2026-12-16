/**
 * Scheduled memory consolidation (MF9, `SUBSTRATE_MEMORY_REFLECT`).
 *
 * Once a day this summarises the previous UTC day's durable memories (`decision` and `fact` entries) into one
 * observation per scope, written back through the governed write path as a `fact` by the `substrate` writer.
 *
 * Hindsight reflect: the pinned client (`planes/hindsight.ts`, 0.9.1) exposes retain, recall, documents, banks and
 * the mental-model refresh. It exposes no reflect operation, and no Hindsight client source or OpenAPI document is
 * vendored in this repository, so the endpoint cannot be verified against the pin. The consolidation is therefore
 * composed client-side from the governed index, which is the source of truth for these memories anyway.
 *
 * What each observation carries: `consolidated_from`, the sorted ids of the source entries it summarises, and
 * `source_event_seq`, the newest source's `created` time in epoch milliseconds (an integer watermark: ledger events
 * carry no sequence number in this codebase). Both ride on the ledger note the pass emits for each newly written
 * observation, so the link is append-only and survives a rebuild of the index.
 *
 * Idempotence: the observation's idempotency key is a hash of its scope, day, source ids and text. A rerun over the
 * same window with the same sources replays that key, so the store dedupes it and writes no new row. Source
 * entries are read and never written, updated or superseded.
 *
 * Fail-open, like every host job: a pass that throws is logged and the next pass still runs. Nothing here writes
 * unless a caller starts a pass, and the service starts none unless `SUBSTRATE_MEMORY_REFLECT` is on.
 */
import { canonicalJson, sha256Hex } from "./event.ts";
import { redact } from "./redact.ts";
import type { TimerApi } from "./metrics-history.ts";
import type {
	EventInput,
	MemoryEntry,
	MemoryKind,
	MemoryReadOptions,
	MemorySearch,
	MemorySearchCursor,
	MemorySearchPage,
	MemoryWriteRequest,
	MemoryWriteResult,
} from "./types.ts";

/** The writer every observation is written under. A known surface, granted `fact` in `repo` and `global` scope. */
export const REFLECT_WRITER = "substrate";
/** The ledger action every newly written observation's note carries (`payload.action`). */
export const REFLECT_ACTION = "memory.reflect.consolidate";
/** One pass a day, no jitter. */
export const REFLECT_INTERVAL_MS = 24 * 60 * 60 * 1000;
/** The durable kinds a consolidation summarises. Observations are `fact`s by writer `substrate`, which is excluded. */
export const REFLECT_SOURCE_KINDS: readonly MemoryKind[] = ["decision", "fact"];
/** Most source entries one observation summarises per scope, newest first. Keeps the observation well under the write cap. */
const MAX_SOURCES_PER_SCOPE = 25;
/** Longest source excerpt one observation line carries. */
const MAX_SOURCE_LINE_CHARS = 120;
const DAY_MS = 24 * 60 * 60 * 1000;
/** Most standing entries one maintenance pass judges. A pass over more sees the newest of them only. */
export const MAINTENANCE_MAX_ROWS = 5_000;
/** The index read's page size, and the most pages one scan reads: a scan is bounded however large the index is. */
const READ_PAGE = 200;
const READ_MAX_PAGES = 40;

/** The one index method the passes read through. Structural, so the index store and a test fake both fit. */
export interface EntryReader {
	searchMemoryPage(search: MemorySearch, read?: MemoryReadOptions): Promise<MemorySearchPage>;
}

/**
 * Standing entries (superseded and forgotten rows excluded by the index) created at or after `sinceMs` and before
 * `untilMs`, newest first, at most `maxRows`. Pages through the index newest-first and stops at the first entry older
 * than `sinceMs`, or after {@link READ_MAX_PAGES} pages. Read only.
 */
export async function readStandingEntries(reader: EntryReader, bounds: { sinceMs: number; untilMs: number; maxRows: number }): Promise<MemoryEntry[]> {
	const entries: MemoryEntry[] = [];
	let cursor: MemorySearchCursor | null = null;
	for (let page = 0; page < READ_MAX_PAGES && entries.length < bounds.maxRows; page += 1) {
		const next: MemorySearchPage = await reader.searchMemoryPage({
			query: "",
			limit: READ_PAGE,
			...(cursor === null ? {} : { before: cursor.before, beforeId: cursor.before_id }),
		});
		for (const entry of next.entries) {
			const at = formationMs(entry);
			if (at >= bounds.untilMs) continue;
			if (at < bounds.sinceMs) return entries;
			if (entries.length < bounds.maxRows) entries.push(entry);
		}
		if (next.next === null) break;
		cursor = next.next;
	}
	return entries;
}

/** A complete UTC day: the day before `now`, as `[startMs, endMs)`. A complete day reads the same sources on every rerun. */
export interface ReflectWindow {
	day: string;
	startMs: number;
	endMs: number;
}

export function reflectWindow(now: Date): ReflectWindow {
	const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
	const startMs = today - DAY_MS;
	return { day: new Date(startMs).toISOString().slice(0, 10), startMs, endMs: today };
}

/** One observation to write: its scope and text, its lineage, and the key that dedupes it. */
export interface Observation {
	scope: string;
	day: string;
	text: string;
	consolidated_from: string[];
	source_event_seq: number;
	idempotency_key: string;
}

function formationMs(entry: Pick<MemoryEntry, "created">): number {
	const ms = Date.parse(entry.created);
	return Number.isNaN(ms) ? 0 : ms;
}

/** Only the scopes a `substrate` observation may be written into: global, repo and graph. Agent and person memories never leave their scope. */
function consolidatableScope(scope: string): boolean {
	return scope === "global" || scope.startsWith("repo:") || scope.startsWith("graph:");
}

function consolidatable(entry: MemoryEntry, window: ReflectWindow): boolean {
	if (!REFLECT_SOURCE_KINDS.includes(entry.kind)) return false;
	if (entry.writer === REFLECT_WRITER) return false;
	if (entry.superseded_by !== undefined) return false;
	if (!consolidatableScope(entry.scope)) return false;
	if (entry.text.trim() === "") return false;
	const at = formationMs(entry);
	return at >= window.startMs && at < window.endMs;
}

/**
 * The observations `entries` produce over `window`. Sources outside the window, of other kinds, written by
 * `substrate` or in an agent or person scope are skipped. Per scope, the newest {@link MAX_SOURCES_PER_SCOPE}
 * sources are summarised, in formation order. Output is ordered by scope and never depends on input order.
 */
export function consolidate(entries: readonly MemoryEntry[], window: ReflectWindow): Observation[] {
	const groups = new Map<string, MemoryEntry[]>();
	for (const entry of entries) {
		if (!consolidatable(entry, window)) continue;
		const group = groups.get(entry.scope);
		if (group === undefined) groups.set(entry.scope, [entry]);
		else group.push(entry);
	}
	const observations: Observation[] = [];
	for (const scope of [...groups.keys()].sort()) {
		const newest = [...(groups.get(scope) ?? [])]
			.sort((a, b) => formationMs(b) - formationMs(a) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
			.slice(0, MAX_SOURCES_PER_SCOPE)
			.sort((a, b) => formationMs(a) - formationMs(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
		const consolidatedFrom = newest.map((entry) => entry.id).sort();
		const lines = newest.map((entry) => `- ${entry.text.replace(/\s+/g, " ").trim().slice(0, MAX_SOURCE_LINE_CHARS)}`);
		const text = [`Observed on ${window.day} in ${scope} from ${newest.length} memories:`, ...lines].join("\n");
		observations.push({
			scope,
			day: window.day,
			text,
			consolidated_from: consolidatedFrom,
			source_event_seq: Math.max(...newest.map(formationMs)),
			idempotency_key: `reflect:${sha256Hex(canonicalJson({ scope, day: window.day, consolidated_from: consolidatedFrom, text }))}`,
		});
	}
	return observations;
}

export interface ReflectPassDeps {
	/** The index's entries formed in `[startMs, endMs)`, newest first. Read only. */
	listSources: (startMs: number, endMs: number) => Promise<readonly MemoryEntry[]>;
	/** The governed write path (`Substrate.writeMemory`). */
	writeMemory: (request: MemoryWriteRequest) => Promise<MemoryWriteResult>;
	/** Records the ledger note for a newly written observation. */
	emit: (event: EventInput) => Promise<unknown>;
}

/** What one pass did. `deduplicated` observations were already written by an earlier pass over the same sources. */
export interface ReflectPass {
	day: string;
	written: number;
	deduplicated: number;
	refused: number;
}

/**
 * One consolidation pass over the previous UTC day. Each observation goes through `writeMemory` under its content
 * key. A newly written one gets a ledger note carrying its `consolidated_from` and `source_event_seq`; a
 * deduplicated or refused one gets no note.
 */
export async function runReflectPass(deps: ReflectPassDeps, now: Date): Promise<ReflectPass> {
	const window = reflectWindow(now);
	const observations = consolidate(await deps.listSources(window.startMs, window.endMs), window);
	let written = 0;
	let deduplicated = 0;
	let refused = 0;
	for (const observation of observations) {
		const result = await deps.writeMemory({
			scope: observation.scope,
			kind: "fact",
			text: observation.text,
			writer: REFLECT_WRITER,
			idempotency_key: observation.idempotency_key,
		});
		if (result.outcome !== "accepted" || !result.verified_persisted) {
			refused += 1;
			continue;
		}
		if (result.deduplicated === true) {
			deduplicated += 1;
			continue;
		}
		written += 1;
		await deps
			.emit({
				surface: REFLECT_WRITER,
				kind: "note",
				summary: `memory consolidated: ${observation.scope} ${observation.day}`,
				payload: {
					action: REFLECT_ACTION,
					entry_id: result.entry?.id ?? null,
					scope: observation.scope,
					day: observation.day,
					consolidated_from: observation.consolidated_from,
					source_event_seq: observation.source_event_seq,
				},
			})
			.catch(() => undefined);
	}
	return { day: window.day, written, deduplicated, refused };
}

export interface MemoryReflectJobDeps {
	/** The passes to run on each tick, in order. Each one settles on its own: a throw is logged and the next still runs. */
	passes: ReadonlyArray<() => Promise<unknown>>;
	/** One stderr line per failed pass, carrying a redacted reason. */
	log?: (line: string) => void;
	timers?: TimerApi;
}

/**
 * The host timer that runs the maintenance passes. One pass at a time: a tick while one runs starts nothing.
 * Built only by {@link createMemoryReflectJob}, which returns null when there is nothing to run.
 */
export class MemoryReflectJob {
	private readonly deps: MemoryReflectJobDeps;
	private readonly timers: TimerApi;
	private handle: { unref(): unknown } | null = null;
	private pass: Promise<void> | null = null;

	constructor(deps: MemoryReflectJobDeps) {
		this.deps = deps;
		this.timers = deps.timers ?? { setInterval: (handler, ms) => setInterval(handler, ms), clearInterval: (handle) => clearInterval(handle as Parameters<typeof clearInterval>[0]) };
	}

	/** Arm the timer. The first tick is one interval after start, never at boot. Returns false when already armed. */
	start(): boolean {
		if (this.handle !== null) return false;
		this.handle = this.timers.setInterval(() => void this.run(), REFLECT_INTERVAL_MS);
		this.handle.unref();
		return true;
	}

	/** Clear the timer. A pass in flight finishes; {@link flush} awaits it. */
	stop(): void {
		if (this.handle === null) return;
		this.timers.clearInterval(this.handle);
		this.handle = null;
	}

	/** Resolves when the pass in flight, if any, has finished. */
	async flush(): Promise<void> {
		await this.pass;
	}

	private run(): Promise<void> {
		this.pass ??= this.runPasses().finally(() => {
			this.pass = null;
		});
		return this.pass;
	}

	private async runPasses(): Promise<void> {
		for (const pass of this.deps.passes) {
			try {
				await pass();
			} catch (cause) {
				this.deps.log?.(`memory maintenance pass failed: ${redact(String(cause))}`);
			}
		}
	}
}

/** The job for the passes that are on, or null when there are none: no timer is armed and nothing reads or writes. */
export function createMemoryReflectJob(passes: ReadonlyArray<() => Promise<unknown>>, deps: Omit<MemoryReflectJobDeps, "passes"> = {}): MemoryReflectJob | null {
	if (passes.length === 0) return null;
	return new MemoryReflectJob({ ...deps, passes });
}
