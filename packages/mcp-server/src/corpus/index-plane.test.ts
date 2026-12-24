/**
 * The corpus on `SUBSTRATE_DOCS_BACKEND=index`: a sweep (plan, then ingest what the plan names) keeps the document index in step
 * with the files, and `docs_search` answers from it. The manifest and the index store are in memory; the embedding service is a
 * fake behind the real TEI client.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { CORPUS_PROTOCOL, type CorpusDocument } from "@substrate/corpus";
import { loadConfig } from "../config.ts";
import { fakeEmbedder, fakeVector } from "../docs-index/fake-embedder.ts";
import { createDocsIndex } from "../docs-index/index.ts";
import { memoryDocIndexStore } from "../docs-index/store.ts";
import { normalizeEvent } from "../event.ts";
import { Substrate } from "../service.ts";
import { createDocIndexBulkPlane } from "./index-plane.ts";
import { entryOf, FakePlane, FakeStore, makeDocument, makeRow } from "./testkit.ts";

const REPO = "acme/atlas";

const teiFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
	const url = input instanceof Request ? input.url : String(input);
	if (url.endsWith("/info")) return Response.json({ model_id: "BAAI/bge-small-en-v1.5", max_input_length: 512, max_client_batch_size: 32 });
	if (url.endsWith("/embed")) {
		const { inputs } = JSON.parse(String(init?.body)) as { inputs: string[] };
		return Response.json(inputs.map((text) => Array.from(fakeVector(text))));
	}
	return new Response("ok");
};

function harness() {
	const manifest = new FakeStore();
	const docIndex = memoryDocIndexStore();
	const substrate = new Substrate(loadConfig({ SUBSTRATE_DOCS_BACKEND: "index", SUBSTRATE_CORPUS: "on", TEI_URL: "http://tei.invalid" }), {
		index: null,
		greptime: null,
		docIndex,
		teiFetch,
		corpus: { store: manifest },
	});
	spyOn(substrate, "emit").mockImplementation(async (event) => ({ event: normalizeEvent(event, null), stored: true }));

	/** One sweep over the whole repository, as the CLI runs it: plan the files, then send what the plan names. */
	async function sweep(files: CorpusDocument[]) {
		const planned = await substrate.corpusPlan({ protocol: CORPUS_PROTOCOL, entries: files.map(entryOf), scope: { coverage: [{ repo: REPO, source: "fs" }], maxTier: 3 } }, "omp");
		if (!planned.ok) throw new Error(planned.body.reason);
		const { items, counts } = planned.body;
		const documents = files.filter((file) => items.some((item) => item.action !== "tombstone" && item.path === file.path));
		// As the CLI sends it: a rename tombstones the row it moved from.
		const tombstones = items.flatMap((item) => (item.action === "tombstone" ? [{ repo: item.repo, path: item.path }] : item.renamedFrom === undefined ? [] : [{ repo: item.renamedFromRepo ?? item.repo, path: item.renamedFrom }]));
		if (documents.length === 0 && tombstones.length === 0) return { plan: counts, ingest: null };
		const ingested = await substrate.corpusIngest({ protocol: CORPUS_PROTOCOL, documents, tombstones }, "omp", true);
		if (!ingested.ok) throw new Error(ingested.body.reason);
		return { plan: counts, ingest: ingested.body.counts };
	}

	async function found(question: string): Promise<Array<{ url: string; text: string }>> {
		const reply = await substrate.searchDocs({ question }, "claude-code");
		expect(reply.backend).toBe("index");
		return reply.chunks.map((chunk) => ({ url: chunk.source_url, text: chunk.snippet }));
	}

	return { substrate, manifest, docIndex, sweep, found };
}

const lease = makeDocument(REPO, "docs/lease.md", "# Lease\nThe lease outbox retries twice.");
const warehouse = makeDocument(REPO, "docs/warehouse.md", "# Warehouse\nReplicate the warehouse nightly.");

