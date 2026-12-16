/**
 * Self-learning loop closure (v1.17 phase 117, MF30, `SUBSTRATE_LESSONS`).
 *
 * A session outcome (a swarm lane's settled work, F19) is distilled into a lesson: one `fact` written through the governed
 * gate (`governMemoryWrite`) and nowhere else. Each write is decided in this order:
 *
 *   1. Provenance. A lesson names the session outcomes it came from. One with no source id is refused before any port is called.
 *   2. Admission (MF24). The lesson is scored by `judgeWrite`. Enforce refuses a reject; shadow only records the decision.
 *   3. Contradiction (MF11). A standing lesson on the same subject with a different claim is superseded, never duplicated: the
 *      write runs under the gate's `lww` plan, which retires the standing row in the same insert. The same claim writes nothing.
 *
 * The idempotency key is derived from the lane, outcome, claim and source ids, so a re-run of the same lesson replays and writes nothing.
 *
 * The lessons bank is the subject namespace `lessons:<lane>:<outcome>` at the lane's own `agent:` scope. The gate has no bank
 * field; a writer's Hindsight bank is wired in service.ts, so the bank is named here. Provenance is stored in the text
 * (`[sources: …]`) and in `source_event` (the first source id). A lesson's text starts `experience:`: a memory entry has no tag field.
 *
 * `off` reads and writes nothing. `shadow` reads and decides, and writes nothing. `enforce` writes. Every port call has a
 * deadline. A port failure or a missed deadline is a typed refusal, never a throw.
 */
import { judgeWrite, type AdmissionPorts, type AdmissionRecord } from "./anda/write-admission.ts";
import { canonicalJson, normalizeIdentifier, sha256Hex } from "./event.ts";
import { detectContradictions } from "./memory-contradiction.ts";
import { conflictKey, parseScope } from "./memory-policy.ts";
import { governMemoryWrite, type GovernanceDeps } from "./memory-write.ts";
import { redact } from "./redact.ts";
import type { MemoryWriteRequest } from "./types.ts";

export type LessonsMode = "off" | "shadow" | "enforce";

/** Anything other than `shadow` or `enforce`, unset included, is off. */
export function parseLessonsMode(raw: string | undefined): LessonsMode {
	const mode = raw?.trim().toLowerCase() ?? "";
	return mode === "shadow" || mode === "enforce" ? mode : "off";
}

/** The subject namespace of the lessons bank. A lesson's conflict identity is `<scope>|fact|lessons:<lane>:<outcome>`. */
export const LESSON_SUBJECT_PREFIX = "lessons:";
/** Marks a lesson's text. There is no tag field on a memory entry, so the text carries the marker. */
const LESSON_TEXT_PREFIX = "experience: ";
const SOURCES_MARK = " [sources: ";

/** Deadline for one port read (existence, standing entry, admission score), in ms. */
export const LESSON_READ_DEADLINE_MS = 1_000;
/** Deadline for the governed write, in ms. A write that misses it may still land; the same sources re-run replays it. */
export const LESSON_WRITE_DEADLINE_MS = 2_000;

/** One settled session outcome, as the outcome rows carry it. */
export interface SessionOutcomeRow {
	lane: string;
	outcome: string;
	summary: string;
	source_ids: readonly string[];
}

/** The playbook tally (F19): settled outcome counts per lane. Not read live yet, so the caller supplies it or passes null. */
export interface PlaybookTally {
	ref: string;
	counts: Readonly<Record<string, Readonly<Record<string, number>>>>;
}

/** A lesson before it is written. `text` is the claim alone; the provenance travels beside it. */
export interface LessonCandidate {
	lane: string;
	outcome: string;
	text: string;
	provenance: { source_ids: string[]; tally_ref?: string };
}

export type DistillRefusal = "provenance-missing" | "input-missing";

export interface DistillResult {
	candidates: LessonCandidate[];
	refused: Array<{ lane: string; reason: DistillRefusal }>;
}

/** The unique, sorted, non-empty source ids of one outcome. Empty when none survive. */
function provenanceOf(ids: readonly string[]): string[] {
	const clean = new Set<string>();
	for (const id of ids) {
		const normalized = normalizeIdentifier(id.trim());
		if (normalized !== null) clean.add(normalized);
	}
	return [...clean].sort();
}

/**
 * Distill lesson candidates from settled session outcomes. Pure: it reads no port. A row with no source id is refused as
 * `provenance-missing`; a row with an empty lane, outcome or summary is `input-missing`.
 */
