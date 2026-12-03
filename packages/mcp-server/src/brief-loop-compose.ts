/**
 * Brief loop sections composition: join the rendered loop sections of a
 * brief into one block.
 *
 * `composeBriefSections` takes the already-rendered `frontier` section
 * (the output of `brief-loop-frontier.ts` `frontierSection`) and the
 * already-rendered `recall` section (the output of
 * `brief-loop-recall.ts` `loopRecallSection`) and joins them with a blank
 * line (`"\n\n"`, the brief's section separator). Exactly one non-empty
 * section passes through unchanged, and two empty sections compose to
 * the empty string, so appending the result leaves the brief
 * byte-identical when neither section rendered — the same fail-open
 * contract both section renderers already carry.
 *
 * Pure: no I/O, no cache, no wall clock — the inputs are the section
 * texts, the output is their join.
 */

/** The two rendered loop sections a brief composes. Null or missing counts as empty. */
export interface BriefSections {
	frontier?: string | null;
	recall?: string | null;
}

/**
 * Join the frontier and recall sections with `"\n\n"` when both are
 * non-empty, pass a single non-empty section through unchanged, and
 * return `""` when both are empty.
 */
export function composeBriefSections(sections: BriefSections): string {
	const frontier = sections.frontier ?? "";
	const recall = sections.recall ?? "";
	if (frontier === "") return recall;
	if (recall === "") return frontier;
	return `${frontier}\n\n${recall}`;
}
