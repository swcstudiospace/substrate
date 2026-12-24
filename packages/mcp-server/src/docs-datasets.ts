/**
 * DOCS-03: dataset resolve-by-name, refresh triggers and the skills-sync
 * degradation (D25-06, D25-07).
 *
 * Existing datasets are reused by name; creation happens only on a
 * name-miss with the pinned embedding model. Refresh records a version per
 * dataset and keeps the last five. The `agent-skills` refresh is driven by
 * skills-sync fast-forward evidence. With the sync unit not yet live there
 * is no evidence, so search marks `agent-skills` citations with the age of
 * the pin they are served from (`degradedDatasets` in `service.ts`).
 *
 * The hook has no timer and no surface: the sync tick's projection step
 * calls `noteSkillsSyncFastForward`, and search consults `isSyncLive`.
 *
 * uplift-2 R6: the version store is still a Map, but it now round-trips
 * through the docs state file (`versionsToJson` / `versionsFromJson`) so
 * pins and the merge-trigger's idempotency survive a restart, and every
 * reader of `GET /api/v1/datasets` goes through a `DatasetListSource` — in
 * production the 60 s `DatasetListCache`, invalidated by a create or a
 * failed list — instead of fetching the tenant's list per call.
 */
import type { DatasetListOutcome, FetchLike } from "./planes/docs-wire.ts";
type PlaneConfig = { url: string; apiKey: string };
import type { DatasetPin } from "./docs-search.ts";
import type { DocsBackend } from "./config.ts";
import type { EventInput, Surface } from "./types.ts";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { CORPUS_DATASET } from "@substrate/corpus";
import { gitLayout } from "./planning/checkout.ts";
import type { PlanningCheckout } from "./planning/config.ts";
import type { PlanningFs } from "./planning/index.ts";

/** The dataset the skills-sync fast-forward refreshes. The skills library is not a planning root, so it is named here. */
export const SKILLS_DATASET = "agent-skills";

/**
 * The docs datasets the planning roots name: one LightRAG dataset per repo, named by the repo's directory under the repos
 * root (`~/src/repos`). A checkout attributes to its repo through its git common directory, so a linked worktree lands on
 * the repo it was cut from, wherever it is checked out. A checkout that cannot be attributed (no readable git data, a
 * common directory not named `.git`, or a repo outside the repos root) gets a dataset of its own, named by its key.
 */
export interface PlanningDatasetRegistry {
	/** The dataset each checkout's records are filed under, keyed by `PlanningCheckout.key`. */
	readonly datasetOf: ReadonlyMap<string, string>;
	/** Every dataset the planning roots name: sorted, without repeats. */
	readonly datasets: readonly string[];
}

/** Derived once at startup from the configured checkouts. Never throws: a checkout that cannot be read keeps its own dataset. */
export async function planningDatasetRegistry(
	checkouts: readonly PlanningCheckout[],
	fs: PlanningFs,
	reposRoot: string = join(homedir(), "src", "repos"),
): Promise<PlanningDatasetRegistry> {
	const repos = resolve(reposRoot);
	const datasetOf = new Map<string, string>();
	for (const checkout of checkouts) datasetOf.set(checkout.key, await datasetOfCheckout(checkout, fs, repos));
	return { datasetOf, datasets: [...new Set(datasetOf.values())].sort() };
}

/** Longest one checkout's git layout read may stall the registry before it keeps its own dataset. */
const OWNER_OF_TIMEOUT_MS = 5000;

async function datasetOfCheckout(checkout: PlanningCheckout, fs: PlanningFs, reposRoot: string): Promise<string> {
	const { promise: timeoutOutcome, resolve: resolveTimeout } = Promise.withResolvers<null>();
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		resolveTimeout(null);
	}, OWNER_OF_TIMEOUT_MS);
	try {
		const owner = await Promise.race([ownerOf(checkout.root, fs), timeoutOutcome]);
		if (timedOut) process.stderr.write(`[docs-datasets] owner lookup timed out for checkout ${checkout.root}; using key fallback\n`);
		return owner !== null && dirname(owner) === reposRoot ? basename(owner) : checkout.key;
	} finally {
		clearTimeout(timer);
	}
}

