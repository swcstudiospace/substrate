import { describe, expect, test } from "bun:test";
import { cardFrom, labelsOf, parsePhaseFindInput, rankAndCap, SNIPPET_MAX, snippetOf, type CardSource } from "./phase-retrieval.ts";

describe("input", () => {
	test("a query of 3-500 characters; programme is lower-cased and must be an id; limit 1-20 with a default", () => {
		expect(parsePhaseFindInput({ query: " retry policy " })).toEqual({ ok: true, value: { query: "retry policy", programme: null, repo: null, scope: null, limit: 8 } });
		expect(parsePhaseFindInput({ query: "retry", programme: "Prog-7", limit: 3 })).toMatchObject({ ok: true, value: { programme: "prog-7", limit: 3 } });
		for (const bad of [{}, { query: "ab" }, { query: "x".repeat(501) }, { query: "retry", programme: "bad id" }, { query: "retry", limit: 0 }, { query: "retry", limit: 21 }, { query: "retry", repo: "" }, { query: "retry", scope: 5 }]) {
			expect(parsePhaseFindInput(bad).ok).toBe(false);
		}
	});
});

describe("labels", () => {
	test("a bb: subject names the programme; a subject-less promotion is found by its footer; a planning-doc section is a phase", () => {
		expect(labelsOf({ subject: "bb:prog-7:api", text: "x" })).toEqual({ programme: "prog-7", programme_from: "subject", phase: null, artefact: true });
		expect(labelsOf({ text: "kept\n\n[from blackboard graph:Prog-7, entry m1, by omp]" })).toMatchObject({ programme: "prog-7", programme_from: "footer", artefact: true });
		expect(labelsOf({ subject: "planning-doc:roadmap#phase-4", text: "x", scope: "graph:prog-7" })).toEqual({ programme: "prog-7", programme_from: "scope", phase: "roadmap#phase-4", artefact: true });
		expect(labelsOf({ subject: "planning-doc:roadmap#phase-4", text: "x", graph_id: "G-1" })).toMatchObject({ programme: "g-1", programme_from: "graph_id" });
	});
	test("an ordinary memory entry is not a phase artefact", () => {
		expect(labelsOf({ subject: "latency", text: "p95 is 60ms", scope: "repo:a/b" }).artefact).toBe(false);
		expect(labelsOf({ text: "no subject" }).artefact).toBe(false);
	});
});

describe("cards", () => {
	const entry = (over: Partial<CardSource> = {}): CardSource => ({ source: "entry", id: "m1", subject: "bb:prog-7:api", text: "use REST", scope: "repo:a/b", writer: "omp", ...over });
	test("a card is built for an artefact and not for anything else; the snippet is redacted before it is cut", () => {
		expect(cardFrom(entry({ subject: "latency", text: "plain" }), () => null)).toBeNull();
		const card = cardFrom(entry({ text: `${"x".repeat(590)} ghp_${"a".repeat(40)}` }), () => null);
		expect(card?.snippet).not.toContain("ghp_");
		expect((card?.snippet.length ?? 0) <= SNIPPET_MAX + 1).toBe(true);
		expect(snippetOf("short")).toBe("short");
	});
	test("corroborated only when the writer is the registered owner of the programme's board; a forged bb: subject is only a label", () => {
		expect(cardFrom(entry(), (programme) => (programme === "prog-7" ? "omp" : null))?.corroborated).toBe(true);
		expect(cardFrom(entry({ writer: "muse" }), () => "omp")?.corroborated).toBe(false);
		expect(cardFrom(entry(), () => null)?.corroborated).toBe(false);
	});
});

describe("ranking", () => {
	const card = (over: Record<string, unknown>) => cardFrom({ source: "entry", id: "m", subject: "bb:p:x", text: "t", scope: "repo:a/b", ...over } as CardSource, () => null);
	test("entries come first in search order, then recalled hits; a repeat is dropped; the programme filter and the cap apply", () => {
		const cards = [card({ source: "recall", id: "r1", subject: "bb:p:r", text: "recalled" }), card({ id: "m1", subject: "bb:p:a", text: "first" }), card({ id: "m2", subject: "bb:q:b", text: "second" }), card({ source: "recall", id: "r2", subject: "bb:p:a", text: "first", scope: "repo:a/b" })].flatMap((c) => (c === null ? [] : [c]));
		expect(rankAndCap(cards, null, 10).map((c) => c.ref)).toEqual(["m1", "m2", "r1"]);
		expect(rankAndCap(cards, "p", 10).map((c) => c.ref)).toEqual(["m1", "r1"]);
		expect(rankAndCap(cards, null, 2)).toHaveLength(2);
	});
});
