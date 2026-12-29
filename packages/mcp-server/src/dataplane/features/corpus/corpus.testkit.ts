/** A corpus server over the corpus test fakes, for the feature tests. */
import type { GapRow } from "../../../corpus/reflect-store.ts";
import { FakeStore, makeRow, sha256Hex } from "../../../corpus/testkit.ts";
import type { ManifestRow } from "../../../corpus/store.ts";
import type { Substrate } from "../../../service.ts";
import { stub } from "../../../test-support.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import type { Actor, FeatureId, FeatureModule, FeatureRecord, Outcome, TestHarness, TestHarnessOptions } from "../../engine/types.ts";
import type { CorpusHost } from "./host.ts";

export const OPERATOR: Actor = { surface: "claude-code", isOperator: true, isServer: false };
export const OMP: Actor = { surface: "omp", isOperator: false, isServer: false };
export const CURSOR: Actor = { surface: "cursor", isOperator: false, isServer: false };
export const REPO = "acme/app";
export const START = Date.parse("2026-01-01T12:00:00.000Z");
export { sha256Hex };

/** Documents by id with their text; a tombstone removes the plane document no other active row holds. */
export class Corpus {
	readonly store = new FakeStore();
	readonly texts = new Map<string, string>();
	readonly present = new Set<string>();
	readonly history = new Map<string, { commit: string | null; replacedAt: string }>();
	planeDown = false;
	deleteFails = false;
	writing = false;
	probes: Array<"verified" | "quarantined" | "unknown"> = [];
	onProbe: (() => void) | null = null;
	resends = 0;
	gapRows: GapRow[] | null = [];
	cited: ReadonlyArray<{ key: string; score: number | null }> | null = [];
	latest: { best: number | null; at: string } | null = null;
	voters: Surface[] = [];
	model: string | null = "model-b";
	stored = new Map<string, { dataset: string; model: string; sha256: string; chunks: string[] }>();
	onEmbed: (() => void) | null = null;
	refreshes: Array<{ ok: true } | { ok: false; reason: string; retryable: boolean } | "crash"> = [];
	version: { commit: string; content_sha256: string; version: string } | undefined = undefined;

	put(path: string, text: string, over: Partial<ManifestRow> = {}): ManifestRow {
		const repo = over.repo ?? REPO;
		const documentId = over.documentId ?? `doc-${sha256Hex(text).slice(0, 12)}`;
		const row = makeRow({ repo, path, sha256: sha256Hex(text), documentId, ...over });
		this.texts.set(documentId, text);
		this.present.add(documentId);
		this.store.seed(row);
		return this.store.row(repo, path) ?? row;
	}

	drop(path: string, repo: string = REPO): void {
		const row = this.store.row(repo, path);
		if (row !== undefined) this.store.seed({ ...row, state: "tombstoned" });
	}

	row(path: string, repo: string = REPO): ManifestRow | undefined {
		return this.store.row(repo, path);
	}

