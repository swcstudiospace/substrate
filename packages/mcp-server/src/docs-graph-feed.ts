/**
 * The graph feed (ADR 0035): pages of the document index that changed are sent to LightRAG so its knowledge graph keeps up.
 * Extraction is the only step that needs a language model, and it runs here, in the background, a few pages at a time.
 *
 * `doc_graph_feed` records, per indexed page, the content hash last handled and the plane document holding it. Seeding
 * marks everything already indexed as handled, so only later changes are fed. A run writes nothing while the LightRAG
 * pipeline is busy or the extraction LLM does not answer, so a sick backend never collects a pile of failed documents.
 */
import type { SQL } from "bun";
import { createHash } from "node:crypto";
import type { LightragConfig } from "./config.ts";
import { lightragCall, type FetchLike } from "./planes/lightrag.ts";
import type { LightragBulkPlane } from "./planes/lightrag-bulk.ts";
import { graphFileSource } from "./planes/lightrag-graph.ts";
import { redact } from "./redact.ts";

/** A page that failed this often with the same content is left until the content changes. */
export const GRAPH_FEED_MAX_ATTEMPTS = 3;
export const GRAPH_FEED_PROBE_TIMEOUT_MS = 30_000;
const PIPELINE_TIMEOUT_MS = 10_000;

/** The OpenAI-compatible endpoint that stands for the extraction LLM: `url` is its `/v1` base. */
export interface ExtractProbe {
	url: string;
	model: string;
	apiKey?: string;
}

export interface GraphFeedDeps {
	sql: SQL;
	plane: Pick<LightragBulkPlane, "insertBatch" | "deleteDocuments">;
	/** The plane's status of one document id (`lightragDocumentStatus`): a document status, `absent` or `unknown`. */
	status: (id: string) => Promise<string>;
	/** Null when the pipeline is idle, else why this run must not write. */
	pipeline: () => Promise<string | null>;
	/** Null when the extraction LLM answered, else why not. */
	probe: () => Promise<string | null>;
	log: (line: string) => void;
}

export type GraphFeedOutcome = { status: "unseeded" } | { status: "skipped"; reason: string } | { status: "ran"; fed: number; failed: number };

export async function ensureGraphFeedLedger(sql: SQL): Promise<void> {
	await sql`
		create table if not exists doc_graph_feed (
			document_id text primary key,
			sha256 text not null,
			file_source text,
			plane_id text,
			state text not null check (state in ('seeded', 'fed', 'failed')),
			attempts int not null default 0,
			reason text,
			updated_at timestamptz not null default now()
		)`;
}

/** Marks every page now indexed as handled, leaving pages the ledger already holds as they are. Returns how many it added. */
export async function seedGraphFeed(sql: SQL): Promise<number> {
	await ensureGraphFeedLedger(sql);
	const rows = (await sql`
		with added as (
			insert into doc_graph_feed (document_id, sha256, state)
			select document_id, sha256, 'seeded' from doc_index_documents
			on conflict (document_id) do nothing
			returning 1
		)
		select count(*)::int as added from added`) as { added: number }[];
	return Number(rows[0]?.added ?? 0);
}

/** The id LightRAG gives a text stored under `name` (`compute_mdhash_id(file_source, prefix="doc-")`). */
export function lightragDocumentId(name: string): string {
	return `doc-${createHash("md5").update(name, "utf8").digest("hex")}`;
}

/** Whether the pipeline can take an insert: null when idle. */
export async function pipelineState(config: LightragConfig, fetchImpl: FetchLike = fetch): Promise<string | null> {
	const answered = await lightragCall(config, fetchImpl, "/documents/pipeline_status", { method: "GET", timeoutMs: PIPELINE_TIMEOUT_MS });
	if (!answered.ok) return answered.reason;
	const busy = (answered.body as { busy?: unknown } | null)?.busy;
	if (busy === false) return null;
	return busy === true ? "pipeline busy" : "pipeline status unreadable";
}

