/**
 * Where the document index keeps its pages and their chunks (ADR 0029), and how it ranks them.
 *
 * A search runs two rankings over the chunks of the named datasets, lexical (Postgres full text) and semantic (pgvector cosine
 * distance), and fuses them by reciprocal rank, so neither score scale has to be calibrated against the other. With no query
 * vector (the embedding service is down) the lexical ranking serves alone. The lexical ranking does not wait for the vector.
 *
 * The lexical ranking is strict first: chunks holding all of the question's terms, and only when those do not fill the limit,
 * chunks holding any of them behind. Each of the two scores at most {@link LEXICAL_CANDIDATES} matching chunks.
 *
 * A page is replaced whole, in one transaction: a reader sees the old chunks or the new ones, never a mix, and no superseded
 * copy is left behind to be retrieved. The Postgres adapter works over migration step 70; the in-memory adapter serves tests
 * and ranks by the same fusion.
 */
import type { SQL } from "bun";

/** The vector width of migration step 70 (`vector(384)`, bge-small-en-v1.5). */
export const DOC_INDEX_DIMENSIONS = 384;
/** How deep each ranking is read before the two are fused. */
export const RANK_DEPTH = 60;
/** The reciprocal-rank constant. */
export const RRF_K = 60;
/**
 * The most matching chunks one full-text query scores. A common word matches much of the index, and scoring every match outlasts
 * a search's time budget; past this many, which matches are scored is the database's choice.
 */
export const LEXICAL_CANDIDATES = 2000;
/** The best a chunk can sum to (first in both rankings): scores are reported as a share of it, 0..1. */
const RRF_BEST = 2 / (RRF_K + 1);

export interface DocIndexChunk {
	headingPath: string;
	content: string;
	embedding: Float32Array;
}

export interface DocIndexDocument {
	dataset: string;
	sourceUrl: string;
	documentId: string;
	title: string;
	/** The commit the page was ingested at; null when the caller named none. */
	commit: string | null;
	sha256: string;
	/** 1 on first ingest, +1 on each replacement. */
	version: number;
	/** The embedding model the chunk vectors came from. A search only compares vectors of its own model. */
	model: string;
	chunks: readonly DocIndexChunk[];
}

/** What the index holds for a page, without its chunks. */
export interface DocIndexHeader {
	documentId: string;
	sha256: string;
	version: number;
	model: string;
}

export interface DocIndexQueryVector {
	vector: Float32Array;
	/** The model of `vector`. */
	model: string;
}

export interface DocIndexQuery {
	question: string;
	/**
	 * The question's vector, which may still be on its way: the store starts the lexical ranking without waiting for it. Null,
	 * or a promise that rejects, serves the lexical ranking alone.
	 */
	embedding: DocIndexQueryVector | null | Promise<DocIndexQueryVector | null>;
	datasets: readonly string[];
	limit: number;
}

export interface DocIndexHit {
	dataset: string;
	documentId: string;
	ordinal: number;
	title: string;
	sourceUrl: string;
	headingPath: string;
	commit: string | null;
	content: string;
	/** The fused rank score, 0..1. */
	score: number;
}

export interface DocIndexStats {
	documents: number;
	chunks: number;
}

export interface DocIndexStore {
	header(dataset: string, sourceUrl: string): Promise<DocIndexHeader | null>;
	/** Replaces the page and all its chunks. */
	put(document: DocIndexDocument): Promise<void>;
	search(query: DocIndexQuery): Promise<DocIndexHit[]>;
	stats(): Promise<DocIndexStats>;
	/** Removes the pages under these ids, with their chunks. An unknown id is not an error. */
	remove(documentIds: readonly string[]): Promise<void>;
	has(documentId: string): Promise<boolean>;
	/** At most `limit` document ids that start with `prefix`, sorted. */
	documentIds(prefix: string, limit: number): Promise<string[]>;
}

type Unscored = Omit<DocIndexHit, "score">;

/**
 * Reciprocal-rank fusion of ranked lists of the same items. The same text held twice (an archived copy of a page) is served
 * once, at its best position.
 */
