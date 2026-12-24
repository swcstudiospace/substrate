import { describe, expect, test } from "bun:test";
import type { AddressInfo } from "node:net";
import { loadConfig } from "./config.ts";
import { HindsightFake } from "./hindsight-fake.ts";
import { createObservability } from "./observe.ts";
import { createHttpServer } from "./server.ts";
import { Substrate } from "./service.ts";
import {
	exportRecallProvenance,
	recallContentHash,
	recallRefsOfHits,
	type ProvenanceableHit,
	withAsOfProvenanceExport,
	withProvenanceExport,
	RECALL_PROVENANCE_MAX_SOURCES,
} from "./recall-provenance-export.ts";

const secret = ["sk-", "ant-", "a".repeat(30)].join("");

describe("XFD-80 provenance export for memory answers", () => {
	test("each source carries plane, id, commit/file ref and the sha256 content hash", () => {
		const outcome = exportRecallProvenance([
			{ plane: "hindsight", id: "hind-1", ref: "abc1234:src/recall.ts", text: "deploy freeze notes" },
			{ plane: "index", id: "idx-1", text: "deploy freeze notes" },
		]);
		expect(outcome.ok).toBe(true);
		if (!outcome.ok) return;
		expect(outcome.sources[0]).toEqual({
			plane: "hindsight",
			id: "hind-1",
			ref: "abc1234:src/recall.ts",
			hash: recallContentHash("deploy freeze notes"),
		});
		expect(outcome.sources[0]?.hash).toMatch(/^[0-9a-f]{64}$/);
		expect(outcome.sources[1]?.ref).toBeUndefined();
		expect(outcome.bytes).toBeGreaterThan(0);
	});

	test("the content hash is the compose join-key hash: case/whitespace variants hash alike", () => {
		expect(recallContentHash("  Deploy   Freeze\nNotes ")).toBe(recallContentHash("deploy freeze notes"));
	});

	test("derived hits export with bank as plane and the related commit/file as ref", () => {
		const refs = recallRefsOfHits([
			{ bank: "sub-omp", id: "doc-1", text: "shared memory", related: [{ commit: "deadbeef", source_path: "src/a.ts" }] },
			{ bank: "sub-muse", id: "doc-2", text: "other memory" },
		]);
		const outcome = exportRecallProvenance(refs);
		expect(outcome.ok).toBe(true);
		if (!outcome.ok) return;
		expect(outcome.sources[0]).toMatchObject({ plane: "sub-omp", id: "doc-1", ref: "deadbeef:src/a.ts" });
		expect(outcome.sources[1]?.ref).toBeUndefined();
	});

	test("F-3: a hit missing bank maps to an invalid source (never a default plane); an index-plane hit exports as index", () => {
		for (const noBank of [{ id: "i1", text: "index text" }, { bank: undefined, id: "i1", text: "index text" }, { bank: "", id: "i1", text: "index text" }]) {
			expect(exportRecallProvenance(recallRefsOfHits([noBank] as never))).toMatchObject({ ok: false, reason: "invalid" });
			expect(withProvenanceExport({ results: [noBank] as unknown as ProvenanceableHit[] }, true).provenance_export).toMatchObject({ ok: false, reason: "invalid" });
		}
		expect(withProvenanceExport({ results: [{ bank: "index", id: "e1", text: "index text" }] }, true).provenance_export).toMatchObject({ ok: true, sources: [{ plane: "index", id: "e1" }] });
		// F-1: withProvenanceExport routes an answered as-of reply by shape to the items export.
		const routed = withProvenanceExport({ state: "answered", items: [{ plane: "index", id: "e1", text: "then text" }] } as unknown as { results: ProvenanceableHit[] }, true);
		expect(routed.provenance_export).toMatchObject({ ok: true, sources: [{ plane: "index", id: "e1" }] });
		// F-3: an answered shape with a stray results array still routes by state to items; a refusal carrying items/results is never augmented.
		const stray = withProvenanceExport({ state: "answered", items: [{ plane: "index", id: "e1", text: "then text" }], results: [{ bank: "hindsight", id: "x1", text: "stray" }] } as unknown as { results: ProvenanceableHit[] }, true);
		expect(stray.provenance_export).toMatchObject({ ok: true, sources: [{ plane: "index", id: "e1" }] });
		for (const refusal of [{ state: "refused", reason: "chain-broken", items: [{ plane: "index", id: "e1", text: "then text" }] }, { state: "rejected", reason: "as-of-disabled" }, { state: "unavailable", reason: "down", results: [] }]) {
			expect(withProvenanceExport(refusal as never, true)).not.toHaveProperty("provenance_export");
			expect(withAsOfProvenanceExport(refusal as never, true)).not.toHaveProperty("provenance_export");
		}
		expect(withProvenanceExport({ error: "boom" } as never, true)).not.toHaveProperty("provenance_export");
	});

	test("F-4: malformed derived hits fail closed into a refused export, never a throw", () => {
		for (const bad of [null, undefined, { bank: "b", id: "i", text: "t", related: [{ commit: 1 }] }, { bank: "b", id: "i", text: "t", related: [{}] }]) {
			const refs = recallRefsOfHits([bad] as never);
			expect(exportRecallProvenance(refs)).toMatchObject({ ok: false, reason: "invalid" });
		}
	});

	test("F-1: a non-array hits argument fails closed instead of exporting empty ok", () => {
		for (const bad of [null, undefined, {}, "hits", 1]) {
			expect(exportRecallProvenance(recallRefsOfHits(bad as never))).toMatchObject({ ok: false, reason: "invalid" });
		}
		// F-2 (restored contract): empty stays a successful empty export, as shipped callers with a no-hit recall expect.
		expect(exportRecallProvenance(recallRefsOfHits([]))).toEqual({ ok: true, sources: [], bytes: 2 });
		expect(exportRecallProvenance([])).toEqual({ ok: true, sources: [], bytes: 2 });
		expect(withProvenanceExport({ results: [] }, true).provenance_export).toEqual({ ok: true, sources: [], bytes: 2 });
		expect(withAsOfProvenanceExport({ items: [] }, true).provenance_export).toEqual({ ok: true, sources: [], bytes: 2 });
	});

	test("oversize source count is refused whole, never truncated", () => {
		const sources = Array.from({ length: RECALL_PROVENANCE_MAX_SOURCES + 1 }, (_, index) => ({
			plane: "index",
			id: `id-${index}`,
			text: "text",
		}));
		const outcome = exportRecallProvenance(sources);
		expect(outcome).toMatchObject({ ok: false, reason: "oversize" });
	});

	test("oversize serialized export is refused whole", () => {
		const outcome = exportRecallProvenance([{ plane: "index", id: "x".repeat(250), text: "t".repeat(20_000) }]);
		const many = exportRecallProvenance(
			Array.from({ length: 50 }, (_, index) => ({ plane: "hindsight", id: `${index}-${"y".repeat(240)}`, ref: "z".repeat(250), text: "t" })),
		);
		expect(many.ok).toBe(false);
		if (!many.ok) expect(many.reason).toBe("oversize");
		expect(outcome.ok).toBe(true);
	});

	test("a blank ref is treated as absent; only an overlong ref refuses", () => {
		const outcome = exportRecallProvenance([{ plane: "index", id: "id-1", ref: "  ", text: "t" }]);
		expect(outcome.ok).toBe(true);
		if (!outcome.ok) return;
		expect(outcome.sources[0]?.ref).toBeUndefined();
	});

	test("a secret-shaped id is refused whole, never rewritten to a redaction marker", () => {
		const outcome = exportRecallProvenance([{ plane: "index", id: secret, text: "t" }]);
		expect(outcome).toMatchObject({ ok: false, reason: "invalid" });
	});

	test("F-5: secret-bearing text is refused whole; no hash of it is emitted", () => {
		const text = `token is ${secret} end`;
		expect(exportRecallProvenance([{ plane: "index", id: "id-1", text }])).toMatchObject({ ok: false, reason: "invalid" });
	});

	test("F-6: identity fields with surrounding whitespace are refused, never trim-accepted", () => {
		expect(exportRecallProvenance([{ plane: "index", id: " idx-1 ", text: "t" }])).toMatchObject({ ok: false, reason: "invalid" });
		expect(exportRecallProvenance([{ plane: " index", id: "id-1", text: "t" }])).toMatchObject({ ok: false, reason: "invalid" });
		expect(exportRecallProvenance([{ plane: "index", id: "id-1", ref: " abc:src/a.ts ", text: "t" }])).toMatchObject({ ok: false, reason: "invalid" });
	});

	test("F-5: a null source entry and oversize text refuse without throwing", () => {
		expect(exportRecallProvenance([null] as never)).toMatchObject({ ok: false, reason: "invalid" });
		expect(exportRecallProvenance([{ plane: "index", id: "id-1", text: "t".repeat(70_000) }])).toMatchObject({ ok: false, reason: "oversize" });
	});

	test("a hit lacking bank/id/text (or whitespace-only text) refuses the whole export, never a silent partial ok", () => {
		for (const bad of [
			{ bank: "", id: "", text: "" },
			null,
			{ bank: "index", id: "i1", text: "   " },
			{ bank: "sub-cursor", id: "h2", text: "second valid hit", related: [{ commit: 1 }] },
		]) {
			const reply = withProvenanceExport({ results: [{ bank: "sub-cursor", id: "h1", text: "fence the lease" }, bad] as never }, true);
			expect(reply.provenance_export).toMatchObject({ ok: false, reason: "invalid" });
		}
		const full = withProvenanceExport(
			{
				results: [
					{ bank: "sub-cursor", id: "h1", text: "fence the lease" },
					{ bank: "sub-cursor", id: "h2", text: "second valid hit" },
				],
			},
			true,
		);
		expect(full.provenance_export).toEqual({
			ok: true,
			sources: [
				{ plane: "sub-cursor", id: "h1", hash: recallContentHash("fence the lease") },
				{ plane: "sub-cursor", id: "h2", hash: recallContentHash("second valid hit") },
			],
			bytes: (full.provenance_export as { bytes: number }).bytes,
		});
		expect(withProvenanceExport({ results: [{ bank: "b", id: "i", text: "t" }] }, false)).not.toHaveProperty("provenance_export");
	});

	test("F-1: an answered as-of reply carries provenance_export over its items on the plane each item names", () => {
		const answered = { state: "answered" as const, as_of: "2026-01-01T00:00:00.000Z", items: [{ plane: "index", id: "e1", text: "then text", seq: 1, at: "2026-01-01T00:00:00.000Z" }], as_of_seq: 1, chain_head: null, notice: "n" };
		const exported = withAsOfProvenanceExport(answered, true);
		expect(exported.provenance_export).toMatchObject({ ok: true, sources: [{ plane: "index", id: "e1", hash: recallContentHash("then text") }] });
		expect(withAsOfProvenanceExport(answered, false)).not.toHaveProperty("provenance_export");
		// No fabricated plane: an item naming no plane, a malformed item, or an empty id/text refuses whole.
		for (const items of [[{ id: "e1", text: "then text" }], [{ plane: "hindsight", id: "", text: "then text" }], [null]]) {
			expect(withAsOfProvenanceExport({ items: items as never }, true).provenance_export).toMatchObject({ ok: false, reason: "invalid" });
		}
		// A non-index plane carried by the item is exported as that plane, never rewritten to index.
		const other = withAsOfProvenanceExport({ items: [{ plane: "hindsight", id: "e9", text: "then text" }] }, true);
		expect(other.provenance_export).toMatchObject({ ok: true, sources: [{ plane: "hindsight", id: "e9" }] });
	});

	test("invalid sources (empty plane/id/text, overlong ref) are refused", () => {
		expect(exportRecallProvenance([{ plane: "", id: "id-1", text: "t" }])).toMatchObject({ ok: false, reason: "invalid" });
		expect(exportRecallProvenance([{ plane: "index", id: "id-1", text: "" }])).toMatchObject({ ok: false, reason: "invalid" });
		expect(exportRecallProvenance([{ plane: "index", id: "id-1", text: "   " }])).toMatchObject({ ok: false, reason: "invalid" });
		expect(exportRecallProvenance([{ plane: "index", id: "id-1", ref: "r".repeat(300), text: "t" }])).toMatchObject({ ok: false, reason: "invalid" });
	});
});

