/** Line-based three-way merge: what each side changed against the base, combined, with overlaps left as hunks. */
import type { PlanningMergeHunk } from "../../catalogue/planning.ts";

/** Merged text in order: settled lines, or the index of a hunk that needs a resolution. */
export type Segment = string | number;
export interface Merge {
	readonly segments: readonly Segment[];
	readonly hunks: readonly PlanningMergeHunk[];
}

/** For each base line, the line of `other` it is matched with in a longest common subsequence, or -1. */
function matches(base: readonly string[], other: readonly string[]): Int32Array {
	const width = other.length + 1;
	const table = new Uint16Array((base.length + 1) * width);
	for (let i = base.length - 1; i >= 0; i -= 1) {
		for (let j = other.length - 1; j >= 0; j -= 1) {
			table[i * width + j] = base[i] === other[j] ? (table[(i + 1) * width + j + 1] ?? 0) + 1 : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
		}
	}
	const found = new Int32Array(base.length).fill(-1);
	for (let i = 0, j = 0; i < base.length && j < other.length; ) {
		if (base[i] === other[j]) {
			found[i] = j;
			i += 1;
			j += 1;
		} else if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)) i += 1;
		else j += 1;
	}
	return found;
}

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((line, index) => line === b[index]);

export function merge3(baseText: string, oursText: string, theirsText: string): Merge {
	const base = baseText.split("\n");
	const ours = oursText.split("\n");
	const theirs = theirsText.split("\n");
	const inOurs = matches(base, ours);
	const inTheirs = matches(base, theirs);
	const segments: Segment[] = [];
	const hunks: PlanningMergeHunk[] = [];
	const chunk = (start: number, b: string[], o: string[], t: string[]): void => {
		if (same(o, b)) segments.push(...t);
		else if (same(t, b) || same(o, t)) segments.push(...o);
		else if (b.length > 1 && o.length === b.length && t.length === b.length) {
			// Edits that kept the line count are judged line by line, so neighbouring lines do not conflict.
			for (let k = 0; k < b.length; k += 1) chunk(start + k, [b[k] ?? ""], [o[k] ?? ""], [t[k] ?? ""]);
		} else {
			segments.push(hunks.length);
			hunks.push({ startLine: start + 1, base: b.join("\n"), ours: o.join("\n"), theirs: t.join("\n"), resolution: null });
		}
	};
	let b = 0;
	let o = 0;
	let t = 0;
	for (let index = 0; index <= base.length; index += 1) {
		const atEnd = index === base.length;
		const inO = atEnd ? ours.length : (inOurs[index] ?? -1);
		const inT = atEnd ? theirs.length : (inTheirs[index] ?? -1);
		if (inO < 0 || inT < 0) continue;
		chunk(b, base.slice(b, index), ours.slice(o, inO), theirs.slice(t, inT));
		if (!atEnd) segments.push(base[index] ?? "");
		b = index + 1;
		o = inO + 1;
		t = inT + 1;
	}
	return { segments, hunks };
}

/** The merged text; `manual` supplies the text of each manually resolved hunk by its index. */
export function render(merge: Merge, manual: ReadonlyMap<number, string>): string {
	const lines: string[] = [];
	for (const segment of merge.segments) {
		if (typeof segment === "string") {
			lines.push(segment);
			continue;
		}
		const hunk = merge.hunks[segment];
		if (hunk === undefined || hunk.resolution === null) throw new Error("a hunk has no resolution");
		const text = hunk.resolution === "ours" ? hunk.ours : hunk.resolution === "theirs" ? hunk.theirs : (manual.get(segment) ?? "");
		if (text !== "") lines.push(text);
	}
	return lines.join("\n");
}
