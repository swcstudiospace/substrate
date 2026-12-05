/**
 * T8 fabrication DR rehearsal (isolated target only).
 *
 * The backup-restore runbook already proves the index restore path and
 * records drill timings on scratch; the ledger archive is verify-only
 * (no restore path) and Hindsight has no DR story at all. This module
 * turns T8's three rehearsal surfaces into pure, testable predicates:
 *
 *   - index restore: face-value counts of the restored target equal the
 *     manifest counts (same bar the runbook smoke step applies);
 *   - Hindsight rebuild: a known snippet is present in the fixture
 *     retrieval response after re-ingest from corpus mirrors;
 *   - ledger continuity: the canonical checkpoint text hashes to the
 *     committed digest, and replaying the NDJSON archive reproduces the
 *     same canonical text (restore story: re-apply sorted notes).
 *
 * RTO = sum of rehearsal step durations vs a target budget;
 * RPO = distance between the latest backup head and the restored head.
 * Nothing here touches live stores: every input is injected, and the
 * rehearsal runs against scratch fixtures in tests.
 */

import { createHash } from "node:crypto";

/** Step outcome of one rehearsal step: `ms` is its measured duration. */
export interface DrStepSample {
	readonly name: string;
	readonly ms: number;
	readonly ok: boolean;
}

/**
 * One rehearsal step: what to run, what observable proves it, and the
 * per-step RTO budget slice (ms).
 */
export interface DrRehearsalStep {
	readonly name: string;
	readonly run: string;
	readonly verify: string;
	readonly rtoBudgetMs: number;
}

/**
 * The rehearsal plan: steps for index restore, Hindsight rebuild, and
 * ledger continuity, each with its own RTO budget slice. The total
 * RTO target is `rtoTargetMs`; RPO is measured separately against
 * `rpoTarget` (in committed-head units: seq or per-day markers).
 */
export interface DrRehearsalPlan {
	readonly steps: readonly DrRehearsalStep[];
	readonly rtoTargetMs: number;
	readonly rpoTarget: number;
}

export interface DrConfig {
	readonly rtoTargetMs?: number;
	readonly rpoTarget?: number;
}

const DEFAULT_RTO_TARGET_MS = 15 * 60_000;
const DEFAULT_RPO_TARGET = 1;

/**
 * The fixed rehearsal surface: index restore (manifest smoke), Hindsight
 * rebuild (mirror re-ingest + snippet retrieval), ledger continuity
 * (checkpoint canonical-hash + archive replay). Budget slices sum inside
 * `rtoTargetMs` by construction.
 */
export const DR_REHEARSAL_STEPS: readonly DrRehearsalStep[] = [
	{
		name: "index-restore",
		run: "fetch sealed blob, verify sha256, unseal+untar, verify-archive, restore --scratch",
		verify: "every restored table count equals its manifest count; a known row reads back",
		rtoBudgetMs: 5 * 60_000,
	},
	{
		name: "hindsight-rebuild",
		run: "re-ingest corpus from $XDG_STATE_HOME/substrate/corpus-mirrors (standby rebuild, no restore)",
		verify: "a known harness/judged snippet is returned for its fixture query",
		rtoBudgetMs: 5 * 60_000,
	},
	{
		name: "ledger-continuity",
		run: "canonicalize the committed checkpoint; replay the NDJSON archive sorted by seq",
		verify: "replayed canonical text hashes to the committed digest; head equals backup head",
		rtoBudgetMs: 5 * 60_000,
	},
];

/** The rehearsal plan with budgets; rejects impossible RTO targets. */
export function drRehearsalPlan(config: DrConfig = {}): DrRehearsalPlan {
	const rtoTargetMs = config.rtoTargetMs ?? DEFAULT_RTO_TARGET_MS;
	const rpoTarget = config.rpoTarget ?? DEFAULT_RPO_TARGET;
	const sliceTotal = DR_REHEARSAL_STEPS.reduce((sum, step) => sum + step.rtoBudgetMs, 0);
	if (rtoTargetMs < sliceTotal) {
		throw new Error(
			`rtoTargetMs ${rtoTargetMs} is smaller than the rehearsal slices it must cover (${sliceTotal})`,
		);
	}
	if (rpoTarget < 0) {
		throw new Error(`rpoTarget ${rpoTarget} must be a non-negative distance`);
	}
	return { steps: DR_REHEARSAL_STEPS, rtoTargetMs, rpoTarget };
}

