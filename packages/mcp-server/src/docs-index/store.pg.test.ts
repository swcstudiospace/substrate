/**
 * The Postgres adapter of the document index (migration step 70) on a live database with pgvector. Skipped without
 * `SUBSTRATE_TEST_PG_URL`. CI's scratch Postgres installs pgvector (`.github/actions/scratch-postgres`).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { IndexStore } from "../index-store.ts";
import { fakeVector } from "./fake-embedder.ts";
import { bunDocIndexStore, type DocIndexDocument, type DocIndexStore } from "./store.ts";

const url = process.env.SUBSTRATE_TEST_PG_URL;
const run = `doc-index-test-${process.pid}-${Date.now()}`;

function document(sourceUrl: string, contents: string[], version = 1): DocIndexDocument {
	return {
		dataset: run,
		sourceUrl,
		documentId: `idx-${run}-${sourceUrl}`,
		title: sourceUrl,
		commit: "c1",
		sha256: `sha-${version}`,
		version,
		model: "fake-bow",
		chunks: contents.map((content) => ({ headingPath: "Plan", content, embedding: fakeVector(content) })),
	};
}

describe.skipIf(!url)("bunDocIndexStore", () => {
	let sql: SQL;
	let store: DocIndexStore;

	beforeAll(async () => {
		const index = new IndexStore(url as string, { migrationOptIns: { "doc-index": true } });
		await index.migrate();
		await index.close();
		sql = new SQL(url as string);
		store = bunDocIndexStore(sql);
	});

	afterAll(async () => {
		await sql`delete from doc_index_documents where dataset = ${run}`;
		await sql.close();
	});

	test("round-trips a header and replaces a page whole", async () => {
		await store.put(document("a.md", ["the lease outbox announces changes", "quoted text, with a \"quote\" and a \\ backslash"]));
		expect(await store.header(run, "a.md")).toEqual({ documentId: `idx-${run}-a.md`, sha256: "sha-1", version: 1, model: "fake-bow" });
		const first = (await sql`select content from doc_index_chunks where dataset = ${run} order by ordinal`) as { content: string }[];
		expect(first.map((row) => row.content)).toEqual(["the lease outbox announces changes", "quoted text, with a \"quote\" and a \\ backslash"]);
		await store.put(document("a.md", ["the warehouse replicates nightly"], 2));
		expect((await store.header(run, "a.md"))?.version).toBe(2);
		const rows = (await sql`select content from doc_index_chunks where dataset = ${run}`) as { content: string }[];
		expect(rows.map((row) => row.content)).toEqual(["the warehouse replicates nightly"]);
	});

	test("ranks by words and by vector, inside the named datasets only", async () => {
		await store.put(document("b.md", ["the lease outbox announces changes"]));
		const question = "when does the outbox announce a lease";
		const both = await store.search({ question, embedding: { vector: fakeVector(question), model: "fake-bow" }, datasets: [run], limit: 5 });
		expect(both[0]).toMatchObject({ sourceUrl: "b.md", headingPath: "Plan", commit: "c1", dataset: run });
		expect(both.map((hit) => hit.sourceUrl)).toContain("a.md");
		const lexical = await store.search({ question, embedding: null, datasets: [run], limit: 5 });
		expect(lexical.map((hit) => hit.sourceUrl)).toEqual(["b.md"]);
		expect(await store.search({ question, embedding: null, datasets: ["no-such-dataset"], limit: 5 })).toEqual([]);
		// A question of stop words alone matches nothing lexically and does not error.
		expect(await store.search({ question: "the of and", embedding: null, datasets: [run], limit: 5 })).toEqual([]);
	});

	test("ranks chunks holding every term first, and fills the rest with chunks holding any", async () => {
		// The partial match repeats its one term, so only the strict ordering can put it behind.
		await store.put(document("partial.md", ["quasar quasar quasar quasar"]));
		await store.put(document("full.md", ["a quasar seen through the nebula"]));
		const ranked = async (limit: number) =>
			(await store.search({ question: "quasar nebula", embedding: null, datasets: [run], limit })).map((hit) => hit.sourceUrl);
		expect(await ranked(5)).toEqual(["full.md", "partial.md"]);
		expect(await ranked(1)).toEqual(["full.md"]);
	});

	test("serves both rankings over a one-connection client, and the words alone when the vector's promise rejects", async () => {
		const one = new SQL(url as string, { max: 1 });
		try {
			await store.put(document("solo.md", ["a solitary pulsar"]));
			// No chunk holds both words, so the two full-text queries run beside the vector one.
			const single = bunDocIndexStore(one);
			const both = await single.search({ question: "pulsar beacon", embedding: { vector: fakeVector("a solitary pulsar"), model: "fake-bow" }, datasets: [run], limit: 5 });
			expect(both[0]?.sourceUrl).toBe("solo.md");
			const words = await single.search({ question: "pulsar beacon", embedding: Promise.reject(new Error("down")), datasets: [run], limit: 5 });
			expect(words.map((hit) => hit.sourceUrl)).toEqual(["solo.md"]);
		} finally {
			await one.close();
		}
	});

	test("removes the named pages in one statement, however many ids it is given", async () => {
		await store.put(document("gone.md", ["to be removed"]));
		await store.put(document("kept.md", ["to be kept"]));
		// More ids than one statement can bind one by one.
		const unknown = Array.from({ length: 70_000 }, (_, i) => `idx-${run}-unknown-${i}`);
		await store.remove([...unknown, `idx-${run}-gone.md`]);
		expect(await store.has(`idx-${run}-gone.md`)).toBe(false);
		expect(await store.has(`idx-${run}-kept.md`)).toBe(true);
	});

	test("compares vectors of its own model only", async () => {
		const hits = await store.search({ question: "zzzz", embedding: { vector: fakeVector("lease"), model: "another-model" }, datasets: [run], limit: 5 });
		expect(hits).toEqual([]);
	});
});