describe("memory_recall export_provenance (XFD-80)", () => {
	test("the flag adds each hit's bank, id and content hash; without it the reply is unchanged", async () => {
		const saved = { url: process.env.HINDSIGHT_URL, key: process.env.HINDSIGHT_API_KEY, banks: process.env.HINDSIGHT_BANKS };
		// The service reads Hindsight reach from process.env at recall time (planes/hindsight.ts, D26-02), so
		// this test must set it there; the same values also go in the explicit env object below so loadConfig
		// and observability see them without depending on the mutation. Restored in the finally.
		Object.assign(process.env, { HINDSIGHT_URL: "http://fake", HINDSIGHT_API_KEY: "test-bearer", HINDSIGHT_BANKS: "sub-cursor" });
		const hindsight = new HindsightFake();
		hindsight.seed("sub-cursor", [{ id: "h1", text: "fence the lease", document_id: "mwd_h1", tags: ["cursor"], metadata: {}, score: 0.9 }]);
		const env = { SUBSTRATE_TOKEN_CURSOR: "tok-cursor", HINDSIGHT_URL: "http://fake", HINDSIGHT_API_KEY: "test-bearer", HINDSIGHT_BANKS: "sub-cursor" };
		const config = loadConfig(env);
		const observability = createObservability(config, env);
		const server = createHttpServer(new Substrate(config, { index: null, greptime: null, hindsightFetch: hindsight.fetch }, observability.observer), config, observability);
		try {
			const listening = Promise.withResolvers<void>();
			server.listen(0, "127.0.0.1", () => listening.resolve());
			await listening.promise;
			const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/memory/recall`;
			const recall = async (body: Record<string, unknown>) =>
				(await (await fetch(url, { method: "POST", headers: { authorization: "Bearer tok-cursor", "content-type": "application/json" }, body: JSON.stringify(body) })).json()) as { results: unknown[]; provenance_export?: unknown };
			const plain = await recall({ query: "lease" });
			expect(plain.results).toHaveLength(1);
			expect(plain).not.toHaveProperty("provenance_export");
			const exported = await recall({ query: "lease", export_provenance: true });
			expect(exported.provenance_export).toMatchObject({ ok: true, sources: [{ plane: "sub-cursor", id: "h1", hash: recallContentHash("fence the lease") }] });
			// F-1: a refused as-of (flag off here) is an error status, never 200, and gains no provenance_export; a non-string as_of is refused the same way instead of falling through to live recall.
			for (const body of [{ query: "lease", as_of: "2026-01-01T00:00:00Z", export_provenance: true }, { query: "lease", as_of: 123 }]) {
				const resp = await fetch(url, { method: "POST", headers: { authorization: "Bearer tok-cursor", "content-type": "application/json" }, body: JSON.stringify(body) });
				expect(resp.status).toBe(400);
				const refused = (await resp.json()) as Record<string, unknown>;
				expect(refused).toMatchObject({ state: "rejected" });
				expect(refused).not.toHaveProperty("provenance_export");
			}
		} finally {
			// Await the close callback (dropping idle keep-alive sockets first) so the port is released
			// before env is restored and the next test file runs.
			server.closeIdleConnections?.();
			await new Promise<void>((resolveClose) => server.close(() => resolveClose()));
			for (const [name, value] of [["HINDSIGHT_URL", saved.url], ["HINDSIGHT_API_KEY", saved.key], ["HINDSIGHT_BANKS", saved.banks]] as const) {
				if (value === undefined) delete process.env[name];
				else process.env[name] = value;
			}
		}
	});
});