/** One 16-token completion: a model that cannot do that cannot extract. Null when it answered. */
export async function probeExtractLlm(probe: ExtractProbe, fetchImpl: FetchLike = fetch, timeoutMs = GRAPH_FEED_PROBE_TIMEOUT_MS): Promise<string | null> {
	try {
		const response = await fetchImpl(`${probe.url.replace(/\/+$/, "")}/chat/completions`, {
			method: "POST",
			headers: { "content-type": "application/json", ...(probe.apiKey === undefined ? {} : { authorization: `Bearer ${probe.apiKey}` }) },
			body: JSON.stringify({ model: probe.model, messages: [{ role: "user", content: "Reply with OK." }], max_tokens: 16 }),
			signal: AbortSignal.timeout(timeoutMs),
		});
		if (!response.ok) return `extraction LLM answered ${response.status}`;
		const body = (await response.json()) as { choices?: unknown } | null;
		return Array.isArray(body?.choices) && body.choices.length > 0 ? null : "extraction LLM gave no completion";
	} catch (cause) {
		return `extraction LLM unreachable: ${redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 200)}`;
	}
}

interface Candidate {
	document_id: string;
	dataset: string;
	source_url: string;
	sha256: string;
	fed_sha: string | null;
	state: "seeded" | "fed" | "failed" | null;
	attempts: number | null;
	plane_id: string | null;
}

/**
 * One run: at most `maxDocs` pages no longer indexed are removed from the plane, then at most `maxDocs` changed pages under
 * `paths`, newest first, are each fed and recorded before the next. It stops early when the plane stops answering or
 * settling, or refuses a name, so one sick run costs one attempt and not `maxDocs`.
 */
export async function runGraphFeed(deps: GraphFeedDeps, options: { maxDocs: number; paths: readonly string[] }): Promise<GraphFeedOutcome> {
	const { sql, plane, log } = deps;
	await ensureGraphFeedLedger(sql);
	// Without a seed every indexed page would count as changed.
	if (((await sql`select 1 from doc_graph_feed limit 1`) as unknown[]).length === 0) return { status: "unseeded" };
	const unready = (await deps.pipeline()) ?? (await deps.probe());
	if (unready !== null) return { status: "skipped", reason: unready };

	await dropRemovedPages(deps, options.maxDocs);

	const candidates = (await sql`
		select d.document_id, d.dataset, d.source_url, d.sha256, f.sha256 as fed_sha, f.state, f.attempts, f.plane_id
		from doc_index_documents d left join doc_graph_feed f on f.document_id = d.document_id
		where (f.document_id is null or f.sha256 <> d.sha256 or (f.state = 'failed' and f.attempts < ${GRAPH_FEED_MAX_ATTEMPTS}))
			and exists (
				select 1 from jsonb_array_elements_text(${JSON.stringify(options.paths)}::text::jsonb) as p(prefix)
				where starts_with(d.source_url, p.prefix) or position('/' || p.prefix in d.source_url) > 0
			)
		order by d.updated_at desc, d.document_id
		limit ${options.maxDocs}`) as Candidate[];

	let fed = 0;
	let failed = 0;
	for (const row of candidates) {
		const chunks = (await sql`select content from doc_index_chunks where document_id = ${row.document_id} order by ordinal`) as { content: string }[];
		const name = graphFileSource(row.dataset, row.source_url, row.sha256);
		const sameContent = row.fed_sha === row.sha256;
		if (chunks.length === 0) {
			await record(sql, row, { name: null, planeId: row.plane_id, state: "seeded", attempts: 0, reason: "empty page" });
			continue;
		}
		// A failed row does not say what the plane did: a timed-out or interrupted insert may still have been processed.
		let blocked: string | undefined;
		if (sameContent && row.state === "failed") {
			const id = lightragDocumentId(name);
			const held = await deps.status(id);
			if (held === "processed") {
				await record(sql, row, { name, planeId: id, state: "fed", attempts: 0, reason: null });
				fed += 1;
				await dropSuperseded(deps, row.plane_id, id);
				continue;
			}
			if (held === "unknown") {
				log(`${row.dataset} ${row.source_url}: plane document status unknown`);
				break;
			}
			// The failed record still holds the name, and the plane refuses a second document under it.
			if (held === "failed") blocked = (await plane.deleteDocuments([id])).failed[0]?.reason;
			// Still being worked on: leave it for a later run.
			else if (held !== "absent") continue;
		}
		const [outcome] =
			blocked === undefined
				? await plane.insertBatch([{ name, text: chunks.map((chunk) => chunk.content).join("\n\n") }])
				: [{ name, status: "failed" as const, reason: blocked }];
		if (outcome?.status === "ingested" && outcome.documentId !== undefined) {
			// A content duplicate belongs to the document that first stored the text: this page must never delete it.
			const owned = outcome.documentId === row.plane_id || outcome.reason !== "duplicate-content" ? outcome.documentId : null;
			await record(sql, row, { name, planeId: owned, state: "fed", attempts: 0, reason: outcome.reason ?? null });
			fed += 1;
			await dropSuperseded(deps, row.plane_id, outcome.documentId);
			continue;
		}
		const reason = redact(outcome?.reason ?? "plane-unavailable").slice(0, 200);
		await record(sql, row, { name, planeId: row.plane_id, state: "failed", attempts: sameContent ? (row.attempts ?? 0) + 1 : 1, reason });
		failed += 1;
		log(`${row.dataset} ${row.source_url}: ${reason}`);
		if (reason === "timeout" || reason === "plane-unavailable" || reason === "conflict") break;
	}
	return { status: "ran", fed, failed };
}

