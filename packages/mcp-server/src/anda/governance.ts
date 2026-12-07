/**
 * Governance planners for the Cognitive Nexus (Anda Brain) integration (SPE-45773): supersession
 * sync (F9), capsule anchoring (F10), skill candidates (F11) and teachable / commitment
 * observation mapping (F12).
 *
 * Pure planners and builders: no I/O of their own. The one effectful entry point,
 * {@link applySupersessionPlan}, talks only to the injected {@link NexusPort} and never rejects.
 * Invalid runtime input is skipped, answered with `null` / an empty list, or — for the capsule
 * builders, where bad input is a programmer error rather than data — thrown as `TypeError`.
 * Nothing here ever falls back to a guessed space.
 *
 * - F9 (supersession sync): {@link planSupersession} diffs local assertions (each knowing
 *   whether it has been superseded locally) against what the nexus holds, into a deterministic
 *   plan. A plan only ever *dry-runs* forgets; a real forget needs an explicit
 *   `{ confirmForget: true }` at apply time. Nexus-only ids are reported as orphans and are
 *   never auto-forgotten — this module has no local truth that says they should not exist.
 * - F10 (capsule anchoring): {@link capsuleLeaf} names one exported capsule digest as a
 *   colon-delimited leaf string; {@link capsuleHourRoot} reduces one hour's leaves to the
 *   ledger's RFC 6962 Merkle root; {@link capsuleAnchorRecord} buckets a capsule into its UTC
 *   anchor hour.
 * - F11 (skill candidates): {@link skillCandidates} ranks procedures by observed success.
 *   Every candidate's status is the literal `"unproven"`: an independent trial pipeline grades
 *   skills, and this module never promotes one.
 * - F12 (teachables): {@link teachableObserveInput} / {@link commitmentObserveInput} map a
 *   lesson or a commitment to the {@link ObserveInput} that forms it into memory, in the owning
 *   surface's own space, replaying under `teachable:<id>` / `commitment:<id>`.
 */
import { createHash } from "node:crypto";
import { hourIso, hourStart, merkleRootHex } from "@substrate/ledger";
import {
	spaceForSurface,
	type ForgetInput,
	type ForgetOutput,
	type NexusPort,
	type NexusResult,
	type ObserveInput,
	type ReviseInput,
} from "./port.ts";

/** Most assertions per side {@link planSupersession} will diff; input past the cap is ignored. */
const ASSERTIONS_MAX = 10_000;
/** Most capsule leaves {@link capsuleHourRoot} will reduce into one hour root. */
const CAPSULE_LEAVES_MAX = 100_000;
/** Most procedure rows {@link skillCandidates} will consider. */
const PROCEDURES_MAX = 1_000;
/** Most skill candidates ever returned. */
const SKILL_CANDIDATES_MAX = 10;
/** Fewest observed successes before a procedure may be a skill candidate. */
const SKILL_MIN_SUCCESSES = 3;
/** Longest observation text the F12 mappers ever form; the body is truncated to fit. */
const TEXT_MAX_CHARS = 20_000;
/** A capsule digest must be exactly 64 hex characters (either case; leaves carry it lowercase). */
const DIGEST_HEX_PATTERN = /^[0-9a-fA-F]{64}$/;

/** One string on one line: every CR/LF run becomes a single space. */
function singleLine(text: string): string {
	return text.replace(/[\r\n]+/g, " ");
}

/** `prefix + body`, with `body` (and, if it alone overflows, `prefix`) truncated so the result fits `cap`. */
function fitText(prefix: string, body: string, cap: number): string {
	if (prefix.length >= cap) return prefix.slice(0, cap);
	return prefix + body.slice(0, cap - prefix.length);
}

/** Total order on ids: ascending by code unit, so every plan list is deterministic. */
function byIdAsc(a: string, b: string): number {
	return a < b ? -1 : a > b ? 1 : 0;
}

// ---------------------------------------------------------------------------
// F9: supersession sync
// ---------------------------------------------------------------------------

/** One assertion as local truth knows it: its text, and whether local state has superseded it. */
export interface SupersessionLocalAssertion {
	assertionId: string;
	text: string;
	superseded: boolean;
}