/** The checkout directory that owns this checkout's git common directory, or null when it cannot be named. */
async function ownerOf(root: string, fs: PlanningFs): Promise<string | null> {
	try {
		const layout = await gitLayout(fs, root);
		if (!layout.ok || basename(layout.commonDir) !== ".git") return null;
		return dirname(layout.commonDir);
	} catch {
		// gitLayout throws on an I/O failure. One unreadable checkout must not fail startup: it keeps its own dataset.
		return null;
	}
}

/**
 * Every dataset a docs call may name: the planning repos, plus the skills library and the corpus, which no planning root
 * names and which are therefore always known. Sorted.
 */
export function knownDatasets(registry: PlanningDatasetRegistry): readonly string[] {
	return [...new Set([...registry.datasets, SKILLS_DATASET, CORPUS_DATASET])].sort();
}

/** How many versions each dataset keeps (D25-06). */
export const DATASET_VERSION_RETENTION = 5;

export interface DatasetVersion {
	dataset: string;
	dataset_id: string;
	version: string;
	commit: string;
	content_sha256: string;
	ingested_at: string;
	/** The backend whose index this version describes: a version completes a replay only under that backend. */
	backend: DocsBackend;
}

/** Per-dataset version lists, newest last. */
export type VersionStore = Map<string, DatasetVersion[]>;

export function createVersionStore(): VersionStore {
	return new Map<string, DatasetVersion[]>();
}

/** Record a version, keeping the last five per dataset (D25-06). */
export function recordVersion(store: VersionStore, version: DatasetVersion): DatasetVersion[] {
	const kept = [...(store.get(version.dataset) ?? []), version].slice(-DATASET_VERSION_RETENTION);
	store.set(version.dataset, kept);
	return kept;
}

/** The newest recorded version for a dataset, if any. */
export function latestVersion(store: VersionStore, dataset: string): DatasetVersion | undefined {
	const versions = store.get(dataset) ?? [];
	return versions[versions.length - 1];
}

/**
 * The newest version `backend` recorded for a dataset. A version completes a replay only under the backend that
 * indexed it: a lightrag record says nothing about what LightRAG holds, so a LightRAG replay finds none and uploads.
 */
export function latestVersionFor(store: VersionStore, dataset: string, backend: DocsBackend): DatasetVersion | undefined {
	const versions = store.get(dataset) ?? [];
	for (let i = versions.length - 1; i >= 0; i -= 1) {
		const version = versions[i];
		if (version?.backend === backend) return version;
	}
	return undefined;
}

/**
 * The dataset list LightRAG reads, with no lightrag round trip. Each listed dataset's id is `idOf(name)`: the identity its
 * records are keyed under. A LightRAG record keyed by lightrag's id could not be found again by the LightRAG plane, so the
 * default id is the name. The normal refresh passes the identity the migration replay keys by, so a record either writes is
 * the record the other reads. Sorted by name: search attributes every citation to the first dataset and keys its cache on
 * the sorted set, so the first must not depend on the caller's order.
 */
export function lightragSearchDatasets(names: readonly string[], idOf: (name: string) => string = (name) => name): DatasetListOutcome {
	return { ok: true, datasets: [...names].sort().map((name) => ({ id: idOf(name), name })) };
}

/** The search pin a recorded version files under. */
function pinOf(version: DatasetVersion): DatasetPin {
	return { dataset: version.dataset, dataset_id: version.dataset_id, version: version.version, commit: version.commit, ingested_at: version.ingested_at };
}

/**
 * The search pins for every dataset that has a version `backend` recorded, keyed by the dataset id that version
 * recorded. A pin from another backend's version would name a dataset the searched plane does not hold.
 */
export function pinsFromVersions(store: VersionStore, backend: DocsBackend): Record<string, DatasetPin> {
	const pins: Record<string, DatasetPin> = {};
	for (const dataset of store.keys()) {
		const latest = latestVersionFor(store, dataset, backend);
		if (latest) pins[latest.dataset_id] = pinOf(latest);
	}
	return pins;
}

/**
 * The search pins the LightRAG path reads, filed under each wanted name: the id `lightragSearchDatasets` gives the
 * dataset. A name with no version `backend` recorded has no pin.
 */
export function pinsByName(store: VersionStore, names: readonly string[], backend: DocsBackend): Record<string, DatasetPin> {
	const pins: Record<string, DatasetPin> = {};
	for (const name of names) {
		const latest = latestVersionFor(store, name, backend);
		if (latest) pins[name] = pinOf(latest);
	}
	return pins;
}

/**
 * The version lists as the docs state file stores them (`versions` member
 * of the v2 file): one JSON object keyed by dataset name.
 */
