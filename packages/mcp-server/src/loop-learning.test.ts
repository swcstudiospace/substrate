/**
 * `loop-learning`: pure lineage + effect computation for the T7 learning
 * loop (source session → lesson → governance review → registry/memory
 * promotion → brief citation).
 *
 * Proved here, on the worked fixtures from `docs/runbooks/learning-loop.md`:
 * the lineage fixture resolves end to end; a contradiction files exactly one
 * review item; a lesson with no lineage refuses promotion, typed; and the
 * effect report renders consumed-per-brief and recurrence numbers from
 * injected inputs.
 */
import { describe, expect, test } from "bun:test";
import {
	checkPromotionLineage,
	detectSupersession,
	lessonEffect,
	renderEffectReport,
	requirePromotionLineage,
	traceLessonLineage,
	type LineageEvent,
	type LoopLesson,
} from "./loop-learning.ts";

/** Worked example A: the full chain, session → citation, for lesson `teachable:retry-budget`. */
const LESSON: LoopLesson = {
	id: "teachable:retry-budget",
	text: "cap retries at three before paging the human",
	session_id: "sess-p29-teachable",
	graph_id: "ut-teach",
};

const FULL_CHAIN: LineageEvent[] = [
	{ step: "source-session", ref: "sess-p29-teachable", prev: null },
	{ step: "lesson", ref: "teachable:retry-budget", prev: "sess-p29-teachable" },
	{ step: "governance-review", ref: "review:mem_1", prev: "teachable:retry-budget" },
	{ step: "registry-promotion", ref: "skill:retry-budget@3", prev: "review:mem_1" },
	{ step: "brief-citation", ref: "brief:ut-teach/N2", prev: "skill:retry-budget@3" },
];

describe("traceLessonLineage", () => {
	test("the lineage fixture resolves end to end: session → lesson → review → promotion → brief citation", () => {
		expect(traceLessonLineage(LESSON, FULL_CHAIN)).toEqual({
			lessonId: "teachable:retry-budget",
			sessionId: "sess-p29-teachable",
			reviewId: "review:mem_1",
			promotionId: "skill:retry-budget@3",
			citationId: "brief:ut-teach/N2",
		});
	});

	test("a missing link resolves to null, not a partial chain", () => {
		const broken = FULL_CHAIN.filter((e) => e.step !== "governance-review");
		expect(traceLessonLineage(LESSON, broken)).toBe(null);
	});
});

describe("promotion lineage gate", () => {
	test("a lesson with no lineage refuses promotion, typed and naming the broken link", () => {
		const orphan: LoopLesson = { id: "teachable:unreviewed" };
		const verdict = checkPromotionLineage(orphan, []);
		expect(verdict).toEqual({
			ok: false,
			code: "unbroken-lineage-required",
			brokenLink: "lesson",
			lessonId: "teachable:unreviewed",
		});
		expect(() => requirePromotionLineage(orphan, [])).toThrow("unbroken-lineage-required");
	});

	test("a reviewed but uncited lesson refuses promotion naming the citation link", () => {
		const uncited = FULL_CHAIN.filter((e) => e.step !== "brief-citation");
		expect(checkPromotionLineage(LESSON, uncited)).toEqual({
			ok: false,
			code: "unbroken-lineage-required",
			brokenLink: "brief-citation",
			lessonId: "teachable:retry-budget",
		});
	});

	test("the full chain promotes and returns its lineage", () => {
		expect(checkPromotionLineage(LESSON, FULL_CHAIN)).toEqual({
			ok: true,
			lineage: {
				lessonId: "teachable:retry-budget",
				sessionId: "sess-p29-teachable",
				reviewId: "review:mem_1",
				promotionId: "skill:retry-budget@3",
				citationId: "brief:ut-teach/N2",
			},
		});
	});
});

describe("detectSupersession", () => {
	test("worked example B: a recurred failure mode files exactly one review item, never an auto-demotion", () => {
		const items = detectSupersession(LESSON, {
			type: "failure-recurrence",
			evidence: "graph ut-t9: retries ran to seven before paging",
			failureMode: "skipped-retry-budget",
		});
		expect(items).toHaveLength(1);
		expect(items[0]).toEqual({
			lessonId: "teachable:retry-budget",
			evidence: "graph ut-t9: retries ran to seven before paging",
			suggest: "review",
			reason: "failure mode recurred despite the lesson (skipped-retry-budget)",
		});
	});

	test("a teachable refutation files exactly one review item too", () => {
		const items = detectSupersession(LESSON, {
			type: "teachable-refutation",
			evidence: "teachable:paging-policy now teaches page at two",
		});
		expect(items).toHaveLength(1);
		expect(items[0]?.suggest).toBe("review");
	});

	test("no contradiction files no review item", () => {
		expect(detectSupersession(LESSON, { type: "none" })).toEqual([]);
	});
});

describe("lessonEffect", () => {
	test("the effect report renders consumed-per-brief and recurrence numbers from injected inputs", () => {
		const lessons = [LESSON, { id: "teachable:paging-policy", text: "page at two" }];
		const effect = lessonEffect(lessons, [
			{
				graphId: "ut-teach",
				briefId: "brief:ut-teach/N2",
				consumedLessonIds: ["teachable:retry-budget", "teachable:paging-policy", "teachable:not-taught"],
				recurredFailureModes: ["skipped-retry-budget"],
			},
			{
				graphId: "ut-t9",
				briefId: "brief:ut-t9/N1",
				consumedLessonIds: ["teachable:retry-budget"],
				recurredFailureModes: ["skipped-retry-budget", "skipped-review"],
			},
		]);

		// An untaught id never inflates the count.
		expect(effect.consumedPerBrief).toEqual([
			{ graphId: "ut-teach", briefId: "brief:ut-teach/N2", consumed: ["teachable:retry-budget", "teachable:paging-policy"] },
			{ graphId: "ut-t9", briefId: "brief:ut-t9/N1", consumed: ["teachable:retry-budget"] },
		]);
		expect(effect.recurrence).toEqual([
			{ failureMode: "skipped-retry-budget", count: 2 },
			{ failureMode: "skipped-review", count: 1 },
		]);
		expect(effect.totals).toEqual({ briefs: 2, lessonsConsumed: 3, recurrences: 3 });

		expect(renderEffectReport(effect)).toBe(
			[
				"# Learning-loop effect",
				"Briefs: 2, lessons consumed: 3, recurrences: 3",
				"## Consumed per brief",
				"- brief:ut-teach/N2 (ut-teach): teachable:retry-budget, teachable:paging-policy",
				"- brief:ut-t9/N1 (ut-t9): teachable:retry-budget",
				"## Recurrence of taught failure modes",
				"- skipped-retry-budget: 2",
				"- skipped-review: 1",
			].join("\n"),
		);
	});

	test("cold start renders zero counts", () => {
		const effect = lessonEffect([], []);
		expect(effect.totals).toEqual({ briefs: 0, lessonsConsumed: 0, recurrences: 0 });
		expect(renderEffectReport(effect)).toContain("Briefs: 0, lessons consumed: 0, recurrences: 0");
	});
});
