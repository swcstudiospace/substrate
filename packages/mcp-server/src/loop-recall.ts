/**
 * GSPL discuss/plan recall packs (Phase 6, unit U1): the injected-source
 * memory a node consults before it discusses or plans.
 *
 * Proved here: `buildRecallPack` calls each injected source exactly once with
 * `{ graphId, nodeId, phase, kind }`; prior nodes are returned sorted
 * descending by similarity; lessons are filtered to the matching phase and
 * failure patterns to the matching kind; empty sources yield a well-formed
 * empty pack with zero counts (cold start). Nothing is invented: the pack
 * carries only what the sources return.
 */
import type { LoopPhase } from "./loop-event.ts";

/** The phases that consult recall before acting. */
export type RecallPhase = Extract<LoopPhase, "discuss" | "plan">;

/** What every injected recall source is called with, exactly once. */
export interface RecallQuery {
	graphId: string;
	nodeId: string;
	phase: RecallPhase;
	kind: string;
}

/** A previously similar node and how it turned out, as a source returns it. */
export interface PriorNode {
	nodeId: string;
	outcome: string;
	similarity: number;
}

/** A phase-tagged lesson, as a source returns it. */
export interface RecallLesson {
	id: string;
	phase: string;
	text: string;
}

/** A kind-tagged failure pattern, as a source returns it. */
export interface FailurePattern {
	kind: string;
	pattern: string;
}

/** The injected recall sources. No network is used; callers supply these. */
export interface RecallSources {
	priorNodes: (query: RecallQuery) => PriorNode[];
	lessons: (query: RecallQuery) => RecallLesson[];
	failurePatterns: (query: RecallQuery) => FailurePattern[];
}

/** The recall pack a discuss/plan node starts from. */
export interface RecallPack {
	graphId: string;
	nodeId: string;
	phase: RecallPhase;
	prior: PriorNode[];
	lessons: RecallLesson[];
	patterns: FailurePattern[];
	counts: { prior: number; lessons: number; patterns: number };
}

/**
 * Build the recall pack for one node. Each source is called exactly once with
 * `{ graphId, nodeId, phase, kind }`. Prior nodes are sorted descending by
 * similarity (the source array is not mutated); lessons and failure patterns
 * are filtered to the matching phase and kind. Empty sources yield an empty
 * pack with zero counts.
 */
export function buildRecallPack(input: {
	graphId: string;
	nodeId: string;
	phase: RecallPhase;
	kind: string;
	sources: RecallSources;
}): RecallPack {
	const { graphId, nodeId, phase, kind, sources } = input;
	const query: RecallQuery = { graphId, nodeId, phase, kind };

	const prior = [...sources.priorNodes(query)].sort((a, b) => b.similarity - a.similarity);
	const lessons = sources.lessons(query).filter((lesson) => lesson.phase === phase);
	const patterns = sources.failurePatterns(query).filter((pattern) => pattern.kind === kind);

	return {
		graphId,
		nodeId,
		phase,
		prior,
		lessons,
		patterns,
		counts: { prior: prior.length, lessons: lessons.length, patterns: patterns.length },
	};
}
