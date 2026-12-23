/**
 * Shadow-to-enforce promotion ladder for the NATS plane (v1.19 phase 129, XFD-06).
 *
 * The ladder has four rungs, and the plane only ever climbs on evidence:
 *   off -> shadow (soaking) -> shadow (ready) -> enforce
 * `natsPromotion` judges the rung from what the substrate can see: the plane's snapshot (mode, probe, breaker) and a soak
 * reading that compares, over the same window, how many messages the local path (the outbox) committed against how many
 * the broker accepted. It never flips anything. The flip is the operator's one env change (`SUBSTRATE_NATS=enforce`), and
 * the rollback is the same change back (`SUBSTRATE_NATS=shadow` or `off`); docs/runbooks/nats-promotion.md has both.
 *
 * Verdicts:
 * - `off`: the plane is off; nothing to judge.
 * - `soaking`: shadow, the probe answers and the breaker is closed, but the window is not yet long enough.
 * - `ready`: shadow, probe ok, breaker closed, the soak window complete, and the broker accepted exactly what the local
 *   path committed (with at least `minMessages` in the window). Only then is enforce advised.
 * - `hold`: shadow and a measured miss: counts differ, the probe failed, or the breaker is not closed.
 * - `enforced`: already enforce, and the probe-backed status row is ok.
 * - `enforced-degraded`: enforce with a row that is not ok; the step printed is the rollback.
 * - `unknown`: no probe has answered yet, so nothing is claimed.
 */
import type { NatsSnapshot } from "../planes/nats.ts";
import { natsState } from "./status.ts";

/** The soak window a shadow plane must complete before enforce is advised. A proposal, not a measured SLO. */
export const NATS_SOAK_WINDOW_MS = 7 * 24 * 60 * 60 * 1_000;
/** The fewest messages the window must carry for a match to count as evidence. */
export const NATS_SOAK_MIN_MESSAGES = 1_000;

export type NatsPromotionVerdict = "off" | "unknown" | "soaking" | "ready" | "hold" | "enforced" | "enforced-degraded";

export interface NatsSoakReading {
	/** When the shadow soak started (epoch ms). */
	startedAt: number;
	/** Messages the outbox committed in the window. */
	localCommitted: number;
	/** Messages the broker accepted in the window (the plane's published count over the same window). */
	brokerAccepted: number;
}

export interface NatsPromotion {
	verdict: NatsPromotionVerdict;
	/** The rows' reasons, as enums. */
	reasons: ("probe-failed" | "breaker-not-closed" | "count-mismatch" | "window-short" | "too-few-messages" | "no-probe" | "no-soak")[];
	/** The one step an operator may take now, or null. Env names only. */
	step: string | null;
	rollback: string;
}

const ROLLBACK = "set SUBSTRATE_NATS=shadow (or off) in the substrate-mcp unit env and restart the unit";

export function natsPromotion(
	snapshot: NatsSnapshot,
	soak: NatsSoakReading | null,
	options: { now: number; windowMs?: number; minMessages?: number },
): NatsPromotion {
	const windowMs = options.windowMs ?? NATS_SOAK_WINDOW_MS;
	const minMessages = options.minMessages ?? NATS_SOAK_MIN_MESSAGES;
	if (!Number.isInteger(windowMs) || windowMs < 1) throw new RangeError("soak window must be a positive integer number of milliseconds");
	if (!Number.isInteger(minMessages) || minMessages < 1) throw new RangeError("soak minimum messages must be a positive integer");
	if (snapshot.mode === "off") return { verdict: "off", reasons: [], step: "set SUBSTRATE_NATS=shadow, SUBSTRATE_NATS_URL and SUBSTRATE_FABRIC_OUTBOX=on to start the soak", rollback: ROLLBACK };
	if (snapshot.probe === null) {
		if (snapshot.mode === "enforce") return { verdict: "enforced-degraded", reasons: ["no-probe"], step: ROLLBACK, rollback: ROLLBACK };
		return { verdict: "unknown", reasons: ["no-probe"], step: null, rollback: ROLLBACK };
	}
	const row = natsState(snapshot);
	if (snapshot.mode === "enforce") {
		return row === "ok" ? { verdict: "enforced", reasons: [], step: null, rollback: ROLLBACK } : { verdict: "enforced-degraded", reasons: rowReasons(snapshot), step: ROLLBACK, rollback: ROLLBACK };
	}
	const reasons: NatsPromotion["reasons"] = rowReasons(snapshot);
	if (soak === null) reasons.push("no-soak");
	else {
		if (soak.brokerAccepted !== soak.localCommitted) reasons.push("count-mismatch");
		if (options.now - soak.startedAt < windowMs) reasons.push("window-short");
		if (soak.localCommitted < minMessages) reasons.push("too-few-messages");
	}
	const measuredMiss = reasons.some((reason) => reason === "probe-failed" || reason === "breaker-not-closed" || reason === "count-mismatch");
	if (measuredMiss) return { verdict: "hold", reasons, step: null, rollback: ROLLBACK };
	if (reasons.length > 0) return { verdict: "soaking", reasons, step: null, rollback: ROLLBACK };
	return { verdict: "ready", reasons: [], step: "set SUBSTRATE_NATS=enforce in the substrate-mcp unit env and restart the unit", rollback: ROLLBACK };
}

function rowReasons(snapshot: NatsSnapshot): NatsPromotion["reasons"] {
	const reasons: NatsPromotion["reasons"] = [];
	if (snapshot.probe === "failed" || snapshot.lastCall === "failed") reasons.push("probe-failed");
	if (snapshot.breaker !== "closed") reasons.push("breaker-not-closed");
	return reasons;
}