/** One assertion as the nexus currently holds it. */
export interface SupersessionNexusAssertion {
	assertionId: string;
	text: string;
}

/**
 * The diff of local truth against the nexus, each list ordered by `assertionId` ascending.
 * `revise` / `forgetDryRun` carry every field of a {@link ReviseInput} / {@link ForgetInput}
 * except `space` — a plan is space-free; {@link applySupersessionPlan} binds the space when it
 * executes. `forgetDryRun` entries always have `dryRun: true`: planning never arms a real
 * forget. `missing` names live local assertions the nexus does not hold at all (there is
 * nothing to revise); `orphans` names nexus assertions with no local counterpart, reported
 * for a human to judge and never auto-forgotten.
 */
export interface SupersessionPlan {
	revise: Omit<ReviseInput, "space">[];
	forgetDryRun: Omit<ForgetInput, "space">[];
	inSync: string[];
	missing: string[];
	orphans: string[];
}

/** First 16 hex chars of the SHA-256 of `text` (UTF-8): the content tag in a revise idempotency key. */
function sha16(text: string): string {
	return createHash("sha256").update(text, "utf8").digest("hex").slice(0, 16);
}

/**
 * Diff `local` against `nexus` into a {@link SupersessionPlan}. Per local assertion present in
 * the nexus: superseded ⇒ a dry-run forget; not superseded with differing text ⇒ a revise
 * replaying under `supersede:<assertionId>:<sha16(text)>`; identical text ⇒ in sync. A
 * superseded assertion the nexus no longer holds is already in its desired state, so it too
 * is in sync; a live one the nexus does not hold is `missing`. Nexus-only ids are `orphans`.
 *
 * Non-array input diffs as empty; entries without a non-empty string `assertionId` or a string
 * `text` are skipped; `superseded` counts only when exactly `true`; duplicate ids keep their
 * first entry per side; each side is capped at {@link ASSERTIONS_MAX} entries. Never throws.
 */
export function planSupersession(
	local: readonly SupersessionLocalAssertion[],
	nexus: readonly SupersessionNexusAssertion[],
): SupersessionPlan {
	const nexusById = new Map<string, string>();
	if (Array.isArray(nexus)) {
		for (const entry of nexus.slice(0, ASSERTIONS_MAX)) {
			if (entry === null || typeof entry !== "object") continue;
			if (typeof entry.assertionId !== "string" || entry.assertionId === "") continue;
			if (typeof entry.text !== "string") continue;
			if (!nexusById.has(entry.assertionId)) nexusById.set(entry.assertionId, entry.text);
		}
	}

	const plan: SupersessionPlan = { revise: [], forgetDryRun: [], inSync: [], missing: [], orphans: [] };
	const seenLocal = new Set<string>();
	if (Array.isArray(local)) {
		for (const entry of local.slice(0, ASSERTIONS_MAX)) {
			if (entry === null || typeof entry !== "object") continue;
			if (typeof entry.assertionId !== "string" || entry.assertionId === "") continue;
			if (typeof entry.text !== "string") continue;
			if (seenLocal.has(entry.assertionId)) continue;
			seenLocal.add(entry.assertionId);
			const nexusText = nexusById.get(entry.assertionId);
			if (entry.superseded === true) {
				if (nexusText === undefined) plan.inSync.push(entry.assertionId);
				else plan.forgetDryRun.push({ assertionId: entry.assertionId, dryRun: true });
			} else if (nexusText === undefined) {
				plan.missing.push(entry.assertionId);
			} else if (nexusText === entry.text) {
				plan.inSync.push(entry.assertionId);
			} else {
				plan.revise.push({
					assertionId: entry.assertionId,
					text: entry.text,
					idempotencyKey: `supersede:${entry.assertionId}:${sha16(entry.text)}`,
				});
			}
		}
	}

	for (const assertionId of nexusById.keys()) {
		if (!seenLocal.has(assertionId)) plan.orphans.push(assertionId);
	}

	plan.revise.sort((a, b) => byIdAsc(a.assertionId, b.assertionId));
	plan.forgetDryRun.sort((a, b) => byIdAsc(a.assertionId, b.assertionId));
	plan.inSync.sort(byIdAsc);
	plan.missing.sort(byIdAsc);
	plan.orphans.sort(byIdAsc);
	return plan;
}