/**
 * RTO: how long the rehearsal took, from injected step durations.
 * Fails typed when any step failed or the total exceeds the target —
 * a silent pass on a breach is exactly how a rehearsal lies.
 */
export function computeRto(samples: readonly DrStepSample[], rtoTargetMs: number): number {
	const failed = samples.filter((sample) => !sample.ok);
	if (failed.length > 0) throw new Error(`rto undefined: steps failed: ${failed.map((s) => s.name).join(", ")}`);
	const total = samples.reduce((sum, sample) => sum + sample.ms, 0);
	if (total > rtoTargetMs) {
		throw new Error(`rto ${total}ms exceeds the ${rtoTargetMs}ms target`);
	}
	return total;
}

/**
 * RPO: distance between the latest backup head and the restored head.
 * Fails typed when the distance exceeds the target. A negative distance
 * (restored head ahead of the backup head) is impossible and refused.
 */
export function computeRpo(latestBackupHead: number, restoredHead: number, rpoTarget: number): number {
	const distance = latestBackupHead - restoredHead;
	if (distance < 0) throw new Error(`restored head ${restoredHead} is ahead of the backup head ${latestBackupHead}`);
	if (distance > rpoTarget) {
		throw new Error(`rpo ${distance} exceeds the target ${rpoTarget}`);
	}
	return distance;
}

/**
 * Index restore smoke: every restored table count must equal its manifest
 * count. Returns the mismatches (empty when the restore is faithful).
 */
export function restoreVerify(manifestCounts: Readonly<Record<string, number>>, restoredCounts: Readonly<Record<string, number>>): string[] {
	const mismatches: string[] = [];
	for (const [table, expected] of Object.entries(manifestCounts)) {
		const actual = restoredCounts[table];
		if (actual !== expected) mismatches.push(`${table}: expected ${expected}, restored ${actual ?? "missing"}`);
	}
	for (const table of Object.keys(restoredCounts)) {
		if (!(table in manifestCounts)) mismatches.push(`${table}: restored but not in the manifest`);
	}
	return mismatches;
}

/**
 * A known row reads back from the restored target: its text must match
 * the sealed fact exactly.
 */
export function knownRowVerify(restoredText: string | undefined, expectedText: string): boolean {
	return restoredText === expectedText;
}

/**
 * Hindsight rebuild check: after re-ingest from corpus mirrors, the
 * fixture query's response must contain the known snippet among its hits.
 * Empty or snippet-less responses fail (a rebuild that retrieved nothing
 * proved nothing).
 */
export function hindsightRebuildCheck(snippet: string, hits: readonly string[]): boolean {
	if (snippet.length === 0) return false;
	return hits.some((hit) => hit.includes(snippet));
}

/**
 * Canonical checkpoint form: the notes sorted by seq, one `seq|key|payload`
 * per line. Canonicalization is the single law both sides obey, so a
 * replay and a commit meet on identical bytes.
 */
export function canonicalCheckpointText(notes: readonly { seq: number; key: string; payload: string }[]): string {
	const sorted = [...notes].sort((a, b) => a.seq - b.seq);
	return sorted.map((note) => `${note.seq}|${note.key}|${note.payload}`).join("\n");
}

/** The canonical digest: sha256 hex over the canonical text. */
export function canonicalDigest(canonicalText: string): string {
	return createHash("sha256").update(canonicalText, "utf8").digest("hex");
}

/**
 * Ledger continuity: replaying the NDJSON archive (sorted by seq) must
 * reproduce the committed canonical digest. A digest mismatch means the
 * replay is not the restore story it claims to be.
 */
export function ledgerContinuityVerify(archiveNotes: readonly { seq: number; key: string; payload: string }[], committedDigest: string): boolean {
	return canonicalDigest(canonicalCheckpointText(archiveNotes)) === committedDigest;
}