export function fuseRanks(rankings: readonly (readonly Unscored[])[], limit: number): DocIndexHit[] {
	const fused = new Map<string, { hit: Unscored; sum: number }>();
	for (const ranking of rankings) {
		ranking.forEach((hit, position) => {
			const key = `${hit.documentId}#${hit.ordinal}`;
			const share = 1 / (RRF_K + position + 1);
			const held = fused.get(key);
			if (held === undefined) fused.set(key, { hit, sum: share });
			else held.sum += share;
		});
	}
	const ordered = [...fused.values()].sort((left, right) => right.sum - left.sum || left.hit.sourceUrl.localeCompare(right.hit.sourceUrl) || left.hit.ordinal - right.hit.ordinal);
	// A copy is the same text under the same folder and file name (a phase moved into an archive folder keeps both): text that
	// two different files share, every README included, is served from both.
	const copies = new Set<string>();
	const hits: DocIndexHit[] = [];
	for (const { hit, sum } of ordered) {
		if (hits.length >= limit) break;
		const copy = `${hit.sourceUrl.split("/").slice(-2).join("/")}\0${hit.content}`;
		if (copies.has(copy)) continue;
		copies.add(copy);
		hits.push({ ...hit, score: Math.min(1, sum / RRF_BEST) });
	}
	return hits;
}

const WORD = /[\p{L}\p{N}]+/gu;

function words(text: string): Set<string> {
	return new Set(text.toLowerCase().match(WORD) ?? []);
}

function cosine(left: Float32Array, right: Float32Array): number {
	let dot = 0;
	let a = 0;
	let b = 0;
	for (let i = 0; i < left.length; i += 1) {
		const x = left[i] ?? 0;
		const y = right[i] ?? 0;
		dot += x * y;
		a += x * x;
		b += y * y;
	}
	return a === 0 || b === 0 ? 0 : dot / Math.sqrt(a * b);
}

/** The in-memory adapter: tests, and a process with no index database. */
export function memoryDocIndexStore(): DocIndexStore {
	const documents = new Map<string, DocIndexDocument>();
	const keyOf = (dataset: string, sourceUrl: string): string => `${dataset}\0${sourceUrl}`;
	return {
		async header(dataset, sourceUrl) {
			const held = documents.get(keyOf(dataset, sourceUrl));
			return held === undefined ? null : { documentId: held.documentId, sha256: held.sha256, version: held.version, model: held.model };
		},
		async put(document) {
			documents.set(keyOf(document.dataset, document.sourceUrl), document);
		},
		async search(query) {
			const wanted = new Set(query.datasets);
			const asked = words(query.question);
			const lexical: { hit: Unscored; rank: number }[] = [];
			const embedded: { hit: Unscored; model: string; embedding: Float32Array }[] = [];
			for (const document of documents.values()) {
				if (!wanted.has(document.dataset)) continue;
				document.chunks.forEach((chunk, ordinal) => {
					const hit: Unscored = {
						dataset: document.dataset,
						documentId: document.documentId,
						ordinal,
						title: document.title,
						sourceUrl: document.sourceUrl,
						headingPath: chunk.headingPath,
						commit: document.commit,
						content: chunk.content,
					};
					const held = words(`${document.title} ${chunk.headingPath} ${chunk.content}`);
					let shared = 0;
					for (const word of asked) if (held.has(word)) shared += 1;
					if (shared > 0) lexical.push({ hit, rank: shared });
					embedded.push({ hit, model: document.model, embedding: chunk.embedding });
				});
			}
			// As the Postgres adapter: the words are ranked before the question's vector is waited for.
			const asking = await Promise.resolve(query.embedding).catch(() => null);
			const semantic = asking === null ? [] : embedded.filter((chunk) => chunk.model === asking.model).map(({ hit, embedding }) => ({ hit, rank: cosine(asking.vector, embedding) }));
			const top = (list: { hit: Unscored; rank: number }[]): Unscored[] => list.sort((left, right) => right.rank - left.rank).slice(0, RANK_DEPTH).map((entry) => entry.hit);
			// A chunk's rank is the number of terms it holds, so the all-terms matches already sort first. As the Postgres adapter,
			// each query scores at most `LEXICAL_CANDIDATES` matches.
			const strict = lexical.filter((entry) => entry.rank === asked.size).slice(0, LEXICAL_CANDIDATES);
			return fuseRanks([top(strict.length < query.limit ? lexical.slice(0, LEXICAL_CANDIDATES) : strict), top(semantic)], query.limit);
		},
		async stats() {
			let chunks = 0;
			for (const document of documents.values()) chunks += document.chunks.length;
			return { documents: documents.size, chunks };
		},
		async remove(documentIds) {
			const gone = new Set(documentIds);
			for (const [key, document] of documents) if (gone.has(document.documentId)) documents.delete(key);
		},
		async has(documentId) {
			return [...documents.values()].some((document) => document.documentId === documentId);
		},
		async documentIds(prefix, limit) {
			return [...documents.values()].map((document) => document.documentId).filter((id) => id.startsWith(prefix)).sort().slice(0, limit);
		},
	};
}