describe("corpus sweeps on the document index", () => {
	test("ingest, skip unchanged, replace changed and remove deleted documents, as docs_search sees them", async () => {
		const { docIndex, sweep, found } = harness();

		expect((await sweep([lease, warehouse])).ingest).toMatchObject({ ingested: 2, failed: 0 });
		expect((await found("replicate the warehouse"))[0]?.url).toBe("https://github.com/acme/atlas/blob/c0ffee1/docs/warehouse.md");

		const again = await sweep([lease, warehouse]);
		expect(again.plan).toMatchObject({ unchanged: 2, add: 0, change: 0 });
		expect(again.ingest).toBeNull();

		const changed = makeDocument(REPO, "docs/lease.md", "# Lease\nThe lease outbox retries five times.");
		expect((await sweep([changed, warehouse])).ingest).toMatchObject({ ingested: 1, failed: 0 });
		const texts = (await found("lease outbox retries")).map((hit) => hit.text).join("\n");
		expect(texts).toContain("five times");
		expect(texts).not.toContain("twice");

		expect((await sweep([changed])).ingest).toMatchObject({ tombstoned: 1, failed: 0 });
		expect((await found("replicate the warehouse")).some((hit) => hit.url.endsWith("warehouse.md"))).toBe(false);
		expect((await docIndex.stats()).documents).toBe(1);
	});

	test("a changed tier, which renames the document, leaves one copy", async () => {
		const { docIndex, sweep } = harness();
		await sweep([lease]);
		const retiered = makeDocument(REPO, "docs/lease.md", lease.body, { tier: 2 });
		await sweep([retiered]);
		const reply = await docIndex.documentIds("corpus:", 10);
		expect(reply).toHaveLength(1);
		expect(reply[0]).toContain(".doc.2.");
	});

	test("an unchanged document the manifest recorded under LightRAG is sent to the index", async () => {
		const { manifest, sweep, found } = harness();
		manifest.seed(makeRow({ repo: REPO, path: lease.path, sha256: lease.sha256, commit: "c0ffee1", documentId: "doc-0123456789abcdef" }));

		const first = await sweep([lease]);
		expect(first.plan).toMatchObject({ change: 1, unchanged: 0 });
		expect(first.ingest).toMatchObject({ ingested: 1, failed: 0 });
		expect((await found("lease outbox"))[0]?.url.endsWith("docs/lease.md")).toBe(true);
		expect((await sweep([lease])).plan).toMatchObject({ unchanged: 1 });
	});

	test("reconcile requeues a document the index lost, and the next sweep puts it back", async () => {
		const { substrate, docIndex, sweep } = harness();
		await sweep([lease]);
		await docIndex.remove(await docIndex.documentIds("corpus:", 10));

		const reply = await substrate.corpusReconcile({ protocol: CORPUS_PROTOCOL, execute: true }, "omp");
		expect(reply.ok && reply.body.repaired.requeued).toBe(1);
		expect((await sweep([lease])).ingest).toMatchObject({ ingested: 1 });
		expect((await docIndex.stats()).documents).toBe(1);
	});
});

describe("the manifest and the document index agree on a document", () => {
	test("a corpus larger than the LightRAG listing cap is listed whole, so reconcile can judge missing rows", async () => {
		const ids = Array.from({ length: 50_001 }, (_, i) => `corpus:${i}`);
		const embedder = fakeEmbedder();
		const store = { ...memoryDocIndexStore(), documentIds: async (_prefix: string, limit: number) => ids.slice(0, limit) };
		const listing = await createDocIndexBulkPlane(createDocsIndex({ store, passages: embedder, queries: embedder })).listDocuments();
		expect(listing.ok && [listing.documents.length, listing.truncated]).toEqual([50_001, false]);
	});

	test("a moved document leaves only its new path, under the id the manifest records", async () => {
		const { manifest, docIndex, sweep, found } = harness();
		await sweep([lease]);
		const moved = makeDocument(REPO, "docs/moved.md", lease.body);

		const swept = await sweep([moved]);
		expect(swept.plan).toMatchObject({ rename: 1 });
		expect(swept.ingest).toMatchObject({ ingested: 1, tombstoned: 1, failed: 0 });
		expect((await found("lease outbox")).map((hit) => hit.url)).toEqual(["https://github.com/acme/atlas/blob/c0ffee1/docs/moved.md"]);
		expect(await docIndex.documentIds("corpus:", 10)).toEqual([(await manifest.rowFor(REPO, moved.path))?.documentId ?? ""]);
	});

	test("an active row with no document id is sent to the index, once", async () => {
		const { manifest, sweep, found } = harness();
		manifest.seed(makeRow({ repo: REPO, path: lease.path, sha256: lease.sha256, commit: "c0ffee1", documentId: null }));

		const first = await sweep([lease]);
		expect(first.plan).toMatchObject({ change: 1, unchanged: 0 });
		expect(first.ingest).toMatchObject({ ingested: 1, failed: 0 });
		expect((await found("lease outbox")).length).toBe(1);
		expect((await sweep([lease])).plan).toMatchObject({ unchanged: 1 });
	});

	test("a plane whose holdsDocument is a method reading `this` can be planned against", async () => {
		class PrefixPlane extends FakePlane {
			private readonly prefix = "corpus:";
			holdsDocument(documentId: string): boolean {
				return documentId.startsWith(this.prefix);
			}
		}
		const manifest = new FakeStore();
		manifest.seed(makeRow({ repo: REPO, path: lease.path, sha256: lease.sha256 }));
		const substrate = new Substrate(loadConfig({ SUBSTRATE_CORPUS: "on" }), { index: null, greptime: null, corpus: { store: manifest, plane: new PrefixPlane() } });

		const planned = await substrate.corpusPlan({ protocol: CORPUS_PROTOCOL, entries: [entryOf(lease)], scope: { coverage: [], maxTier: 3 } }, "omp");
		expect(planned.ok && planned.body.counts).toMatchObject({ change: 1, unchanged: 0 });
	});
});
