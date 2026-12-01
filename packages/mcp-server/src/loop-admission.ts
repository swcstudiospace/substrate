/**
 * GSPL loop admission under host pressure (Phase 7, unit U1): pure policy for
 * the loop write paths.
 *
 * Existing admission (`admission.ts`, read-only reference) meters requests per
 * surface with tokens and a breaker. This module is a different concern: when
 * the host is under pressure (near-full disk or saturated load), the loop
 * degrades record-only instead of halting. Transitions keep being recorded;
 * recall and anchor work are paused, never corrupted and never halted.
 *
 * `AdmissionMode` is imported as a type from `admission.ts` so the loop
 * honours the same `off`/`shadow`/`enforce` modes: `off` allows everything,
 * `shadow` allows everything but marks the verdict `shadow: true`, `enforce`
 * applies the record-only policy.
 *
 * Pressure detection (`hostPressure`) uses stack-known thresholds: free disk
 * below 10% or 1-minute load average above 8 means high pressure.
 */
import type { AdmissionMode } from "./admission.ts";

/** Host pressure level driving the record-only degradation. */
export type HostPressure = "normal" | "high";

/** The loop write-path operations admitted by this policy. */
export type LoopOperation = "record" | "recall" | "anchor";

/** What the loop may do for one operation under the given pressure. */
export type LoopAdmissionDecision = "allow" | "record-only" | "deny";

/** Free disk percent below which the host is under high pressure. */
export const HOST_PRESSURE_DISK_FREE_PCT_THRESHOLD = 10;

/** Load average above which the host is under high pressure. */
export const HOST_PRESSURE_LOAD_AVG_THRESHOLD = 8;

/** Steady-state host signals the pressure detector reads. */
export interface HostPressureInput {
	diskFreePct: number;
	loadAvg: number;
}

/** One request to the loop admission policy. */
export interface LoopAdmissionInput {
	pressure: HostPressure;
	operation: LoopOperation;
	mode: AdmissionMode;
}

/** The loop admission verdict: the decision plus which activities pause. */
export interface LoopAdmissionResult {
	decision: LoopAdmissionDecision;
	pauseRecall: boolean;
	pauseAnchor: boolean;
	/** Present and `true` only in `shadow` mode: allowed, but would degrade. */
	shadow?: boolean;
}

/**
 * Detect host pressure from steady-state signals. High pressure when free disk
 * is below 10% or load average is above 8 (both stack-known thresholds);
 * boundary values (exactly 10% / exactly 8) are still normal.
 */
export function hostPressure(input: HostPressureInput): HostPressure {
	return input.diskFreePct < HOST_PRESSURE_DISK_FREE_PCT_THRESHOLD ||
		input.loadAvg > HOST_PRESSURE_LOAD_AVG_THRESHOLD
		? "high"
		: "normal";
}

/**
 * Admit one loop operation under host pressure.
 *
 * - `off`: allow everything; nothing pauses.
 * - `shadow`: allow everything, mark `shadow: true`; the pause flags carry the
 *   enforce-equivalent values so the would-be degradation stays observable.
 * - `enforce`: normal pressure allows everything; high pressure pauses recall
 *   and anchor. Under high pressure `record` still allows (transitions are
 *   recorded) while `recall`/`anchor` are `record-only`: paused, never
 *   corrupted and never halted.
 */
export function loopAdmission(input: LoopAdmissionInput): LoopAdmissionResult {
	const { pressure, operation, mode } = input;

	if (mode === "off") {
		return { decision: "allow", pauseRecall: false, pauseAnchor: false };
	}

	const paused = pressure === "high";
	const recordOnly = pressure === "high" && operation !== "record";

	if (mode === "shadow") {
		return { decision: "allow", pauseRecall: paused, pauseAnchor: paused, shadow: true };
	}

	return {
		decision: recordOnly ? "record-only" : "allow",
		pauseRecall: paused,
		pauseAnchor: paused,
	};
}

/** Why the record-only policy applies (or does not) for one operation. */
export function recordOnlyReason(pressure: HostPressure, operation: LoopOperation): string {
	if (pressure !== "high") {
		return "normal host pressure: no record-only degradation";
	}
	if (operation === "record") {
		return "high host pressure: record continues; transitions are still recorded";
	}
	return `high host pressure: ${operation} is paused (record-only); transitions are still recorded`;
}