export function versionsToJson(store: VersionStore): Record<string, DatasetVersion[]> {
	return Object.fromEntries(store);
}

/** The version store a state file's `versions` member describes; malformed rows are skipped. */
export function versionsFromJson(value: unknown): VersionStore {
	const store = createVersionStore();
	if (value === null || typeof value !== "object" || Array.isArray(value)) return store;
	for (const [dataset, rows] of Object.entries(value)) {
		if (!Array.isArray(rows)) continue;
		const kept: DatasetVersion[] = [];
		for (const row of rows) {
			if (row === null || typeof row !== "object") continue;
			const candidate = row as Record<string, unknown>;
			const rawBackend: unknown = candidate.backend;
			const backend: DocsBackend | null = rawBackend === undefined || rawBackend === "lightrag" ? "lightrag" : rawBackend === "index" ? "index" : null;
			if (
				typeof candidate.dataset !== "string" ||
				typeof candidate.dataset_id !== "string" ||
				typeof candidate.version !== "string" ||
				typeof candidate.commit !== "string" ||
				typeof candidate.content_sha256 !== "string" ||
				typeof candidate.ingested_at !== "string" ||
				backend === null
			) {
				continue;
			}
			kept.push({
				dataset: candidate.dataset,
				dataset_id: candidate.dataset_id,
				version: candidate.version,
				commit: candidate.commit,
				content_sha256: candidate.content_sha256,
				ingested_at: candidate.ingested_at,
				backend,
			});
		}
		if (kept.length > 0) store.set(dataset, kept.slice(-DATASET_VERSION_RETENTION));
	}
	return store;
}

// uplift-4 S7 — accepted merge-trigger bookkeeping

/** How many accepted triggers each dataset keeps in the state file. */
export const DATASET_TRIGGER_RETENTION = 20;

/**
 * Rows read from the tail of a stored trigger list. Enforced while reading,
 * so a state file holding thousands of bogus rows costs a bounded scan and
 * never a bounded-after-the-fact copy.
 */
export const TRIGGER_SCAN_MAX = 4 * DATASET_TRIGGER_RETENTION;

/** Longest commit, hash or timestamp string a stored trigger may carry; a longer one is not a trigger. */
export const TRIGGER_FIELD_MAX = 200;

/** One accepted `POST /docs/merge-trigger`: what was asked for, and when this process accepted it. */
export interface AcceptedTrigger {
	commit: string;
	content_sha256: string;
	received_at: string;
}

/** Per-dataset accepted triggers, oldest first, at most `DATASET_TRIGGER_RETENTION` each. */
export type TriggerStore = Map<string, AcceptedTrigger[]>;

export function createTriggerStore(): TriggerStore {
	return new Map<string, AcceptedTrigger[]>();
}

/**
 * Record an accepted trigger. The same commit and hash again (a webhook
 * retry) moves to the newest position but keeps its first `received_at`:
 * the lag is measured from the first acceptance, so a retry loop cannot
 * keep a missed ingest looking young.
 */
export function recordTrigger(store: TriggerStore, dataset: string, trigger: AcceptedTrigger): AcceptedTrigger[] {
	const held = store.get(dataset) ?? [];
	const same = held.find((entry) => entry.commit === trigger.commit && entry.content_sha256 === trigger.content_sha256);
	const next = { ...trigger, ...(same !== undefined ? { received_at: same.received_at } : {}) };
	const kept = [...held.filter((entry) => entry !== same), next].slice(-DATASET_TRIGGER_RETENTION);
	store.set(dataset, kept);
	return kept;
}

/**
 * The trigger lists as the state file stores them: one object keyed by
 * dataset, empty lists left out, so a run that never accepted a trigger
 * writes no `triggers` member at all. Undefined when there is nothing to store.
 */
export function triggersToJson(store: TriggerStore): Record<string, AcceptedTrigger[]> | undefined {
	const entries = [...store].filter(([, list]) => list.length > 0);
	return entries.length === 0 ? undefined : Object.fromEntries(entries);
}

/**
 * The trigger store a state file's `triggers` member describes. Only the
 * named `datasets` are read (`Object.hasOwn`, never `in`),
 * each list is scanned from its tail for at most `TRIGGER_SCAN_MAX` rows,
 * and a malformed, oversized or unparseable row is skipped. Never throws.
 */
