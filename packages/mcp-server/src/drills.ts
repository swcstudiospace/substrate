/**
 * Scheduled reconciliation drills (Substrate "Guaranteeing the telling" G19): a drill diffs derived state against the ledger it is derived from, and wakes the watchmen when they diverge.
 *
 * Each drill is a named, bounded check that returns what it checked and every divergence it found. Four are built from the substrate's own derived state: the event outbox against the
 * ledger (G1/G2), loop phase snapshots against a full fold of their graph (F21), consumer positions against the ledger they read (G7), and the per-session sequence numbers against the
 * hash chain (G5). A consumer's own derived state lives outside the substrate; a drill for it is the same shape, and is added by registering one more check.
 *
 * Divergence is reported once per signature per hour, as a warning note: a drill that runs every fifteen minutes must not write the same finding four times an hour.
 *
 * Pure: the settings, the comparison rules and the throttle test without a service.
 */
import { envFlag } from "./env-flag.ts";
import { seqReport } from "./event-seq.ts";

export const DRILL_NAMES = ["event-outbox", "loop-snapshot", "consumer-positions", "seq-continuity"] as const;
export type DrillName = (typeof DRILL_NAMES)[number];
export const DRILL_DIVERGENCE_ACTION = "drill.divergence";
export const DRILL_INTERVAL_DEFAULT_S = 900;
export const DRILL_REPORT_THROTTLE_MS = 3_600_000;
export const DRILL_MAX_DIVERGENCES = 10;

export interface DrillSettings {
	enabled: boolean;
	intervalS: number;
}

export function drillsFromEnv(env: Record<string, string | undefined> = process.env): DrillSettings {
	const raw = Number(env.SUBSTRATE_DRILLS_INTERVAL_S?.trim());
	const intervalS = Number.isFinite(raw) && raw > 0 ? Math.min(86_400, Math.max(60, Math.floor(raw))) : DRILL_INTERVAL_DEFAULT_S;
	return { enabled: envFlag(env.SUBSTRATE_DRILLS), intervalS };
}

export interface Divergence {
	ref: string;
	detail: string;
}

export interface DrillResult {
	drill: DrillName;
	/** False when the drill found a divergence or could not run. */
	ok: boolean;
	/** False when the drill is not applicable here (its subject is off); it is then neither ok nor failed. */
	applicable: boolean;
	checked: number;
	divergences: Divergence[];
	error?: string;
	at: string;
}

export function notApplicable(drill: DrillName, at: string, why: string): DrillResult {
	return { drill, ok: true, applicable: false, checked: 0, divergences: [], error: why, at };
}

/** Node states that differ between two views of one loop graph (`node=state` maps), in node order. */
export function diffNodeStates(snapshot: ReadonlyMap<string, string | null>, folded: ReadonlyMap<string, string | null>): Divergence[] {
	const out: Divergence[] = [];
	for (const node of [...new Set([...snapshot.keys(), ...folded.keys()])].sort()) {
		const a = snapshot.has(node) ? snapshot.get(node) : undefined;
		const b = folded.has(node) ? folded.get(node) : undefined;
		if (a !== b) out.push({ ref: node, detail: `snapshot says ${a === undefined ? "absent" : String(a)}, a full fold says ${b === undefined ? "absent" : String(b)}` });
	}
	return out;
}

/** Consumer positions that cannot be right: a cursor whose time is further ahead of the ledger's newest event than `skewMs`, or whose event no longer exists. */
export function auditPosition(consumer: string, cursorTs: number, newestTs: number | null, cursorEventExists: boolean | null, skewMs = 3_600_000): Divergence[] {
	const out: Divergence[] = [];
	if (newestTs !== null && cursorTs > newestTs + skewMs) out.push({ ref: consumer, detail: "its checkpoint is later than the newest event in the ledger" });
	if (cursorEventExists === false) out.push({ ref: consumer, detail: "the event its checkpoint names is not in the ledger" });
	return out;
}

/** Sequence gaps inside a window of one session's events (in chain order). The first event of a window is never a gap: the window may have cut the chain there. */
export function windowSeqGaps(sessionId: string, events: ReadonlyArray<{ id: string; payload: unknown }>): Divergence[] {
	const gaps = seqReport(events).gaps.filter((gap) => gap.event_id !== events[0]?.id);
	return gaps.map((gap) => ({ ref: sessionId, detail: `expected ${gap.expected}, got ${gap.got} at ${gap.event_id}` }));
}

/** Reports a divergence signature at most once per throttle window. */
export class DivergenceThrottle {
	private readonly seen = new Map<string, number>();

	constructor(private readonly windowMs: number = DRILL_REPORT_THROTTLE_MS) {}

	/** True the first time `signature` is asked about in the window; false for a repeat. */
	shouldReport(signature: string, nowMs: number): boolean {
		for (const [key, at] of this.seen) if (nowMs - at >= this.windowMs) this.seen.delete(key);
		if (this.seen.has(signature)) return false;
		this.seen.set(signature, nowMs);
		return true;
	}
}

export function signatureOf(result: DrillResult): string {
	return `${result.drill}|${result.divergences.map((divergence) => divergence.ref).sort().join(",")}|${result.error ?? ""}`;
}