export function distillLessons(rows: readonly SessionOutcomeRow[], playbook: PlaybookTally | null): DistillResult {
	const candidates: LessonCandidate[] = [];
	const refused: DistillResult["refused"] = [];
	for (const row of rows) {
		const lane = row.lane.trim().toLowerCase();
		const outcome = row.outcome.trim().toLowerCase();
		const summary = row.summary.trim();
		if (!lane || !outcome || !summary) {
			refused.push({ lane: row.lane, reason: "input-missing" });
			continue;
		}
		const sources = provenanceOf(row.source_ids);
		if (sources.length === 0) {
			refused.push({ lane, reason: "provenance-missing" });
			continue;
		}
		const tallyRef = playbook !== null && playbook.counts[lane] !== undefined ? playbook.ref : undefined;
		candidates.push({
			lane,
			outcome,
			text: summary,
			provenance: { source_ids: sources, ...(tallyRef !== undefined ? { tally_ref: tallyRef } : {}) },
		});
	}
	return { candidates, refused };
}

export type LessonRefusal =
	| "provenance-missing"
	| "input-missing"
	| "admission-rejected"
	| "port-unavailable"
	| "unverified"
	| "conflict"
	| "governance";

/** What one lesson write decided. Every variant except `off` carries the MF24 record, once it was scored. */
export type LessonResult =
	| { outcome: "off" }
	| { outcome: "refused"; reason: LessonRefusal; detail: string | null }
	| { outcome: "already-recorded"; entry_id: string }
	| { outcome: "already-held"; entry_id: string }
	| { outcome: "shadow"; would_write: { subject: string; text: string; supersedes: string | null }; admission: AdmissionRecord }
	| { outcome: "written"; entry_id: string; supersedes: string | null; admission: AdmissionRecord };

export interface LessonDeps {
	/** `SUBSTRATE_LESSONS`, already parsed. */
	mode: LessonsMode;
	/**
	 * The governed write path's deps: store, review check and clock. Its own admission wiring is not used, because lessons run
	 * MF24 themselves through `admission`.
	 */
	governance: GovernanceDeps;
	/** The MF24 ports: the index's candidate search and the TEI door. */
	admission: AdmissionPorts;
	/** Deadline for each port read, in ms. Defaults to {@link LESSON_READ_DEADLINE_MS}. */
	deadlineMs?: number;
}

type Bounded<T> = { ok: true; value: T } | { ok: false; reason: "deadline" | "port-failed" };

/** `work` settled within `ms`. A throw, a rejection or a missed deadline is `ok: false`; a late settle is not cancelled. */
async function bounded<T>(ms: number, work: () => Promise<T>): Promise<Bounded<T>> {
	const { promise: late, resolve: expire } = Promise.withResolvers<Bounded<T>>();
	const timer = setTimeout(() => expire({ ok: false, reason: "deadline" }), ms);
	const settled = Promise.resolve()
		.then(work)
		.then(
			(value): Bounded<T> => ({ ok: true, value }),
			(): Bounded<T> => ({ ok: false, reason: "port-failed" }),
		);
	try {
		return await Promise.race([settled, late]);
	} finally {
		clearTimeout(timer);
	}
}

/** The claim of a stored lesson: its text before the provenance marker. */
function claimOf(text: string): string {
	const at = text.lastIndexOf(SOURCES_MARK);
	return at === -1 ? text : text.slice(0, at);
}

function refused(reason: LessonRefusal, detail: string | null = null): LessonResult {
	return { outcome: "refused", reason, detail };
}

/**
 * Write one distilled lesson through the governed gate, or say why it was not written. Never throws.
 *
 * The gate is told the lessons namespace supersedes: a fact under `lessons:` plans `lww`, so a new claim retires the standing one.
 * Callers that do not pass that hint get the gate exactly as it was before this module existed.
 */
