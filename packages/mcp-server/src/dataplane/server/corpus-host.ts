/** The server side of the corpus features (`Substrate.corpusHost()`): the manifest, the docs plane and its telemetry. */
import type { SQL } from "bun";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { corpusDocumentName } from "@substrate/corpus";
import { withCorpusLock } from "../../corpus/ingest.ts";
import type { GapRow, ReflectStore } from "../../corpus/reflect-store.ts";
import { type CorpusStore, type ManifestRow, toManifestRow } from "../../corpus/store.ts";
import type { LightragBulkPlane } from "../../planes/lightrag-bulk.ts";
import type { TeiClient } from "../../planes/tei.ts";
import type { Surface } from "../../types.ts";
import type { CorpusHost } from "../features/corpus/host.ts";

/** Gap aggregates cover the last week of retrievals, at most this many queries. */
const GAP_DAYS = 7;
const GAP_LIMIT = 500;

export interface CorpusHostDeps {
	readonly store: CorpusStore;
	readonly plane: LightragBulkPlane;
	readonly sql: SQL;
	/** True when the document index is the docs backend, which hands a document's text back itself. */
	readonly indexBackend: boolean;
	/** The registered checkout directories of a repository on this host: the text source for a backend that returns none. */
	checkouts(repo: string): readonly string[];
	docsHolds(documentId: string): boolean | Promise<boolean>;
	probe: CorpusHost["probe"];
	/** The manifest changed here: drop the caches built on it. */
	changed(): Promise<void>;
	/** Null when retrieval telemetry is off. */
	readonly reflect: ReflectStore | null;
	readonly gapScore: number;
	search: CorpusHost["search"];
	writing(): boolean;
	passageModel(): Promise<string | null>;
	readonly tei: Pick<TeiClient, "embed">;
	refresh: CorpusHost["refresh"];
}

