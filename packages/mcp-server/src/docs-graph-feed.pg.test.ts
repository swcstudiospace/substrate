/**
 * The graph feed (ADR 0035) over the real document index and ledger, with a fake LightRAG bulk plane. Skipped without
 * `SUBSTRATE_TEST_PG_URL`. CI's scratch Postgres installs pgvector (`.github/actions/scratch-postgres`).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { fakeVector } from "./docs-index/fake-embedder.ts";
import { bunDocIndexStore, type DocIndexStore } from "./docs-index/store.ts";
import { GRAPH_FEED_MAX_ATTEMPTS, lightragDocumentId, runGraphFeed, seedGraphFeed, type GraphFeedDeps } from "./docs-graph-feed.ts";
import { IndexStore } from "./index-store.ts";
import type { BulkDocumentOutcome, BulkTextDocument } from "./planes/lightrag-bulk.ts";

const url = process.env.SUBSTRATE_TEST_PG_URL;
const run = `graph-feed-test-${process.pid}-${Date.now()}`;
const root = `file:///${run}/`;
const options = { maxDocs: 10, paths: [root] };

describe.skipIf(!url)("runGraphFeed", () => {
	let sql: SQL;
	let store: DocIndexStore;

	const put = (page: string, content: string, version = 1): Promise<void> =>
		store.put({
			dataset: run,
			sourceUrl: `${root}${page}`,
			documentId: `idx-${run}-${page}`,
			title: page,
			commit: null,
			sha256: `${version}`.repeat(16),
			version,
			model: "fake-bow",
			chunks: [content, "second chunk"].map((text) => ({ headingPath: "Plan", content: text, embedding: fakeVector(text) })),
		});

	/**
	 * A plane that records what it was sent; `fail` is every insert's failure reason, `held` what it says of a document id,
	 * and `refuses` makes every delete fail.
	 */
	function fake(state: { fail?: string; held?: string; refuses?: boolean; unready?: string; dead?: string } = {}) {
		const inserted: BulkTextDocument[] = [];
		const deleted: string[] = [];
		const deps: GraphFeedDeps = {
			sql,
			plane: {
				insertBatch: async (docs) =>
					docs.map((doc): BulkDocumentOutcome => {
						inserted.push(doc);
						return state.fail !== undefined
							? { name: doc.name, status: "failed", reason: state.fail }
							: { name: doc.name, status: "ingested", documentId: lightragDocumentId(doc.name) };
					}),
				deleteDocuments: async (ids) => {
					if (state.refuses === true) return { deleted: [], failed: ids.map((id) => ({ id, reason: "plane-unavailable" })) };
					deleted.push(...ids);
					return { deleted: [...ids], failed: [] };
				},
			},
			status: async () => state.held ?? "absent",
			pipeline: async () => state.unready ?? null,
			probe: async () => state.dead ?? null,
			log: () => {},
		};
		return { deps, inserted, deleted };
	}

	const ledger = async (page: string): Promise<{ state: string; attempts: number; plane_id: string | null } | undefined> =>
		((await sql`select state, attempts, plane_id from doc_graph_feed where document_id = ${`idx-${run}-${page}`}`) as { state: string; attempts: number; plane_id: string | null }[])[0];

	beforeAll(async () => {
		const index = new IndexStore(url as string, { migrationOptIns: { "doc-index": true } });
		await index.migrate();
		await index.close();
		sql = new SQL(url as string);
		store = bunDocIndexStore(sql);
		await sql`drop table if exists doc_graph_feed`;
	});

	afterAll(async () => {
		await sql`delete from doc_index_documents where dataset = ${run}`;
		await sql`drop table if exists doc_graph_feed`;
		await sql.close();
	});

	test("writes nothing before a seed, and nothing after it until a page changes", async () => {
		await put("docs/a.md", "the lease outbox");
		const before = fake();
		expect(await runGraphFeed(before.deps, options)).toEqual({ status: "unseeded" });
		await seedGraphFeed(sql);
		expect(await runGraphFeed(before.deps, options)).toEqual({ status: "ran", fed: 0, failed: 0 });
		expect(before.inserted).toEqual([]);
	});

	test("a changed page is fed once, as its chunks in order; a busy pipeline or a dead LLM writes nothing", async () => {
		await put("docs/a.md", "the warehouse", 2);
		for (const state of [{ unready: "pipeline busy" }, { dead: "extraction LLM unreachable" }]) {
			const blocked = fake(state);
			expect(await runGraphFeed(blocked.deps, options)).toMatchObject({ status: "skipped" });
			expect(blocked.inserted).toEqual([]);
			expect((await ledger("docs/a.md"))?.state).toBe("seeded");
		}
		const up = fake();
		expect(await runGraphFeed(up.deps, options)).toEqual({ status: "ran", fed: 1, failed: 0 });
		expect(up.inserted.map((doc) => doc.text)).toEqual(["the warehouse\n\nsecond chunk"]);
		expect(up.inserted[0]?.name.startsWith(`graph:${run}:`)).toBe(true);
		expect(up.inserted[0]?.name).not.toContain("/");
		expect(await runGraphFeed(up.deps, options)).toEqual({ status: "ran", fed: 0, failed: 0 });
	});

	test("a replacement deletes the old plane document after the new one is stored", async () => {
		const old = (await ledger("docs/a.md"))?.plane_id;
		await put("docs/a.md", "the replaced warehouse", 3);
		const up = fake();
		await runGraphFeed(up.deps, options);
		expect(up.deleted).toEqual([old as string]);
		expect((await ledger("docs/a.md"))?.plane_id).toBe(lightragDocumentId(up.inserted[0]?.name ?? ""));
	});

	test("an old plane document whose delete failed is deleted by a later run", async () => {
		const old = (await ledger("docs/a.md"))?.plane_id as string;
		await put("docs/a.md", "the moved warehouse", 9);
		const refused = fake({ refuses: true });
		expect(await runGraphFeed(refused.deps, options)).toEqual({ status: "ran", fed: 1, failed: 0 });
		const up = fake();
		await runGraphFeed(up.deps, options);
		expect(up.inserted).toEqual([]);
		expect(up.deleted).toEqual([old]);
		const after = fake();
		await runGraphFeed(after.deps, options);
		expect(after.deleted).toEqual([]);
	});

	test("a page that keeps failing stops after the attempt cap, clearing its failed record before each retry", async () => {
		await put("docs/b.md", "broken");
		const broken = fake({ fail: "pipeline-failed: boom", held: "failed" });
		for (let attempt = 0; attempt < GRAPH_FEED_MAX_ATTEMPTS + 2; attempt += 1) await runGraphFeed(broken.deps, options);
		expect(broken.inserted).toHaveLength(GRAPH_FEED_MAX_ATTEMPTS);
		expect(broken.deleted).toEqual(Array(GRAPH_FEED_MAX_ATTEMPTS - 1).fill(lightragDocumentId(broken.inserted[0]?.name ?? "")));
		expect(await ledger("docs/b.md")).toMatchObject({ state: "failed", attempts: GRAPH_FEED_MAX_ATTEMPTS });
	});

	test("an insert that timed out but was processed is recorded as fed, never deleted or sent again", async () => {
		await put("docs/a.md", "the slow warehouse", 4);
		const old = (await ledger("docs/a.md"))?.plane_id as string;
		const slow = fake({ fail: "timeout" });
		await runGraphFeed(slow.deps, options);
		const id = lightragDocumentId(slow.inserted[0]?.name ?? "");
		const later = fake({ held: "processed" });
		expect(await runGraphFeed(later.deps, options)).toEqual({ status: "ran", fed: 1, failed: 0 });
		expect(later.inserted).toEqual([]);
		expect(later.deleted).toEqual([old]);
		expect(await ledger("docs/a.md")).toMatchObject({ state: "fed", plane_id: id });
	});

	test("a failed record that cannot be deleted is not sent again, and a conflict ends the run", async () => {
		await put("docs/d.md", "first");
		await put("docs/e.md", "second");
		const clash = fake({ fail: "conflict" });
		expect(await runGraphFeed(clash.deps, options)).toEqual({ status: "ran", fed: 0, failed: 1 });
		expect(clash.inserted).toHaveLength(1);
		const stuck = fake({ held: "failed", refuses: true });
		await runGraphFeed(stuck.deps, { ...options, maxDocs: 1 });
		expect(stuck.inserted).toEqual([]);
		await sql`delete from doc_index_documents where document_id in (${`idx-${run}-docs/d.md`}, ${`idx-${run}-docs/e.md`})`;
	});

	test("a page no longer indexed leaves the plane, and its row stays until the delete succeeds", async () => {
		const held = (await ledger("docs/a.md"))?.plane_id as string;
		await sql`delete from doc_index_documents where document_id = ${`idx-${run}-docs/a.md`}`;
		await runGraphFeed(fake({ refuses: true }).deps, options);
		expect((await ledger("docs/a.md"))?.plane_id).toBe(held);
		const up = fake();
		await runGraphFeed(up.deps, options);
		expect(up.deleted).toContain(held);
		expect(await ledger("docs/a.md")).toBeUndefined();
	});

	test("a page sharing another page's plane document is fed again when the owner changes", async () => {
		const held = new Map<string, string>();
		const up = fake();
		up.deps.plane = {
			insertBatch: async (docs) =>
				docs.map((doc): BulkDocumentOutcome => {
					const original = [...held].find(([, text]) => text === doc.text)?.[0];
					if (original !== undefined) return { name: doc.name, status: "ingested", documentId: original, reason: "duplicate-content" };
					const id = lightragDocumentId(doc.name);
					held.set(id, doc.text);
					return { name: doc.name, status: "ingested", documentId: id };
				}),
			deleteDocuments: async (ids) => {
				for (const id of ids) held.delete(id);
				return { deleted: [...ids], failed: [] };
			},
		};
		const only = { maxDocs: 10, paths: [`${root}dup/`] };
		await put("dup/a.md", "the shared plan");
		await runGraphFeed(up.deps, only);
		await put("dup/b.md", "the shared plan");
		await runGraphFeed(up.deps, only);
		expect(held.size).toBe(1);
		await put("dup/a.md", "the revised plan", 2);
		await runGraphFeed(up.deps, only);
		await runGraphFeed(up.deps, only);
		expect([...held.values()].sort()).toEqual(["the revised plan\n\nsecond chunk", "the shared plan\n\nsecond chunk"]);
		expect(held.get((await ledger("dup/b.md"))?.plane_id ?? "")).toBe("the shared plan\n\nsecond chunk");
	});

	test("a page outside the path prefixes is left alone", async () => {
		await put("src/c.md", "not a planning page");
		const up = fake();
		await runGraphFeed(up.deps, { maxDocs: 10, paths: [`${root}docs/`] });
		expect(up.inserted.filter((doc) => doc.name.includes("c.md"))).toEqual([]);
		expect(await ledger("src/c.md")).toBeUndefined();
	});
});