/** How one applied plan settled: every executed item with its own {@link NexusResult}, in execution order. */
export interface SupersessionApplyResult {
	revise: { assertionId: string; result: NexusResult<{ revised: boolean }> }[];
	forget: { assertionId: string; dryRun: boolean; result: NexusResult<ForgetOutput> }[];
}

/**
 * Execute `plan` against `port` in `space`: every revise in plan order, then every forget in
 * plan order, sequentially. A forget runs for real (`dryRun: false`) only when the caller
 * passes `{ confirmForget: true }`; otherwise it keeps the plan's `dryRun: true`. Orphans,
 * missing and in-sync ids are reports, not work — nothing is called for them.
 *
 * Never rejects: a port method that throws or rejects anyway (the port contract says it never
 * does) is collected as `{ ok: false, reason: "unavailable" }` for that item and execution
 * continues. A `space` that is not a non-empty string refuses every item as `input-refused`
 * with zero port calls.
 */
export async function applySupersessionPlan(
	port: NexusPort,
	space: string,
	plan: SupersessionPlan,
	opts?: { confirmForget?: boolean },
): Promise<SupersessionApplyResult> {
	const applied: SupersessionApplyResult = { revise: [], forget: [] };
	const revise = Array.isArray(plan?.revise) ? plan.revise : [];
	const forgetDryRun = Array.isArray(plan?.forgetDryRun) ? plan.forgetDryRun : [];
	const confirmForget = opts?.confirmForget === true;
	if (typeof space !== "string" || space === "") {
		for (const item of revise) applied.revise.push({ assertionId: item?.assertionId ?? "", result: { ok: false, reason: "input-refused" } });
		for (const item of forgetDryRun) {
			applied.forget.push({ assertionId: item?.assertionId ?? "", dryRun: !confirmForget, result: { ok: false, reason: "input-refused" } });
		}
		return applied;
	}

	for (const item of revise) {
		const assertionId = item?.assertionId ?? "";
		let result: NexusResult<{ revised: boolean }>;
		try {
			result = await port.revise({ space, assertionId: item.assertionId, text: item.text, idempotencyKey: item.idempotencyKey });
		} catch {
			result = { ok: false, reason: "unavailable" };
		}
		applied.revise.push({ assertionId, result });
	}
	for (const item of forgetDryRun) {
		const assertionId = item?.assertionId ?? "";
		const dryRun = !confirmForget;
		let result: NexusResult<ForgetOutput>;
		try {
			result = await port.forget({ space, assertionId: item.assertionId, dryRun });
		} catch {
			result = { ok: false, reason: "unavailable" };
		}
		applied.forget.push({ assertionId, dryRun, result });
	}
	return applied;
}

// ---------------------------------------------------------------------------
// F10: capsule anchoring
// ---------------------------------------------------------------------------

/**
 * The leaf string naming one exported capsule: `anda-capsule:v1:<space>:<digestHex>:<bytes>`,
 * with `digestHex` lowercased so one digest names one leaf however it was cased on input.
 *
 * A pure builder: bad arguments are programmer error, so they throw `TypeError` — `digestHex`
 * not exactly 64 hex characters, `space` empty or carrying a `:` / whitespace (it must survive
 * colon-delimited parsing), or `bytes` not a non-negative safe integer.
 */
export function capsuleLeaf(space: string, digestHex: string, bytes: number): string {
	if (typeof space !== "string" || space === "" || /[:\s]/.test(space)) {
		throw new TypeError("capsuleLeaf: space must be a non-empty string without ':' or whitespace");
	}
	if (typeof digestHex !== "string" || !DIGEST_HEX_PATTERN.test(digestHex)) {
		throw new TypeError("capsuleLeaf: digestHex must be exactly 64 hex characters");
	}
	if (!Number.isSafeInteger(bytes) || bytes < 0) {
		throw new TypeError("capsuleLeaf: bytes must be a non-negative safe integer");
	}
	return `anda-capsule:v1:${space}:${digestHex.toLowerCase()}:${bytes}`;
}

