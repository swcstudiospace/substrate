import { describe, expect, test } from "bun:test";
import {
	exportRecallProvenance,
	recallContentHash,
	recallRefsOfHits,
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
		expect(exportRecallProvenance(recallRefsOfHits([]))).toMatchObject({ ok: true, sources: [] });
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

	test("F-9: control/whitespace anywhere in identity fields is refused", () => {
		expect(exportRecallProvenance([{ plane: "index", id: "idx\u00071", text: "t" }])).toMatchObject({ ok: false, reason: "invalid" });
		expect(exportRecallProvenance([{ plane: "in dex", id: "id-1", text: "t" }])).toMatchObject({ ok: false, reason: "invalid" });
		expect(exportRecallProvenance([{ plane: "index", id: "id-1", ref: "abc:src/a\nb.ts", text: "t" }])).toMatchObject({ ok: false, reason: "invalid" });
	});

	test("F-5: a null source entry and oversize text refuse without throwing", () => {
		expect(exportRecallProvenance([null] as never)).toMatchObject({ ok: false, reason: "invalid" });
		expect(exportRecallProvenance([{ plane: "index", id: "id-1", text: "t".repeat(70_000) }])).toMatchObject({ ok: false, reason: "oversize" });
	});

	test("invalid sources (empty plane/id/text, overlong ref) are refused", () => {
		expect(exportRecallProvenance([{ plane: "", id: "id-1", text: "t" }])).toMatchObject({ ok: false, reason: "invalid" });
		expect(exportRecallProvenance([{ plane: "index", id: "id-1", text: "" }])).toMatchObject({ ok: false, reason: "invalid" });
		expect(exportRecallProvenance([{ plane: "index", id: "id-1", text: "   " }])).toMatchObject({ ok: false, reason: "invalid" });
		expect(exportRecallProvenance([{ plane: "index", id: "id-1", ref: "r".repeat(300), text: "t" }])).toMatchObject({ ok: false, reason: "invalid" });
	});
});