export function triggersFromJson(value: unknown, datasets: readonly string[]): TriggerStore {
	const store = createTriggerStore();
	if (value === null || typeof value !== "object" || Array.isArray(value)) return store;
	for (const dataset of datasets) {
		if (!Object.hasOwn(value, dataset)) continue;
		const rows: unknown = (value as Record<string, unknown>)[dataset];
		if (!Array.isArray(rows)) continue;
		const kept: AcceptedTrigger[] = [];
		const floor = Math.max(0, rows.length - TRIGGER_SCAN_MAX);
		for (let index = rows.length - 1; index >= floor && kept.length < DATASET_TRIGGER_RETENTION; index -= 1) {
			const row: unknown = rows[index];
			if (row === null || typeof row !== "object") continue;
			const candidate = row as Record<string, unknown>;
			const { commit, content_sha256: sha, received_at: receivedAt } = candidate;
			if (
				typeof commit !== "string" ||
				typeof sha !== "string" ||
				typeof receivedAt !== "string" ||
				commit.length === 0 ||
				sha.length === 0 ||
				commit.length > TRIGGER_FIELD_MAX ||
				sha.length > TRIGGER_FIELD_MAX ||
				receivedAt.length > TRIGGER_FIELD_MAX ||
				!Number.isFinite(Date.parse(receivedAt))
			) {
				continue;
			}
			kept.push({ commit, content_sha256: sha, received_at: receivedAt });
		}
		if (kept.length > 0) store.set(dataset, kept.reverse());
	}
	return store;
}

const DATASET_EMBEDDING_MODEL = "tei-bge-small";
const DATASET_CHUNK_METHOD = "naive";
const DATASET_LIST_PAGE_SIZE = 100;

async function callPlane(
	config: PlaneConfig,
	fetchImpl: FetchLike | undefined,
	path: string,
	init: { method: string; body?: string; timeoutMs: number },
): Promise<{ ok: true; body: unknown } | { ok: false; reason: string }> {
	const fetcher = fetchImpl ?? fetch;
	let response: Response;
	try {
		response = await fetcher(`${config.url.replace(/\/+$/, "")}${path}`, {
			method: init.method,
			headers: { authorization: `Bearer ${config.apiKey}`, ...(init.body !== undefined ? { "content-type": "application/json" } : {}) },
			...(init.body !== undefined ? { body: init.body } : {}),
			signal: AbortSignal.timeout(init.timeoutMs),
		});
	} catch (cause) {
		return { ok: false, reason: `lightrag: ${cause instanceof Error ? cause.message : String(cause)}` };
	}
	if (!response.ok) return { ok: false, reason: `lightrag ${response.status}` };
	let body: unknown;
	try {
		body = await response.json();
	} catch {
		return { ok: false, reason: "lightrag: response was not JSON" };
	}
	if (body !== null && typeof body === "object" && "code" in body) {
		const code = (body as Record<string, unknown>).code;
		if (code !== 0) {
			const message = typeof (body as Record<string, unknown>).message === "string" ? (body as Record<string, unknown>).message : "request failed";
			return { ok: false, reason: `lightrag: ${message}` };
		}
	}
	return { ok: true, body };
}

function readString(entry: object, ...names: string[]): string | undefined {
	for (const name of names) {
		if (name in entry) {
			const value = (entry as Record<string, unknown>)[name];
			if (typeof value === "string") return value;
		}
	}
	return undefined;
}

function dataOf(body: unknown): unknown {
	return body !== null && typeof body === "object" && "data" in body ? (body as Record<string, unknown>).data : body;
}

export async function listDatasets(config: PlaneConfig, fetchImpl: FetchLike | undefined = fetch, timeoutMs = 4000): Promise<DatasetListOutcome> {
	const answered = await callPlane(config, fetchImpl, `/api/v1/datasets?page=1&page_size=${DATASET_LIST_PAGE_SIZE}`, { method: "GET", timeoutMs });
	if (!answered.ok) return answered;
	const listed = dataOf(answered.body);
	if (!Array.isArray(listed)) return { ok: false, reason: "lightrag: unexpected dataset list shape" };
	const datasets: Array<{ id: string; name: string }> = [];
	for (const entry of listed) {
		if (entry === null || typeof entry !== "object") continue;
		const id = readString(entry, "id");
		const name = readString(entry, "name");
		if (id !== undefined && name !== undefined) datasets.push({ id, name });
	}
	return { ok: true, datasets };
}