	host(): CorpusHost {
		return {
			store: this.store,
			plane: {
				lookupDocument: async (id) => (this.planeDown ? "unknown" : this.present.has(id) ? "present" : "absent"),
				deleteDocuments: async (ids) => {
					if (this.planeDown || this.deleteFails) return { deleted: [], failed: ids.map((id) => ({ id, reason: "plane-unavailable" })) };
					for (const id of ids) this.present.delete(id);
					return { deleted: [...ids], failed: [] };
				},
			},
			docsHolds: async () => false,
			storedText: async (row) => (row.documentId !== null && this.present.has(row.documentId) ? (this.texts.get(row.documentId) ?? null) : null),
			removeUnheld: async (id) => {
				if ((await this.store.activeReferences(id)) > 0) return { held: true, failure: null };
				if (this.planeDown || this.deleteFails) return { held: false, failure: "plane-unavailable" };
				this.present.delete(id);
				return { held: false, failure: null };
			},
			resend: async () => {
				this.resends += 1;
				return "sent";
			},
			probe: async () => {
				const state = this.probes.shift() ?? "unknown";
				this.onProbe?.();
				if (state === "verified") return { state };
				return state === "quarantined" ? { state, reason: "empty-extraction" } : { state, reason: "timeout" };
			},
			auditSlice: async (limit) => {
				const rows = [...this.store.rows.values()].filter((row) => row.state === "active");
				return rows.sort((a, b) => (a.yieldAuditedAt ?? "").localeCompare(b.yieldAuditedAt ?? "")).slice(0, limit);
			},
			tombstone: async (repo, path, sha256) => {
				const row = this.row(path, repo);
				if (row === undefined || row.state !== "active") return "absent";
				if (row.sha256 !== sha256) return "changed";
				if (row.documentId !== null && (await this.store.activeReferences(row.documentId)) <= 1) {
					if (this.planeDown || this.deleteFails) return "failed";
					this.present.delete(row.documentId);
				}
				this.drop(path, repo);
				return "removed";
			},
			versions: {
				seen: async (repo, path, sha256) => this.history.get(`${repo}:${path}:${sha256}`) ?? null,
				record: async (version) => {
					this.history.set(`${version.repo}:${version.path}:${version.contentSha256}`, version);
				},
			},
			retrievals: { gaps: async () => this.gapRows, latest: async () => this.latest, gapScore: () => 0.5 },
			search: async () => this.cited,
			reporters: async () => this.voters,
			writing: () => this.writing,
			embeddings: {
				servingModel: async () => this.model,
				coverage: async () => [...this.stored.values()].map((document) => ({ dataset: document.dataset, model: document.model, documents: 1, chunks: document.chunks.length })),
				stale: async (dataset, model, limit) =>
					[...this.stored]
						.filter(([, document]) => document.dataset === dataset && document.model !== model)
						.slice(0, limit)
						.map(([documentId, document]) => ({ documentId, contentSha256: document.sha256, chunks: document.chunks })),
				embed: async (texts) => {
					this.onEmbed?.();
					return this.model === null ? null : { model: this.model, vectors: texts.map(() => [1]) };
				},
				save: async (id, sha256, model) => {
					const document = this.stored.get(id);
					if (document === undefined || document.sha256 !== sha256) return false;
					this.stored.set(id, { ...document, model });
					return true;
				},
			},
			refresh: async (job) => {
				const next = this.refreshes.shift() ?? { ok: true };
				if (next === "crash") throw new Error("the process stopped");
				if (next.ok) this.version = { commit: job.commit, content_sha256: job.contentSha256, version: "v2" };
				return next;
			},
		};
	}
}

export interface World {
	readonly h: TestHarness;
	readonly corpus: Corpus;
	/** Ledger events the harness serves beside its own; push to add. */
	readonly ledger: SubstrateEvent[];
	advance(ms: number): void;
}

export function world(modules: readonly FeatureModule[], options: { substrate?: Partial<Substrate>; config?: TestHarnessOptions["config"] } = {}): World {
	const corpus = new Corpus();
	const ledger: SubstrateEvent[] = [];
	let now = START;
	const h = testHarness(modules, {
		now: () => new Date(now),
		ledger,
		...(options.config === undefined ? {} : { config: options.config }),
		substrate: stub<Substrate>({
			corpusHost: () => corpus.host(),
			latestDocsVersion: async () => corpus.version,
			...options.substrate,
		}),
	});
	return { h, corpus, ledger, advance: (ms) => (now += ms) };
}

export function event(id: string, at: number, payload: Record<string, unknown>): SubstrateEvent {
	return {
		id,
		ts: new Date(at).toISOString(),
		surface: "omp",
		session_id: "s1",
		graph_id: null,
		node_id: null,
		linear_identifier: null,
		step: null,
		repo: null,
		branch: null,
		actor: "agent",
		kind: "note",
		summary: id,
		payload,
		hash: id,
		prev: null,
	};
}

export async function read<D = unknown>(h: TestHarness, feature: FeatureId, key: string): Promise<FeatureRecord<D>> {
	const record = await h.features.get<D>(feature, key);
	if (record === null) throw new Error(`no record ${feature} ${key}`);
	return record;
}

export async function list<D = unknown>(h: TestHarness, feature: FeatureId): Promise<FeatureRecord<D>[]> {
	return h.features.list<D>(feature, { limit: 500 });
}

export function record<D>(outcome: Outcome<D>): FeatureRecord<D> {
	if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.error}`);
	return outcome.record;
}