function vectorLiteral(vector: Float32Array): string {
	return `[${Array.from(vector).join(",")}]`;
}

interface HitRow {
	dataset: string;
	document_id: string;
	ordinal: number;
	title: string;
	source_url: string;
	heading_path: string;
	commit_sha: string | null;
	content: string;
}

function hitOf(row: HitRow): Unscored {
	return {
		dataset: row.dataset,
		documentId: row.document_id,
		ordinal: Number(row.ordinal),
		title: row.title,
		sourceUrl: row.source_url,
		headingPath: row.heading_path,
		commit: row.commit_sha,
		content: row.content,
	};
}

/** Whether this pgvector keeps scanning an HNSW index until a filtered query has its rows (`hnsw.iterative_scan`, 0.8.0 on). */
export function hasIterativeScan(version: string): boolean {
	const [major = 0, minor = 0] = version.split(".").map((part) => Number.parseInt(part, 10));
	return major > 0 || minor >= 8;
}

/** The Postgres adapter over `doc_index_documents` and `doc_index_chunks` (migration step 70). */
export function bunDocIndexStore(sql: SQL): DocIndexStore {
	let iterative: boolean | undefined;
	const iterativeScan = async (): Promise<boolean> => {
		if (iterative === undefined) {
			const rows = (await sql`select extversion from pg_extension where extname = 'vector'`) as { extversion: string }[];
			iterative = hasIterativeScan(rows[0]?.extversion ?? "0");
		}
		return iterative;
	};
	/** The chunks matching the question's terms joined by `operator`: all of them (`&`) or any of them (`|`). */
	const matching = async (query: DocIndexQuery, operator: "&" | "|"): Promise<Unscored[]> => {
		const rows = (await sql`
			with asked as (select nullif(replace(plainto_tsquery('english', ${query.question})::text, '&', ${operator}), '')::tsquery as q),
			candidates as (
				select c.document_id, c.ordinal, c.tsv
				from doc_index_chunks c cross join asked
				where c.dataset in ${sql([...query.datasets])} and c.tsv @@ asked.q
				limit ${LEXICAL_CANDIDATES}
			),
			best as (
				select k.document_id, k.ordinal, ts_rank_cd(k.tsv, asked.q, 32) as rank
				from candidates k cross join asked
				order by rank desc, k.document_id, k.ordinal
				limit ${RANK_DEPTH}
			)
			select c.dataset, c.document_id, c.ordinal, c.title, d.source_url, c.heading_path, d.commit_sha, c.content
			from best b
			join doc_index_chunks c on c.document_id = b.document_id and c.ordinal = b.ordinal
			join doc_index_documents d on d.document_id = c.document_id
			order by b.rank desc, d.source_url, c.ordinal`) as HitRow[];
		return rows.map(hitOf);
	};
	const lexicalRanking = async (query: DocIndexQuery): Promise<Unscored[]> => {
		const strict = await matching(query, "&");
		if (strict.length >= query.limit) return strict;
		const held = new Set(strict.map((hit) => `${hit.documentId}#${hit.ordinal}`));
		const loose = (await matching(query, "|")).filter((hit) => !held.has(`${hit.documentId}#${hit.ordinal}`));
		return [...strict, ...loose].slice(0, RANK_DEPTH);
	};
	const semanticRanking = async (query: DocIndexQuery, asking: Promise<DocIndexQueryVector | null>): Promise<Unscored[]> => {
		const embedding = await asking;
		if (embedding === null) return [];
		const literal = vectorLiteral(embedding.vector);
		const datasets = [...query.datasets];
		const keepScanning = await iterativeScan();
		const rows = (await sql.begin(async (tx: SQL) => {
			// The dataset filter is applied after the HNSW scan. A wider candidate list, and from pgvector 0.8 a scan that
			// goes on until the limit is filled, keep a small dataset from coming back short.
			if (keepScanning) await tx`set local hnsw.iterative_scan = relaxed_order`;
			await tx`set local hnsw.ef_search = 400`;
			return await tx`
				with nearest as materialized (
					select c.dataset, c.document_id, c.ordinal, c.title, d.source_url, c.heading_path, d.commit_sha, c.content,
						c.embedding <=> ${literal}::vector as distance
					from doc_index_chunks c
					join doc_index_documents d on d.document_id = c.document_id
					where c.dataset in ${tx(datasets)} and d.model = ${embedding.model}
					order by c.embedding <=> ${literal}::vector
					limit ${RANK_DEPTH}
				)
				select * from nearest order by distance, source_url, ordinal`;
		})) as HitRow[];
		return rows.map(hitOf);
	};
	return {
		async header(dataset, sourceUrl) {
			const rows = (await sql`
				select document_id, sha256, version, model from doc_index_documents
				where dataset = ${dataset} and source_url = ${sourceUrl}`) as { document_id: string; sha256: string; version: number; model: string }[];
			const row = rows[0];
			return row === undefined ? null : { documentId: row.document_id, sha256: row.sha256, version: Number(row.version), model: row.model };
		},

		async put(document) {
			const rows = document.chunks.map((chunk, ordinal) => ({ ordinal, heading_path: chunk.headingPath, content: chunk.content, embedding: vectorLiteral(chunk.embedding) }));
			await sql.begin(async (tx: SQL) => {
				// The chunks go with their document (`on delete cascade`).
				await tx`delete from doc_index_documents where dataset = ${document.dataset} and source_url = ${document.sourceUrl}`;
				await tx`
					insert into doc_index_documents (dataset, source_url, document_id, title, commit_sha, sha256, version, model, chunk_count, updated_at)
					values (${document.dataset}, ${document.sourceUrl}, ${document.documentId}, ${document.title}, ${document.commit}, ${document.sha256}, ${document.version}, ${document.model}, ${rows.length}, now())`;
				// `text::jsonb`: a bare `::jsonb` bind JSON-encodes the string a second time.
				await tx`
					insert into doc_index_chunks (document_id, ordinal, dataset, title, heading_path, content, embedding)
					select ${document.documentId}, r.ordinal, ${document.dataset}, ${document.title}, r.heading_path, r.content, r.embedding::vector
					from jsonb_to_recordset(${JSON.stringify(rows)}::text::jsonb) as r(ordinal int, heading_path text, content text, embedding text)`;
			});
		},

		async search(query) {
			const asking = Promise.resolve(query.embedding).catch(() => null);
			if (query.datasets.length === 0) return [];
			const [lexical, semantic] = await Promise.all([lexicalRanking(query), semanticRanking(query, asking)]);
			return fuseRanks([lexical, semantic], query.limit);
		},

		async stats() {
			const rows = (await sql`select count(*)::int as documents, coalesce(sum(chunk_count), 0)::int as chunks from doc_index_documents`) as { documents: number; chunks: number }[];
			return { documents: Number(rows[0]?.documents ?? 0), chunks: Number(rows[0]?.chunks ?? 0) };
		},

		async remove(ids) {
			if (ids.length === 0) return;
			// One bind for any number of ids (an `in` list takes one per id, and Postgres caps a statement at 65535), and still one
			// statement, so it removes all or none. The chunks go with their document (`on delete cascade`).
			await sql`delete from doc_index_documents where document_id in (select jsonb_array_elements_text(${JSON.stringify(ids)}::text::jsonb))`;
		},

		async has(documentId) {
			const rows = (await sql`select 1 from doc_index_documents where document_id = ${documentId}`) as unknown[];
			return rows.length > 0;
		},

		async documentIds(prefix, limit) {
			const rows = (await sql`
				select document_id from doc_index_documents where starts_with(document_id, ${prefix})
				order by document_id limit ${limit}`) as { document_id: string }[];
			return rows.map((row) => row.document_id);
		},
	};
}