async function dropSuperseded(deps: GraphFeedDeps, previous: string | null, current: string): Promise<void> {
	if (previous === null || previous === current) return;
	const removed = await deps.plane.deleteDocuments([previous]);
	for (const failure of removed.failed) deps.log(`superseded plane document ${failure.id} not deleted: ${failure.reason}`);
}

/**
 * Pages the index no longer holds (removed, or replaced under a new `document_id`) leave the graph. A plane document an
 * indexed page's row also names is kept. A row whose delete failed stays for a later run.
 */
async function dropRemovedPages({ sql, plane, log }: GraphFeedDeps, limit: number): Promise<void> {
	const gone = (await sql`
		select f.document_id,
			case when exists (
				select 1 from doc_graph_feed o join doc_index_documents i on i.document_id = o.document_id where o.plane_id = f.plane_id
			) then null else f.plane_id end as plane_id
		from doc_graph_feed f
		where not exists (select 1 from doc_index_documents d where d.document_id = f.document_id)
		order by f.updated_at, f.document_id
		limit ${limit}`) as { document_id: string; plane_id: string | null }[];
	if (gone.length === 0) return;
	const ids = gone.flatMap((row) => (row.plane_id === null ? [] : [row.plane_id]));
	const kept = new Set<string>();
	if (ids.length > 0) {
		for (const failure of (await plane.deleteDocuments(ids)).failed) {
			kept.add(failure.id);
			log(`removed page's plane document ${failure.id} not deleted: ${failure.reason}`);
		}
	}
	const dropped = gone.filter((row) => row.plane_id === null || !kept.has(row.plane_id)).map((row) => row.document_id);
	if (dropped.length === 0) return;
	await sql`delete from doc_graph_feed where document_id in (select jsonb_array_elements_text(${JSON.stringify(dropped)}::text::jsonb))`;
}

async function record(
	sql: SQL,
	row: Candidate,
	entry: { name: string | null; planeId: string | null; state: "seeded" | "fed" | "failed"; attempts: number; reason: string | null },
): Promise<void> {
	await sql`
		insert into doc_graph_feed (document_id, sha256, file_source, plane_id, state, attempts, reason, updated_at)
		values (${row.document_id}, ${row.sha256}, ${entry.name}, ${entry.planeId}, ${entry.state}, ${entry.attempts}, ${entry.reason}, now())
		on conflict (document_id) do update set
			sha256 = excluded.sha256, file_source = excluded.file_source, plane_id = excluded.plane_id,
			state = excluded.state, attempts = excluded.attempts, reason = excluded.reason, updated_at = excluded.updated_at`;
}