async function listLocalDatasets(config: PlaneConfig, fetchImpl: FetchLike | undefined): Promise<DatasetListOutcome> {
	return listDatasets(config, fetchImpl);
}
 
 /**
  * Where a dataset list comes from. Production hands every reader the
  * `DatasetListCache`; the module tests and the default use the plane
  * directly, with nothing to invalidate.
  */
 export interface DatasetListSource {
 	list(config: PlaneConfig, fetchImpl: FetchLike | undefined): Promise<DatasetListOutcome>;
 	/** Forget the held list: after a create, or after a failed list. */
 	invalidate(): void;
 }
 
 export const DIRECT_DATASET_LIST: DatasetListSource = {
	list: (config, fetchImpl) => listLocalDatasets(config, fetchImpl),
 	invalidate: () => {},
 };

/** How long one dataset list serves search, ingest and refresh before it is fetched again. */
export const DATASET_LIST_TTL_MS = 60_000;

/**
 * The in-process dataset list, held for `DATASET_LIST_TTL_MS` after a
 * successful fetch (uplift-2 R6). A failed list is never held and drops
 * whatever was held, so a plane that just answered an error is asked again
 * on the next call rather than served from before the error; a create
 * drops it too, so the new dataset is discoverable at once. Concurrent
 * callers during a fetch share the one in-flight request.
 */
export class DatasetListCache implements DatasetListSource {
	private held: { datasets: readonly { id: string; name: string }[]; expiresAt: number } | null = null;
	private inflight: Promise<DatasetListOutcome> | null = null;
	/** Bumped by `invalidate`. A fetch that began under an older generation answers its own callers but never refills the hold. */
	private generation = 0;

	constructor(
		private readonly ttlMs: number = DATASET_LIST_TTL_MS,
		private readonly now: () => number = Date.now,
	) {}

	async list(config: PlaneConfig, fetchImpl: FetchLike | undefined): Promise<DatasetListOutcome> {
		const held = this.held;
		if (held && held.expiresAt > this.now()) return { ok: true, datasets: held.datasets.map((dataset) => ({ ...dataset })) };
		const outcome = await (this.inflight ?? this.startFetch(config, fetchImpl));
		return outcome.ok ? { ok: true, datasets: outcome.datasets.map((dataset) => ({ ...dataset })) } : outcome;
	}

	invalidate(): void {
		this.generation += 1;
		this.held = null;
		// An open fetch was asked before the change: the next reader asks again rather than joining it.
		this.inflight = null;
	}

	private startFetch(config: PlaneConfig, fetchImpl: FetchLike | undefined): Promise<DatasetListOutcome> {
		const generation = this.generation;
		const pending: Promise<DatasetListOutcome> = listLocalDatasets(config, fetchImpl)
			.then((outcome) => {
				if (generation === this.generation) {
					this.held = outcome.ok ? { datasets: outcome.datasets.map((dataset) => ({ ...dataset })), expiresAt: this.now() + this.ttlMs } : null;
				}
				return outcome;
			})
			.finally(() => {
				if (this.inflight === pending) this.inflight = null;
			});
		this.inflight = pending;
		return pending;
	}
}

export interface ResolvedDataset {
	name: string;
	id: string | null;
	created: boolean;
}

export interface ResolveDeps {
	config: PlaneConfig;
	fetchImpl?: FetchLike | undefined;
	/** Create on a name-miss. False rehearses discovery without creating (G2 owns real creation). */
	createOnMiss?: boolean;
	/** The dataset list reader; the plane directly when omitted. */
	datasets?: DatasetListSource;
}

export async function createDataset(
	config: PlaneConfig,
	name: string,
	fetchImpl: FetchLike | undefined = fetch,
	timeoutMs = 8000,
): Promise<{ ok: true; id: string } | { ok: false; reason: string }> {
	const answered = await callPlane(config, fetchImpl, "/api/v1/datasets", {
		method: "POST",
		body: JSON.stringify({ name, embedding_model: DATASET_EMBEDDING_MODEL, chunk_method: DATASET_CHUNK_METHOD }),
		timeoutMs,
	});
	if (!answered.ok) return answered;
	const data = dataOf(answered.body);
	const id = data !== null && typeof data === "object" ? readString(data, "id") : undefined;
	if (id === undefined) return { ok: false, reason: "lightrag: unexpected dataset shape" };
	return { ok: true, id };
}

