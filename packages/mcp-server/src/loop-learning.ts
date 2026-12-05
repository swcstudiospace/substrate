/**
 * T7 learning loop: pure lineage + effect computation. No live call, no store,
 * no network: every input is injected and every answer is derived from it.
 *
 * The loop this module traces, one link at a time:
 *
 *   source session (miner) → lesson (teachable/memory write) → governance
 *   review record (quarantine gate verdict) → registry/memory promotion
 *   (skills registry row or memory promotion) → brief citation (the lesson ids
 *   a brief consumed, e.g. the `## Loop recall` pack's `lessons`).
 *
 * Proved here: `traceLessonLineage` resolves the full chain for the fixture
 * and returns null when a link is missing; `checkPromotionLineage` refuses a
 * lesson with no lineage, typed (`code: "unbroken-lineage-required"`), naming
 * the broken link; `detectSupersession` files exactly one review item per
 * contradiction and never auto-demotes; `lessonEffect` derives
 * consumed-per-brief and recurrence counts from injected graphs and
 * `renderEffectReport` renders those numbers as text.
 */

/** One link in the lineage chain, in loop order. */
export const LINEAGE_STEPS = [
	"source-session",
	"lesson",
	"governance-review",
	"registry-promotion",
	"brief-citation",
] as const;
export type LineageStep = (typeof LINEAGE_STEPS)[number];

/**
 * One recorded link. `ref` is the id this step produced; `prev` is the ref it
 * consumed (the previous link's `ref`), or null at the source session. Names
 * are by reference only: ids, paths and subjects, never a printed surrogate.
 */
export interface LineageEvent {
	step: LineageStep;
	ref: string;
	prev: string | null;
}

/** A lesson as the loop sees it: its id plus the refs the callers already carry. */
export interface LoopLesson {
	id: string;
	text?: string;
	session_id?: string;
	graph_id?: string;
}

/** The full, unbroken chain for one lesson. */
export interface LessonLineage {
	lessonId: string;
	/** The source session the lesson was mined from. */
	sessionId: string;
	/** The governance review record that cleared the lesson. */
	reviewId: string;
	/** The registry/memory promotion that made the lesson citable. */
	promotionId: string;
	/** The brief that cited the lesson (consumed its id). */
	citationId: string;
}

/** The typed refusal code for a lesson with no unbroken lineage. */
export const PROMOTION_REFUSAL_CODE = "unbroken-lineage-required" as const;

/**
 * Thrown by `requirePromotionLineage` when a lesson cannot promote: the
 * lineage is broken, and `brokenLink` names the first link that is missing.
 */
export class LineagePromotionError extends Error {
	readonly code = PROMOTION_REFUSAL_CODE;
	readonly brokenLink: LineageStep;
	readonly lessonId: string;

	constructor(lessonId: string, brokenLink: LineageStep) {
		super(
			`lesson "${lessonId}" cannot promote: ${PROMOTION_REFUSAL_CODE} (broken link: ${brokenLink})`,
		);
		this.name = "LineagePromotionError";
		this.brokenLink = brokenLink;
		this.lessonId = lessonId;
	}
}

/** The verdict a promotion check returns: the lineage, or the typed refusal. */
export type PromotionVerdict =
	| { ok: true; lineage: LessonLineage }
	| { ok: false; code: typeof PROMOTION_REFUSAL_CODE; brokenLink: LineageStep; lessonId: string };

function byStep(events: LineageEvent[], step: LineageStep, ref?: string): LineageEvent | undefined {
	return events.find((e) => e.step === step && (ref === undefined || e.ref === ref));
}

function after(events: LineageEvent[], step: LineageStep, prev: string): LineageEvent | undefined {
	return events.find((e) => e.step === step && e.prev === prev);
}

/**
 * Walk the chain from the lesson outward and name the first missing link, or
 * the full lineage when every link resolves. The chain is:
 * source session → lesson → governance review → registry promotion → brief
 * citation, each consuming the previous link's ref.
 */
function walkLineage(lesson: LoopLesson, events: LineageEvent[]): LessonLineage | { brokenLink: LineageStep } {
	const lessonEvent = byStep(events, "lesson", lesson.id);
	if (lessonEvent === undefined || lessonEvent.prev === null) {
		return { brokenLink: lessonEvent === undefined ? "lesson" : "source-session" };
	}
	const session = byStep(events, "source-session", lessonEvent.prev);
	if (session === undefined) return { brokenLink: "source-session" };

	const review = after(events, "governance-review", lesson.id);
	if (review === undefined) return { brokenLink: "governance-review" };

	const promotion = after(events, "registry-promotion", review.ref);
	if (promotion === undefined) return { brokenLink: "registry-promotion" };

	const citation = after(events, "brief-citation", promotion.ref);
	if (citation === undefined) return { brokenLink: "brief-citation" };

	return {
		lessonId: lesson.id,
		sessionId: session.ref,
		reviewId: review.ref,
		promotionId: promotion.ref,
		citationId: citation.ref,
	};
}

/**
 * The full lineage chain for one lesson, or null when a link is missing. A
 * lesson with no lineage resolves to null here and is refused at promotion by
 * `checkPromotionLineage` — never silently promoted.
 */