export function createCorpusHost(deps: CorpusHostDeps): CorpusHost {
	const { store, plane, sql } = deps;
	/** A checkout's file, only while it still holds exactly the indexed bytes. */
	const checkoutText = async (row: ManifestRow): Promise<string | null> => {
		for (const directory of deps.checkouts(row.repo)) {
			const file = Bun.file(join(directory, row.path));
			if (!(await file.exists()) || file.size !== row.bytes) continue;
			const bytes = await file.bytes();
			if (createHash("sha256").update(bytes).digest("hex") === row.sha256) return new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
		}
		return null;
	};
	const storedText = async (row: ManifestRow): Promise<string | null> => {
		if (!deps.indexBackend) return checkoutText(row);
		const rows = (await sql`select content from doc_index_chunks where document_id = ${row.documentId} order by ordinal`) as Array<{ content: string }>;
		return rows.length === 0 ? null : rows.map((chunk) => chunk.content).join("\n\n");
	};
	return {
		store,
		plane,
		docsHolds: async (documentId) => deps.docsHolds(documentId),
		storedText,
		resend: (row: ManifestRow) =>
			withCorpusLock(async () => {
				const text = row.documentId === null ? null : await storedText(row);
				if (row.documentId === null || text === null) return "no-text";
				// The old copy goes only while the plane answers and can take the replacement.
				if ((await plane.lookupDocument(row.documentId)) === "unknown") return "unavailable";
				const cleared = await plane.deleteDocuments([row.documentId]);
				if (cleared.failed.length > 0) return "unavailable";
				const name = corpusDocumentName(row.repo, row.path, row.sha256, row);
				const [sent] = await plane.insertBatch([{ name, text }]);
				return sent?.status === "ingested" ? "sent" : "unavailable";
			}),
		removeUnheld: (documentId) =>
			withCorpusLock(async () => {
				if ((await store.activeReferences(documentId)) > 0 || (await deps.docsHolds(documentId))) return { held: true, failure: null };
				const outcome = await plane.deleteDocuments([documentId]);
				return { held: false, failure: outcome.failed.find((failure) => failure.id === documentId)?.reason ?? null };
			}),
		probe: deps.probe,
		async auditSlice(limit) {
			const rows = (await sql`select * from corpus_documents where state = 'active' and docs_document_id is not null order by yield_audited_at asc nulls first, repo, path limit ${limit}`) as Array<Record<string, unknown>>;
			return rows.flatMap((row) => toManifestRow(row) ?? []);
		},
		tombstone: (repo, path, sha256) =>
			withCorpusLock(async () => {
				const row = await store.rowFor(repo, path);
				if (row === null || row.state !== "active") return "absent";
				if (row.sha256 !== sha256) return "changed";
				const id = row.documentId;
				// Another active row, or a docs ingest record, holding the same plane document keeps it.
				if (id !== null && (await store.activeReferences(id)) <= 1 && !(await deps.docsHolds(id))) {
					const outcome = await plane.deleteDocuments([id]);
					if (outcome.failed.length > 0) return "failed";
				}
				if (!(await store.markTombstoned(repo, path))) return "failed";
				await deps.changed();
				return "removed";
			}),
		versions: {
			async seen(repo, path, sha256) {
				const rows = (await sql`select commit_sha, replaced_at from corpus_seen_versions where repo = ${repo} and path = ${path} and content_sha256 = ${sha256}`) as Array<{ commit_sha: string | null; replaced_at: Date | string }>;
				const row = rows[0];
				return row === undefined ? null : { commit: row.commit_sha, replacedAt: new Date(row.replaced_at).toISOString() };
			},
			async record(version) {
				await sql`insert into corpus_seen_versions (repo, path, content_sha256, commit_sha, replaced_at) values (${version.repo}, ${version.path}, ${version.contentSha256}, ${version.commit}, ${version.replacedAt}::timestamptz)
					on conflict (repo, path, content_sha256) do update set commit_sha = excluded.commit_sha, replaced_at = excluded.replaced_at`;
			},
		},
		retrievals: {
			gaps: async (): Promise<GapRow[] | null> => (deps.reflect === null ? null : deps.reflect.gaps({ gapScore: deps.gapScore, days: GAP_DAYS, limit: GAP_LIMIT })),
			async latest(queryHash, since) {
				const rows = (await sql`select top_score::float8 as best, at from corpus_retrievals where query_hash = ${queryHash} and at > ${since}::timestamptz and not degraded order by at desc limit 1`) as Array<{ best: number | null; at: Date | string }>;
				const row = rows[0];
				return row === undefined ? null : { best: row.best, at: new Date(row.at).toISOString() };
			},
			gapScore: () => deps.gapScore,
		},
		search: deps.search,
		async reporters(documentKey, verdict, since) {
			// Each surface's newest verdict: a later "helpful" from it withdraws its report.
			const rows = (await sql`select distinct on (surface) surface, verdict, at from corpus_feedback where document_key = ${documentKey} order by surface, at desc`) as Array<{ surface: Surface; verdict: string; at: Date | string }>;
			const from = Date.parse(since);
			return rows.filter((row) => row.verdict === verdict && new Date(row.at).getTime() >= from).map((row) => row.surface);
		},
		writing: () => deps.writing(),
		embeddings: {
			servingModel: () => deps.passageModel(),
			async coverage() {
				return (await sql`select dataset, model, count(*)::int as documents, coalesce(sum(chunk_count), 0)::int as chunks from doc_index_documents group by dataset, model`) as Array<{ dataset: string; model: string; documents: number; chunks: number }>;
			},
			async stale(dataset, model, limit) {
				const documents = (await sql`select document_id, sha256 from doc_index_documents where dataset = ${dataset} and model <> ${model} order by document_id limit ${limit}`) as Array<{ document_id: string; sha256: string }>;
				return Promise.all(
					documents.map(async (document) => {
						// The text each chunk was embedded from at ingest.
						const chunks = (await sql`select title, heading_path, content from doc_index_chunks where document_id = ${document.document_id} order by ordinal`) as Array<{ title: string; heading_path: string; content: string }>;
						return { documentId: document.document_id, contentSha256: document.sha256, chunks: chunks.map((chunk) => `${chunk.title}\n${chunk.heading_path}\n\n${chunk.content}`) };
					}),
				);
			},
			async embed(texts) {
				const answered = await deps.tei.embed(texts);
				return answered.ok ? { model: answered.model, vectors: answered.vectors.map((vector) => Array.from(vector)) } : null;
			},
			save: (documentId, contentSha256, model, vectors) =>
				sql.begin(async (tx: SQL) => {
					const held = (await tx`update doc_index_documents set model = ${model}, updated_at = now() where document_id = ${documentId} and sha256 = ${contentSha256} returning chunk_count`) as Array<{ chunk_count: number }>;
					if (held[0] === undefined) return false;
					if (held[0].chunk_count !== vectors.length) throw new Error("the vectors do not match the document's chunks");
					const rows = vectors.map((vector, ordinal) => ({ ordinal, embedding: JSON.stringify(vector) }));
					await tx`update doc_index_chunks as c set embedding = r.embedding::vector from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r(ordinal int, embedding text) where c.document_id = ${documentId} and c.ordinal = r.ordinal`;
					return true;
				}),
		},
		refresh: deps.refresh,
	};
}
