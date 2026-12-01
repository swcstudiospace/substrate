/**
 * GSPL stuck-loop detection (Phase 7, unit U2).
 *
 * Pure: `detectStuckLoops` reads only its arguments — no clock, no I/O, no
 * store — and never mutates its input. A node escalates when either signal
 * breaches (strictly over; exactly at a threshold is not stuck):
 *
 *   1. `loopBackCount > thresholds.loopBackMax` (reason `loopback`), or
 *   2. `stateAgeMs > thresholds.sla[severity]` (reason `sla`), the gate-wait
 *      SLA for the node's severity.
 *
 * A node breaching both yields a single escalation with reason `loopback`
 * (checked first). History is never fabricated: the caller attaches it via
 * `historyCount` (one count for the batch) or `historyCounts` (per node id);
 * when neither is supplied the attached count is 0 — i.e. no history was
 * attached, not a claim about the node's past.
 *
 * SLA defaults match the HTIL thresholds in `loop-clock.ts`
 * (`HTIL_THRESHOLDS_MS`: critical 4 h, high 24 h, normal 72 h); they are
 * restated here so this module stays dependency-free.
 */

/** HTIL severities, as in `loop-clock.ts`. */
export type StuckSeverity = "critical" | "high" | "normal";

/** Gate-wait SLA per severity, in milliseconds. */
export interface StuckSla {
	criticalMs: number;
	highMs: number;
	normalMs: number;
}

/** Escalation thresholds: max loop-backs before stuck, plus the per-severity SLA. */
export interface StuckThresholds {
	loopBackMax: number;
	sla: StuckSla;
}

/** Default `loopBackMax`: a node looping back more than 3 times is stuck. */
export const DEFAULT_LOOP_BACK_MAX = 3;

/** Default SLA: critical 4 h, high 24 h, normal 72 h (see `HTIL_THRESHOLDS_MS` in `loop-clock.ts`). */
export const DEFAULT_STUCK_SLA: Readonly<StuckSla> = {
	criticalMs: 14_400_000,
	highMs: 86_400_000,
	normalMs: 259_200_000,
};

/** One node under test. `severity` selects its SLA bucket. */
export interface StuckNodeInput {
	id: string;
	loopBackCount: number;
	stateAgeMs: number;
	severity: StuckSeverity;
}

/** Caller-attached history/timing. A per-node `historyCounts` entry wins over the batch `historyCount`. */
export interface StuckHistoryParams {
	historyCount?: number;
	historyCounts?: Record<string, number>;
}

export interface DetectStuckLoopsInput extends StuckHistoryParams {
	nodes: StuckNodeInput[];
	thresholds?: Partial<Omit<StuckThresholds, "sla">> & { sla?: Partial<StuckSla> };
}

/** Why a node escalated. */
export type StuckReason = "loopback" | "sla";

/** The evidence pack on an escalation: the node's own numbers and the SLA applied. */
export interface StuckEvidence {
	loopBackCount: number;
	stateAgeMs: number;
	slaMs: number;
}

/** The HTIL item raised alongside the brief escalation, with caller-attached history and timing. */
export interface StuckHtil {
	nodeId: string;
	reason: StuckReason;
	attached: {
		historyCount: number;
		timing: { loopBacks: number; ageMs: number };
	};
}

/** A stuck node: evidence pack, one-line brief, and the HTIL item to file. */
export interface StuckEscalation {
	nodeId: string;
	reason: StuckReason;
	evidence: StuckEvidence;
	brief: string;
	htil: StuckHtil;
}

const MS_PER_HOUR = 3_600_000;

/** The SLA in force for `severity` under the merged thresholds. */
function slaFor(thresholds: StuckThresholds, severity: StuckSeverity): number {
	switch (severity) {
		case "critical":
			return thresholds.sla.criticalMs;
		case "high":
			return thresholds.sla.highMs;
		case "normal":
			return thresholds.sla.normalMs;
	}
}

/** One-line brief: `STUCK <node> <reason> loops=<n> age=<h>h` (whole hours walked). */
function briefFor(nodeId: string, reason: StuckReason, loopBackCount: number, stateAgeMs: number): string {
	return `STUCK ${nodeId} ${reason} loops=${loopBackCount} age=${Math.floor(stateAgeMs / MS_PER_HOUR)}h`;
}

/**
 * Every node over its loop threshold or its severity SLA, as escalations,
 * in input order. Nodes within both thresholds produce nothing.
 */
export function detectStuckLoops(input: DetectStuckLoopsInput): StuckEscalation[] {
	const thresholds: StuckThresholds = {
		loopBackMax: input.thresholds?.loopBackMax ?? DEFAULT_LOOP_BACK_MAX,
		sla: { ...DEFAULT_STUCK_SLA, ...input.thresholds?.sla },
	};

	const escalations: StuckEscalation[] = [];
	for (const node of input.nodes) {
		const slaMs = slaFor(thresholds, node.severity);
		const overLoop = node.loopBackCount > thresholds.loopBackMax;
		const overSla = node.stateAgeMs > slaMs;
		if (!overLoop && !overSla) continue;

		const reason: StuckReason = overLoop ? "loopback" : "sla";
		const historyCount = input.historyCounts?.[node.id] ?? input.historyCount ?? 0;
		escalations.push({
			nodeId: node.id,
			reason,
			evidence: { loopBackCount: node.loopBackCount, stateAgeMs: node.stateAgeMs, slaMs },
			brief: briefFor(node.id, reason, node.loopBackCount, node.stateAgeMs),
			htil: {
				nodeId: node.id,
				reason,
				attached: {
					historyCount,
					timing: { loopBacks: node.loopBackCount, ageMs: node.stateAgeMs },
				},
			},
		});
	}
	return escalations;
}
