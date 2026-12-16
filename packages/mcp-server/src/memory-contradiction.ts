/**
 * Contradiction and supersession detection (MF11, `SUBSTRATE_MEMORY_CONTRADICTIONS`).
 *
 * Two standing memories contradict when they share a conflict key and their texts
 * differ once normalised. The key is the entry's structured identity, never its free
 * text: the scope, the kind, and the subject the writer named. Kind is the predicate
 * a governed entry carries (a `fact` about a subject and a `decision` about it are
 * different claims); the subject is the stable name the writer gave what the claim is
 * about. Text is compared only to decide whether two same-key entries actually disagree.
 *
 * Within one key the newest standing entry (by `created`, then id) is the winner, and
 * every older entry whose normalised text differs from the winner's is superseded by it.
 * One pair per conflicting older item, so a fixture with two conflicting facts yields
 * exactly one pair.
 *
 * Modes:
 * - `off`: nothing is read and nothing is written.
 * - `shadow`: pairs are detected and counted on stderr; nothing is written anywhere.
 * - `enforce`: each older item gets one Anda supersession (`revise`, the F16 pattern: the
 *   assertion's text gains a marker and its history is kept). The revise is keyed
 *   `contradiction:<older>:<newer>`, so a rerun replays rather than revising again.
 *   Nothing is deleted and no governed row is touched.
 *
 * The brief marks each superseded older item with `superseded_by` only under `enforce`
 * ({@link withContradictionMarks}). The mark is a pure function of the standing rows, the
 * same rule the enforce pass applies, so it needs no store write of its own.
 *
 * Normalisation (`normalizeAssertion`) is ASCII: lowercase, every character other than
 * `a-z`, `0-9` or whitespace removed, whitespace runs collapsed to one space, trimmed.
 * `wh_v_contradictions` applies the same rule in SQL.
 */
import { spaceForSurface, type NexusResult, type ReviseInput } from "./anda/port.ts";
import type { MemoryEntry } from "./types.ts";

export type ContradictionMode = "off" | "shadow" | "enforce";

/** Anything other than `shadow` or `enforce`, unset included, is off. */
export function parseContradictionMode(raw: string | undefined): ContradictionMode {
	const mode = raw?.trim().toLowerCase() ?? "";
	return mode === "shadow" || mode === "enforce" ? mode : "off";
}

/** The fields a contradiction is judged on. The caller passes standing rows only: superseded and forgotten rows are dropped first. */
export type AssertionRow = Pick<MemoryEntry, "id" | "scope" | "kind" | "subject" | "text" | "created" | "writer">;

/** One conflicting pair: the older item and the newest item it contradicts, under one key. */
export interface ContradictionPair {
	key: string;
	olderId: string;
	olderText: string;
	olderWriter: string;
	newerId: string;
}

/** Longest assertion text the nexus accepts (`MAX_ANDA_TEXT_CHARS`). */
const ANDA_TEXT_MAX_CHARS = 20_000;

/**
 * ASCII lowercase, letters, digits and the ASCII whitespace characters only, runs of whitespace collapsed to one space,
 * trimmed. `wh_v_contradictions` applies the same rule in SQL with POSIX classes, which match these characters exactly.
 */
export function normalizeAssertion(text: string): string {
	return text.toLowerCase().replace(/[^a-z0-9 \t\n\v\f\r]/g, "").replace(/[ \t\n\v\f\r]+/g, " ").trim();
}

/** The conflict identity: scope, kind and normalised subject. Null when the entry names no subject. */
export function assertionKey(row: Pick<AssertionRow, "scope" | "kind" | "subject">): string | null {
	if (typeof row.subject !== "string") return null;
	const subject = normalizeAssertion(row.subject);
	return subject === "" ? null : `${row.scope}|${row.kind}|${subject}`;
}

function formationMs(row: Pick<AssertionRow, "created">): number {
	const ms = Date.parse(row.created);
	return Number.isNaN(ms) ? 0 : ms;
}