/**
 * The Merkle root of one hour's capsule `leaves`: each leaf string is hashed (SHA-256 hex over
 * its UTF-8 bytes) and the hashes are reduced by the ledger's `merkleRootHex` (RFC 6962: leaf
 * `SHA256(0x00 ‖ hash)`, nodes `SHA256(0x01 ‖ left ‖ right)`). Order is significant — callers
 * pass leaves in the order they mean to anchor.
 *
 * An empty list throws, exactly as the ledger does ("an empty hour is never anchored"): there
 * is no root of nothing to publish. A non-array or a non-string leaf throws `TypeError`; more
 * than {@link CAPSULE_LEAVES_MAX} leaves throws `RangeError`.
 */
export function capsuleHourRoot(leaves: readonly string[]): string {
	if (!Array.isArray(leaves)) throw new TypeError("capsuleHourRoot: leaves must be an array of strings");
	if (leaves.length > CAPSULE_LEAVES_MAX) throw new RangeError(`capsuleHourRoot: at most ${CAPSULE_LEAVES_MAX} leaves per hour`);
	const hashes = leaves.map((leaf) => {
		if (typeof leaf !== "string") throw new TypeError("capsuleHourRoot: every leaf must be a string");
		return createHash("sha256").update(leaf, "utf8").digest("hex");
	});
	return merkleRootHex(hashes);
}

/** One capsule bucketed for anchoring: its UTC hour, its leaf, and the digest/bytes the leaf names. */
export interface CapsuleAnchorRecord {
	/** `YYYY-MM-DDTHH:00:00.000Z` of the hour containing the capsule's instant. */
	hour: string;
	leaf: string;
	/** The capsule digest, lowercased exactly as the leaf carries it. */
	digestHex: string;
	bytes: number;
}

/**
 * Bucket one capsule into its anchor record: `hour` is the UTC hour containing `atMs`
 * (the ledger's `hourIso(hourStart(atMs))`; an instant exactly on the hour belongs to that
 * hour). Argument validation is {@link capsuleLeaf}'s; a non-finite `atMs` also throws
 * `TypeError`, since it names no hour.
 */
export function capsuleAnchorRecord(space: string, digestHex: string, bytes: number, atMs: number): CapsuleAnchorRecord {
	if (typeof atMs !== "number" || !Number.isFinite(atMs)) throw new TypeError("capsuleAnchorRecord: atMs must be a finite number");
	const leaf = capsuleLeaf(space, digestHex, bytes);
	return { hour: hourIso(hourStart(atMs)), leaf, digestHex: digestHex.toLowerCase(), bytes };
}

// ---------------------------------------------------------------------------
// F11: skill candidates
// ---------------------------------------------------------------------------

/** One procedure's observed track record, as a settlement report's caller tallied it. */
export interface SkillProcedureRecord {
	name: string;
	successes: number;
	failures: number;
}

/**
 * One procedure worth trialling as a skill. `status` is always the literal `"unproven"`: usage
 * statistics nominate, only the independent trial pipeline promotes.
 */
export interface SkillCandidate {
	name: string;
	status: "unproven";
	successes: number;
	failures: number;
	/** `successes / (successes + failures)`, or 0 when nothing was ever observed. */
	score: number;
}

/**
 * Rank procedures into at most {@link SKILL_CANDIDATES_MAX} skill candidates: keep only
 * procedures with at least {@link SKILL_MIN_SUCCESSES} successes, score each by
 * `successes / (successes + failures)` (0 when the denominator is 0), sort by score descending
 * then name ascending. Repeated names are one procedure reported more than once — their counts
 * are summed before scoring.
 *
 * A non-object input or a non-array `procedures` yields `[]`; rows past
 * {@link PROCEDURES_MAX} are ignored; a row is skipped unless `name` is a non-empty string
 * (names are trimmed) and both counts are non-negative integers. Never throws.
 */
