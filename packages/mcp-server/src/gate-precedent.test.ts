import { describe, expect, test } from "bun:test";
import { contentWords, findPrecedents, gatePrecedentFromEnv, jaccard, type PrecedentRow } from "./gate-precedent.ts";
import { htilShapeFingerprint } from "./loop-htil-bus.ts";

const NOW = Date.parse("2026-12-20T00:00:00.000Z");
const OPTIONS = [{ label: "Squash" }, { label: "Rebase" }];
let n = 0;
const ruling = (header: string, question: string, answer: string, daysAgo: number, over: Partial<PrecedentRow> = {}): PrecedentRow => ({ question_id: `q-${++n}`, fingerprint: htilShapeFingerprint({ header, question, options: OPTIONS }), header, question, options: OPTIONS, answer, answered_by: "ove", answered_at: new Date(NOW - daysAgo * 86_400_000).toISOString(), project: "substrate", graph_id: "g1", severity: "normal", ...over });
const Q = { header: "Merge strategy", question: "Squash or rebase when merging a feature branch?", options: OPTIONS };

describe("words and similarity", () => {
	test("content words drop short and stop words; jaccard is shared over union, 0 for empty", () => {
		expect([...contentWords("Should we squash the merge of THIS branch?")].sort()).toEqual(["branc", "merge", "squas"]);
		expect(contentWords("squashed squashing squash")).toEqual(new Set(["squas"]));
		expect(jaccard(new Set(["a", "b"]), new Set(["b", "c"]))).toBeCloseTo(1 / 3, 6);
		expect(jaccard(new Set(), new Set(["x"]))).toBe(0);
	});
});

describe("findPrecedents", () => {
	test("no rulings means ask", () => {
		expect(findPrecedents(Q, [], NOW)).toEqual({ matches: [], recommendation: "ask", best: null });
	});

	test("the same shape ruled twice, unanimously and recently, is binding: answer from precedent", () => {
		const rows = [ruling(Q.header, Q.question, "Squash", 30), ruling(Q.header, Q.question, "squash", 10, { project: "core", graph_id: "g2" })];
		const result = findPrecedents(Q, rows, NOW);
		expect(result.recommendation).toBe("answer-from-precedent");
		expect(result.best).toMatchObject({ kind: "exact", score: 1, count: 2, agreement: 1, top_answer: "squash", applicable: true, confidence: "binding" });
		expect(result.best?.rulings.map((r) => r.project)).toEqual(["core", "substrate"]);
	});

	test("a single ruling, a disagreement, a stale ruling, or a ruling the new options do not offer is advisory, never binding", () => {
		const one = findPrecedents(Q, [ruling(Q.header, Q.question, "Squash", 5)], NOW);
		expect(one).toMatchObject({ recommendation: "ask", matches: [{ confidence: "advisory", count: 1 }] });
		const split = findPrecedents(Q, [ruling(Q.header, Q.question, "Squash", 5), ruling(Q.header, Q.question, "Rebase", 4)], NOW);
		expect(split.matches[0]).toMatchObject({ confidence: "advisory", agreement: 0.5, top_answer: "Rebase" });
		const stale = findPrecedents(Q, [ruling(Q.header, Q.question, "Squash", 400), ruling(Q.header, Q.question, "Squash", 300)], NOW);
		expect(stale.recommendation).toBe("ask");
		// A ruling the new question does not offer (the old one had a third option) is shown, but cannot be applied.
		const wider = [...OPTIONS, { label: "Merge commit" }];
		const widerRows = [ruling(Q.header, Q.question, "Merge commit", 3, { options: wider, fingerprint: htilShapeFingerprint({ header: Q.header, question: Q.question, options: wider }) }), ruling(Q.header, Q.question, "Merge commit", 2, { options: wider, fingerprint: htilShapeFingerprint({ header: Q.header, question: Q.question, options: wider }) })];
		const notOffered = findPrecedents(Q, widerRows, NOW);
		expect(notOffered.recommendation).toBe("ask");
		expect(notOffered.matches[0]).toMatchObject({ kind: "similar", applicable: false, confidence: "advisory" });
	});

	test("a differently worded question matches by content words as similar, advisory only", () => {
		const rows = [ruling("Merge approach", "Should a feature branch be squashed or rebased when merging?", "Squash", 5), ruling("Merge approach", "Should a feature branch be squashed or rebased when merging?", "Squash", 6)];
		const result = findPrecedents({ header: "Merge strategy", question: "Squash or rebase when merging a feature branch?", options: OPTIONS }, rows, NOW);
		expect(result.matches[0]).toMatchObject({ kind: "similar", confidence: "advisory", count: 2 });
		expect(result.matches[0]?.score).toBeGreaterThanOrEqual(0.6);
		expect(result.recommendation).toBe("ask");
	});

	test("an unrelated question matches nothing; exact outranks similar", () => {
		expect(findPrecedents({ header: "Database", question: "Which postgres version to deploy?" }, [ruling(Q.header, Q.question, "Squash", 5)], NOW).matches).toEqual([]);
		const rows = [ruling("Merge approach", "Should a feature branch be squashed or rebased when merging?", "Squash", 1), ruling(Q.header, Q.question, "Rebase", 20)];
		expect(findPrecedents(Q, rows, NOW).matches.map((m) => m.kind)).toEqual(["exact", "similar"]);
	});

	test("a question with no options of its own can apply any ruling", () => {
		const rows = [ruling(Q.header, Q.question, "Squash", 5), ruling(Q.header, Q.question, "Squash", 6)];
		const noOptions = findPrecedents({ header: Q.header, question: Q.question }, rows, NOW);
		// The shape includes the option labels, so with none offered the match is by words and stays advisory.
		expect(noOptions.matches[0]).toMatchObject({ kind: "similar", applicable: true, confidence: "advisory" });
	});
});

describe("settings", () => {
	test("on for 1, true, yes or on; anything else is off", () => {
		expect(gatePrecedentFromEnv(" ON ")).toBe(true);
		expect(gatePrecedentFromEnv("true")).toBe(true);
		expect(gatePrecedentFromEnv("onn")).toBe(false);
		expect(gatePrecedentFromEnv("2")).toBe(false);
	});
});
