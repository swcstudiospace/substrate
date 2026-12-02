/**
 * GSPL live-wiring unit 3: the `## Loop recall` section of a brief.
 *
 * The brief writer (behind `SUBSTRATE_LOOP_RECALL`, default off) renders the
 * section from an injected recall pack (`loop-recall.ts`'s `RecallPack`); this
 * module makes no live call itself. `loopRecallSection` renders the pack's
 * counts, its prior nodes (`nodeId` plus outcome) and its failure patterns; a
 * null pack renders an empty string, so the flag-off path leaves the brief
 * byte-identical. `composeLoopRecallSection` runs the injected builder once
 * and fails open: a builder that throws renders no section.
 *
 * Proved here: a pack renders a `## Loop recall` section with its counts,
 * prior ids and outcomes and failure patterns; a null pack renders ""; an
 * empty (cold-start) pack renders the header and zero counts; the compose
 * helper calls the builder exactly once and a throwing builder renders "".
 */
import type { RecallPack } from "./loop-recall.ts";

/** The heading of the section, fixed so a served brief can be asked whether it carries loop recall. */
export const LOOP_RECALL_TITLE = "## Loop recall";

/**
 * The `## Loop recall` section for one recall pack, as brief text: the
 * heading, one counts line, one line per prior node (`nodeId` and outcome),
 * and one line per failure pattern (kind and pattern). A null pack renders an
 * empty string, so appending the result leaves the brief byte-identical (the
 * flag-off path). Lines join with "\n", as the full brief profile does.
 */
export function loopRecallSection(pack: RecallPack | null): string {
	if (pack === null) return "";
	const lines = [
		LOOP_RECALL_TITLE,
		`Prior: ${pack.counts.prior}, lessons: ${pack.counts.lessons}, failure patterns: ${pack.counts.patterns}`,
		...pack.prior.map((node) => `- ${node.nodeId}: ${node.outcome}`),
		...pack.patterns.map((pattern) => `- ${pattern.kind}: ${pattern.pattern}`),
	];
	return lines.join("\n");
}

/**
 * Render the section from the pack an injected builder returns. The builder
 * is called exactly once; a builder that throws fails open to an empty string,
 * and a null pack renders the empty string too. No live call is made here:
 * building the pack (cache, sources) stays with the caller.
 */
export function composeLoopRecallSection(buildPack: () => RecallPack | null): string {
	try {
		return loopRecallSection(buildPack());
	} catch {
		return "";
	}
}