export function skillCandidates(input: { procedures: readonly SkillProcedureRecord[] }): SkillCandidate[] {
	if (input === null || typeof input !== "object" || !Array.isArray(input.procedures)) return [];
	const totals = new Map<string, { successes: number; failures: number }>();
	for (const row of input.procedures.slice(0, PROCEDURES_MAX)) {
		if (row === null || typeof row !== "object") continue;
		if (typeof row.name !== "string" || row.name.trim() === "") continue;
		if (!Number.isInteger(row.successes) || row.successes < 0) continue;
		if (!Number.isInteger(row.failures) || row.failures < 0) continue;
		const name = row.name.trim();
		const tally = totals.get(name) ?? { successes: 0, failures: 0 };
		tally.successes += row.successes;
		tally.failures += row.failures;
		totals.set(name, tally);
	}

	const candidates: SkillCandidate[] = [];
	for (const [name, tally] of totals) {
		if (tally.successes < SKILL_MIN_SUCCESSES) continue;
		const total = tally.successes + tally.failures;
		candidates.push({
			name,
			status: "unproven",
			successes: tally.successes,
			failures: tally.failures,
			score: total === 0 ? 0 : tally.successes / total,
		});
	}
	candidates.sort((a, b) => b.score - a.score || byIdAsc(a.name, b.name));
	return candidates.slice(0, SKILL_CANDIDATES_MAX);
}

// ---------------------------------------------------------------------------
// F12: teachables and commitments
// ---------------------------------------------------------------------------

/** One teachable lesson to form into memory, owned by `surface`. */
export interface TeachableLesson {
	id: string;
	title: string;
	text: string;
	surface: string;
}

/**
 * The observation forming one teachable lesson into its surface's space: one line,
 * `insight <title>: <text>`, capped at {@link TEXT_MAX_CHARS} with the lesson text truncated
 * to fit, acting as the surface and replaying under `teachable:<id>`.
 *
 * `null` when there is nothing honest to form: the lesson is not an object, `id` is empty,
 * `title` is not a string, `text` is empty once trimmed, or `surface` names no space
 * ({@link spaceForSurface} is null — never a fallback space).
 */
export function teachableObserveInput(lesson: TeachableLesson): ObserveInput | null {
	if (lesson === null || typeof lesson !== "object") return null;
	if (typeof lesson.id !== "string" || lesson.id.trim() === "") return null;
	if (typeof lesson.title !== "string") return null;
	if (typeof lesson.text !== "string" || lesson.text.trim() === "") return null;
	if (typeof lesson.surface !== "string") return null;
	const space = spaceForSurface(lesson.surface);
	if (space === null) return null;
	return {
		space,
		text: fitText(`insight ${singleLine(lesson.title)}: `, singleLine(lesson.text), TEXT_MAX_CHARS),
		actor: lesson.surface,
		idempotencyKey: `teachable:${lesson.id}`,
	};
}

/** One commitment to form into memory, owned by `ownerSurface`; `dueAtIso` is null when it has no due time. */
export interface CommitmentRecord {
	id: string;
	text: string;
	ownerSurface: string;
	dueAtIso: string | null;
}

/**
 * The observation forming one commitment into its owner's space: one line,
 * `commitment: <text>` with ` (due <dueAtIso>)` appended when the commitment has a due time,
 * capped at {@link TEXT_MAX_CHARS}, acting as the owner surface and replaying under
 * `commitment:<id>`.
 *
 * `null` under the same rules as {@link teachableObserveInput}, and also when `dueAtIso` is
 * neither null nor a parseable date string — a bogus due time is never observed as fact.
 */
export function commitmentObserveInput(commitment: CommitmentRecord): ObserveInput | null {
	if (commitment === null || typeof commitment !== "object") return null;
	if (typeof commitment.id !== "string" || commitment.id.trim() === "") return null;
	if (typeof commitment.text !== "string" || commitment.text.trim() === "") return null;
	if (typeof commitment.ownerSurface !== "string") return null;
	if (commitment.dueAtIso !== null) {
		if (typeof commitment.dueAtIso !== "string" || !Number.isFinite(Date.parse(commitment.dueAtIso))) return null;
	}
	const space = spaceForSurface(commitment.ownerSurface);
	if (space === null) return null;
	const body = commitment.dueAtIso === null ? commitment.text : `${commitment.text} (due ${commitment.dueAtIso})`;
	return {
		space,
		text: fitText("commitment: ", singleLine(body), TEXT_MAX_CHARS),
		actor: commitment.ownerSurface,
		idempotencyKey: `commitment:${commitment.id}`,
	};
}