export function traceLessonLineage(lesson: LoopLesson, events: LineageEvent[]): LessonLineage | null {
	const walked = walkLineage(lesson, events);
	return "brokenLink" in walked ? null : walked;
}

/**
 * The governance promotion check: unbroken lineage is required at promotion.
 * Returns the lineage when every link resolves, and a typed refusal naming
 * the broken link otherwise.
 */
export function checkPromotionLineage(lesson: LoopLesson, events: LineageEvent[]): PromotionVerdict {
	const walked = walkLineage(lesson, events);
	if ("brokenLink" in walked) {
		return {
			ok: false,
			code: PROMOTION_REFUSAL_CODE,
			brokenLink: walked.brokenLink,
			lessonId: lesson.id,
		};
	}
	return { ok: true, lineage: walked };
}

/** Throwing form of `checkPromotionLineage`, for callers that fail closed. */
export function requirePromotionLineage(lesson: LoopLesson, events: LineageEvent[]): LessonLineage {
	const verdict = checkPromotionLineage(lesson, events);
	if (!verdict.ok) throw new LineagePromotionError(verdict.lessonId, verdict.brokenLink);
	return verdict.lineage;
}

/** How a taught lesson was later contradicted, if it was. */
export type LessonOutcome =
	| { type: "none" }
	| { type: "failure-recurrence"; evidence: string; failureMode?: string }
	| { type: "teachable-refutation"; evidence: string; teachableId?: string };

/**
 * One item filed for a human reviewer. `suggest: "review"` only: this loop
 * never demotes, retires or edits a lesson on its own.
 */
export interface ReviewItem {
	lessonId: string;
	evidence: string;
	suggest: "review";
	reason: string;
}

/**
 * File exactly one review item per contradiction (a taught failure mode
 * recurred, or a teachable moment refuted the lesson), and none otherwise.
 * The human still decides: no auto-demotion here.
 */
export function detectSupersession(lesson: LoopLesson, outcome: LessonOutcome): ReviewItem[] {
	if (outcome.type === "none") return [];
	const reason =
		outcome.type === "failure-recurrence"
			? `failure mode recurred despite the lesson${outcome.failureMode ? ` (${outcome.failureMode})` : ""}`
			: "teachable moment refutes the lesson";
	return [{ lessonId: lesson.id, evidence: outcome.evidence, suggest: "review", reason }];
}

/** One graph's brief effects, as injected by the caller. */
export interface EffectGraph {
	graphId: string;
	briefId: string;
	/** The lesson ids the brief consumed (cited). */
	consumedLessonIds: string[];
	/** The taught failure modes observed recurring under this graph. */
	recurredFailureModes: string[];
}

/** Lessons consumed by one brief, with the graph they ran under. */
export interface ConsumedPerBrief {
	graphId: string;
	briefId: string;
	consumed: string[];
}

/** How often one taught failure mode recurred, across the injected graphs. */
export interface RecurrenceCount {
	failureMode: string;
	count: number;
}

/** The measured effect of the taught lessons, per milestone input. */
export interface LessonEffect {
	consumedPerBrief: ConsumedPerBrief[];
	recurrence: RecurrenceCount[];
	totals: { briefs: number; lessonsConsumed: number; recurrences: number };
}

/**
 * Measure effect from injected inputs only: lessons consumed per brief, and
 * recurrence of taught failure modes. `lessons` bounds the lesson set;
 * consumed ids outside it are ignored, so an untaught id cannot inflate the
 * count.
 */
export function lessonEffect(lessons: LoopLesson[], graphs: EffectGraph[]): LessonEffect {
	const taught = new Set(lessons.map((l) => l.id));
	const consumedPerBrief = graphs.map((g) => ({
		graphId: g.graphId,
		briefId: g.briefId,
		consumed: g.consumedLessonIds.filter((id) => taught.has(id)),
	}));
	const counts = new Map<string, number>();
	for (const g of graphs) {
		for (const mode of g.recurredFailureModes) {
			counts.set(mode, (counts.get(mode) ?? 0) + 1);
		}
	}
	const recurrence: RecurrenceCount[] = [...counts.entries()]
		.map(([failureMode, count]) => ({ failureMode, count }))
		.sort((a, b) => a.failureMode.localeCompare(b.failureMode));
	return {
		consumedPerBrief,
		recurrence,
		totals: {
			briefs: graphs.length,
			lessonsConsumed: consumedPerBrief.reduce((n, c) => n + c.consumed.length, 0),
			recurrences: recurrence.reduce((n, r) => n + r.count, 0),
		},
	};
}

/**
 * Render the effect numbers as text: one line per brief (lessons consumed)
 * and one line per recurred failure mode. Consumed ids name lessons only.
 */
export function renderEffectReport(effect: LessonEffect): string {
	const lines = [
		`# Learning-loop effect`,
		`Briefs: ${effect.totals.briefs}, lessons consumed: ${effect.totals.lessonsConsumed}, recurrences: ${effect.totals.recurrences}`,
		`## Consumed per brief`,
		...effect.consumedPerBrief.map((c) => `- ${c.briefId} (${c.graphId}): ${c.consumed.join(", ") || "(none)"}`),
		`## Recurrence of taught failure modes`,
		...effect.recurrence.map((r) => `- ${r.failureMode}: ${r.count}`),
	];
	return lines.join("\n");
}