/**
 * Discover-first resolve: match names against `GET /api/v1/datasets` and
 * create only on a name-miss (D25-06). A transport failure is a reason, not
 * a throw. A create invalidates the list source, so the next reader sees
 * the new dataset without waiting out the TTL.
 */
export async function resolveDatasets(
	deps: ResolveDeps,
	names: readonly string[],
): Promise<{ ok: true; datasets: ResolvedDataset[] } | { ok: false; reason: string }> {
	const source = deps.datasets ?? DIRECT_DATASET_LIST;
	const listed = await source.list(deps.config, deps.fetchImpl);
	if (!listed.ok) return { ok: false, reason: listed.reason };
	const datasets: ResolvedDataset[] = [];
	for (const name of names) {
		const match = listed.datasets.find((dataset) => dataset.name === name);
		if (match) {
			datasets.push({ name, id: match.id, created: false });
			continue;
		}
		if (deps.createOnMiss === false) {
			datasets.push({ name, id: null, created: false });
			continue;
		}
		const created = await createDataset(deps.config, name, deps.fetchImpl);
		source.invalidate();
		if (!created.ok) return { ok: false, reason: created.reason };
		datasets.push({ name, id: created.id, created: true });
	}
	return { ok: true, datasets };
}

export interface RefreshDeps {
	config: PlaneConfig;
	versions: VersionStore;
	emit: (event: EventInput) => Promise<unknown>;
	surface?: Surface | null;
	sessionId?: string;
	fetchImpl?: FetchLike;
	nowMs?: number;
	/** The dataset list reader; the plane directly when omitted. */
	datasets?: DatasetListSource;
}

/**
 * Refresh one dataset: resolve by name (creating on miss), then record the
 * version. Real product-dataset creation is a gated live step (G2), not
 * rehearsed away — the fake proves the convention, the operator approves
 * the deployment write.
 */
export async function refreshDataset(
	deps: RefreshDeps,
	input: { dataset: string; commit: string; content_sha256: string },
): Promise<{ ok: true; version: DatasetVersion; created: boolean } | { ok: false; reason: string }> {
	const resolved = await resolveDatasets({ config: deps.config, fetchImpl: deps.fetchImpl, ...(deps.datasets ? { datasets: deps.datasets } : {}) }, [input.dataset]);
	if (!resolved.ok) return { ok: false, reason: resolved.reason };
	const entry = resolved.datasets[0];
	if (!entry?.id) return { ok: false, reason: "unknown-dataset" };
	const prior = deps.versions.get(input.dataset) ?? [];
	const generation = prior.reduce((top, record) => {
		const n = Number(/^v(\d+)$/.exec(record.version)?.[1] ?? 0);
		return Math.max(top, Number.isFinite(n) ? n : 0);
	}, 0);
	const version: DatasetVersion = {
		dataset: input.dataset,
		dataset_id: entry.id,
		version: `v${generation + 1}`,
		commit: input.commit,
		content_sha256: input.content_sha256,
		ingested_at: new Date(deps.nowMs ?? Date.now()).toISOString(),
		backend: "lightrag",
	};
	recordVersion(deps.versions, version);
	await deps.emit({
		surface: deps.surface ?? "claude-code",
		kind: "note",
		summary: `docs dataset ${input.dataset} refreshed to ${version.version}`,
		session_id: deps.sessionId ?? `docs-refresh:${version.version}`,
		payload: {
			action: "docs.ingest",
			dataset_id: entry.id,
			version: version.version,
			commit: input.commit,
			content_sha256: input.content_sha256,
		},
	});
	return { ok: true, version, created: entry.created };
}

/**
 * Whether the Phase 22 skills-sync unit has produced fast-forward evidence.
 * The sync tick's projection step flips it via `noteSkillsSyncFastForward`;
 * until then the unit is not live and search marks `agent-skills` results with their pin age.
 */
export interface SkillsSyncTracker {
	fastForwardObserved: boolean;
}

export function createSkillsSyncTracker(): SkillsSyncTracker {
	return { fastForwardObserved: false };
}

/**
 * The refresh hook: call on sync fast-forward evidence (D25-07). No timer,
 * no surface — the tick calls this, and the first real fast-forward drives
 * the `agent-skills` refresh with no code change.
 */
export function noteSkillsSyncFastForward(tracker: SkillsSyncTracker): void {
	tracker.fastForwardObserved = true;
}

export function isSyncLive(tracker: SkillsSyncTracker): boolean {
	return tracker.fastForwardObserved;
}