function byFormation(a: AssertionRow, b: AssertionRow): number {
	return formationMs(a) - formationMs(b) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/**
 * The conflicting pairs among `rows`, ordered by key and then older id. Each key's
 * newest row wins; each older row whose normalised text differs from the winner's is
 * one pair. Rows without a key, and rows that repeat an id, are ignored.
 */
export function detectContradictions(rows: readonly AssertionRow[]): ContradictionPair[] {
	const groups = new Map<string, AssertionRow[]>();
	const seen = new Set<string>();
	for (const row of rows) {
		if (seen.has(row.id)) continue;
		seen.add(row.id);
		const key = assertionKey(row);
		if (key === null) continue;
		const group = groups.get(key);
		if (group === undefined) groups.set(key, [row]);
		else group.push(row);
	}
	const pairs: ContradictionPair[] = [];
	for (const key of [...groups.keys()].sort()) {
		const group = groups.get(key);
		if (group === undefined || group.length < 2) continue;
		const ordered = [...group].sort(byFormation);
		const newer = ordered[ordered.length - 1];
		if (newer === undefined) continue;
		const newerText = normalizeAssertion(newer.text);
		const olders = ordered.slice(0, -1).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
		for (const older of olders) {
			if (normalizeAssertion(older.text) === newerText) continue;
			pairs.push({ key, olderId: older.id, olderText: older.text, olderWriter: older.writer, newerId: newer.id });
		}
	}
	return pairs;
}

/** The text an enforced supersession revises the older assertion to: its own text, then the marker. Truncates the original, never the marker. */
export function supersessionText(olderText: string, newerId: string): string {
	// The Anda marker, F16 pattern: the assertion's history stays and the marker says what replaced it.
	const suffix = ` [superseded by contradiction ${newerId}]`;
	const head = olderText.slice(0, Math.max(0, ANDA_TEXT_MAX_CHARS - suffix.length));
	return head + suffix;
}

/**
 * The brief's view of `entries` under the contradiction mode. Only `enforce` marks: every older item in a
 * conflicting pair is returned as a copy whose `superseded_by` names the newer item. Off and shadow return the
 * same array untouched. The input is never mutated.
 */
export function withContradictionMarks<T extends AssertionRow & { superseded_by?: string | undefined }>(entries: readonly T[], mode: ContradictionMode | undefined): T[] {
	if (mode !== "enforce") return [...entries];
	const marks = new Map<string, string>();
	for (const pair of detectContradictions(entries)) marks.set(pair.olderId, pair.newerId);
	return entries.map((entry) => {
		const newerId = marks.get(entry.id);
		if (newerId === undefined || entry.superseded_by !== undefined) return entry;
		return { ...entry, superseded_by: newerId };
	});
}

/** What one pass did. `detected` is every conflicting pair; `superseded` is the pairs the nexus confirmed; `pending` the rest. */
export interface ContradictionPass {
	mode: ContradictionMode;
	detected: number;
	superseded: number;
	pending: number;
}

export interface ContradictionPassDeps {
	mode: ContradictionMode;
	/** The standing rows to judge. Read only when the mode is not off. */
	rows: () => Promise<readonly AssertionRow[]>;
	/** The nexus port's `revise`. Its refusals are counted as pending, never thrown. */
	revise: (input: ReviseInput) => Promise<NexusResult<{ revised: boolean }>>;
	/** One stderr line per pass in shadow mode. Carries counts only, never text or ids. */
	log?: (line: string) => void;
}

/**
 * Run one contradiction pass. Off reads nothing and writes nothing. Shadow detects and logs. Enforce revises each
 * older item in its writer's `sub-<surface>` space; a writer that names no valid space is pending, never guessed.
 * A refused or thrown revise is pending for the next pass, which replays the same key.
 */
export async function runContradictionPass(deps: ContradictionPassDeps): Promise<ContradictionPass> {
	if (deps.mode === "off") return { mode: "off", detected: 0, superseded: 0, pending: 0 };
	const pairs = detectContradictions(await deps.rows());
	if (deps.mode === "shadow") {
		deps.log?.(`memory contradictions (shadow): ${pairs.length} conflicting pair(s), nothing written`);
		return { mode: "shadow", detected: pairs.length, superseded: 0, pending: 0 };
	}
	let superseded = 0;
	let pending = 0;
	for (const pair of pairs) {
		const space = spaceForSurface(pair.olderWriter);
		if (space === null) {
			pending += 1;
			continue;
		}
		const result = await deps.revise({
			space,
			assertionId: pair.olderId,
			text: supersessionText(pair.olderText, pair.newerId),
			idempotencyKey: `contradiction:${pair.olderId}:${pair.newerId}`,
		});
		if (result.ok && result.value.revised) superseded += 1;
		else pending += 1;
	}
	return { mode: "enforce", detected: pairs.length, superseded, pending };
}