export async function writeLesson(candidate: LessonCandidate, deps: LessonDeps): Promise<LessonResult> {
	const sources = provenanceOf(candidate.provenance.source_ids);
	if (sources.length === 0) return refused("provenance-missing");

	const lane = candidate.lane.trim().toLowerCase();
	const outcome = candidate.outcome.trim().toLowerCase();
	const claim = redact(candidate.text.trim());
	const scope = parseScope(`agent:${lane}`);
	if (!lane || !outcome || !claim || scope === null) return refused("input-missing");
	if (deps.mode === "off") return { outcome: "off" };

	const deadline = deps.deadlineMs ?? LESSON_READ_DEADLINE_MS;
	const { store } = deps.governance;
	const subject = `${LESSON_SUBJECT_PREFIX}${lane}:${outcome}`;
	const identity = conflictKey(scope, "fact", subject);
	if (identity === null) return refused("input-missing");
	const stored = `${LESSON_TEXT_PREFIX}${claim}${SOURCES_MARK}${sources.join(", ")}]`;
	const key = `lesson_${sha256Hex(canonicalJson({ lane, outcome, claim, sources }))}`;

	const findWrite = store.findWrite?.bind(store);
	if (findWrite !== undefined) {
		const recorded = await bounded(deadline, () => findWrite(key));
		if (!recorded.ok) return refused("port-unavailable", recorded.reason);
		if (recorded.value?.outcome === "accepted" && recorded.value.entry_id !== null) {
			return { outcome: "already-recorded", entry_id: recorded.value.entry_id };
		}
	}

	// MF24. Enforce refuses a reject; shadow and enforce both record the decision.
	const admissionMode = deps.mode === "enforce" ? "enforce" : "shadow";
	const scored = await bounded(deadline, () =>
		judgeWrite({ text: stored, kind: "fact", scope: scope.canonical, trust: undefined }, deps.admission, admissionMode),
	);
	if (!scored.ok) return refused("port-unavailable", scored.reason);
	const admission = scored.value;
	if (deps.mode === "enforce" && admission.decision === "reject") return refused("admission-rejected");

	// MF11. A standing lesson under the same identity is the only candidate for a contradiction.
	const standing = await bounded(deadline, () => store.standingEntry(identity));
	if (!standing.ok) return refused("port-unavailable", standing.reason);
	const now = (deps.governance.now ?? (() => new Date()))();
	const formed = standing.value === null ? Number.NaN : Date.parse(standing.value.created);
	let supersedes: string | null = null;
	if (standing.value !== null) {
		const created = new Date(Number.isFinite(formed) ? Math.max(now.getTime(), formed + 1) : now.getTime()).toISOString();
		const pairs = detectContradictions([
			{
				id: standing.value.id,
				scope: scope.canonical,
				kind: "fact",
				subject,
				text: claimOf(standing.value.text),
				created: standing.value.created,
				writer: lane,
			},
			{ id: "candidate", scope: scope.canonical, kind: "fact", subject, text: `${LESSON_TEXT_PREFIX}${claim}`, created, writer: lane },
		]);
		// The same claim already in force: nothing to supersede and nothing to add.
		if (pairs.length === 0) {
			return { outcome: "already-held", entry_id: standing.value.id };
		}
		supersedes = standing.value.id;
	}

	if (deps.mode === "shadow") {
		return { outcome: "shadow", would_write: { subject, text: stored, supersedes }, admission };
	}

	const first = sources[0];
	const request: MemoryWriteRequest = {
		scope: scope.canonical,
		kind: "fact",
		text: stored,
		writer: lane,
		subject,
		idempotency_key: key,
		...(first !== undefined ? { source_event: first } : {}),
	};
	// The gate's own admission is not run for a lesson: MF24 ran above, and a second score would disagree with the first.
	const { admission: _scoredByLessons, ...governance } = deps.governance;
	const governed: GovernanceDeps = { ...governance, supersedingSubjects: [LESSON_SUBJECT_PREFIX] };
	const written = await bounded(LESSON_WRITE_DEADLINE_MS, () => governMemoryWrite(request, governed));
	if (!written.ok) return refused("port-unavailable", `${written.reason}; the write may have landed, re-run with the same sources`);

	const reply = written.value;
	if (reply.outcome === "accepted") {
		if (reply.entry === undefined || !reply.verified_persisted) return refused("unverified", reply.reason);
		if (reply.deduplicated === true) return { outcome: "already-recorded", entry_id: reply.entry.id };
		return { outcome: "written", entry_id: reply.entry.id, supersedes: reply.entry.supersedes ?? null, admission };
	}
	return refused(reply.outcome === "conflict" ? "conflict" : "governance", reply.reason);
}

/** A settled lane as the completion hook has it: the lane, the outcome it settled to, the claim, and the graph and node it ran in. */
export interface LaneSettlementInput {
	lane: string;
	outcome: string;
	summary: string;
	graphId: string;
	nodeId: string;
}

/**
 * MF30 loop closure: one settled lane becomes one lesson, with its graph and node ids as the provenance. A lane with neither id is
 * refused `provenance-missing` before any port is called. Off returns `off` and reads nothing. Every failure is carried by
 * {@link writeLesson}, so this never throws.
 */
export async function writeLaneLesson(input: LaneSettlementInput, deps: LessonDeps): Promise<LessonResult> {
	if (deps.mode === "off") return { outcome: "off" };
	const distilled = distillLessons([{ lane: input.lane, outcome: input.outcome, summary: input.summary, source_ids: [input.graphId, input.nodeId] }], null);
	const candidate = distilled.candidates[0];
	if (candidate === undefined) return refused(distilled.refused[0]?.reason ?? "input-missing");
	return writeLesson(candidate, deps);
}
