/**
 * The Nexus-thinking planner hint (v1.18 phase 121, NF18). When an agent claims a graph node, the claim reply can carry what the
 * Cognitive Nexus already knows about that node: earlier assertions that mention its Linear identifier or node id (earlier claims,
 * completions, handoffs, failures). Read-only: one `recall`, under a deadline. The hint rides the claim reply; it never gates,
 * delays past its deadline, or changes the claim.
 *
 * `SUBSTRATE_PLAN_HINT=on` enables it; off adds nothing. A Nexus that is down, not configured or slow adds no hint.
 */
import type { NexusPort, RecallHit } from "./anda/port.ts";

export const PLAN_HINT_DEADLINE_MS = 800;
export const PLAN_HINT_MAX_HITS = 3;
export const PLAN_HINT_MAX_TEXT = 240;

export interface PlanHint {
	/** What the claim was matched on. */
	about: string;
	similar: { concept: string; text: string; score: number; provenance: string | null }[];
}

const clip = (s: string, n: number): string => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/** The words a hint searches for: the Linear identifier when the node has one, else the node id. */
export const hintQuery = (node: { linear_identifier: string | null; node_id: string }): string => node.linear_identifier ?? node.node_id;

/** Hits above a floor, best first, bounded and clipped. Pure. */
export function shapeHint(about: string, hits: readonly RecallHit[], minScore = 0.2): PlanHint | null {
	const similar = hits
		.filter((h) => Number.isFinite(h.score) && h.score >= minScore && h.text.trim() !== "")
		.sort((a, b) => b.score - a.score || (a.concept < b.concept ? -1 : 1))
		.slice(0, PLAN_HINT_MAX_HITS)
		.map((h) => ({ concept: h.concept, text: clip(h.text.replace(/\s+/g, " ").trim(), PLAN_HINT_MAX_TEXT), score: h.score, provenance: h.provenance }));
	return similar.length === 0 ? null : { about, similar };
}

/** One bounded recall. Never rejects; returns null on any refusal, fault or deadline. */
export async function planHintFor(port: Pick<NexusPort, "recall">, input: { space: string; node: { linear_identifier: string | null; node_id: string } }, deadlineMs = PLAN_HINT_DEADLINE_MS): Promise<PlanHint | null> {
	const about = hintQuery(input.node);
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		const answer = await Promise.race([
			port.recall({ space: input.space, query: about, limit: 6, tokenBudget: 400 }),
			new Promise<null>((resolve) => {
				timer = setTimeout(() => resolve(null), deadlineMs);
			}),
		]);
		if (answer === null || !answer.ok) return null;
		return shapeHint(about, answer.value.hits);
	} catch {
		return null;
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}
