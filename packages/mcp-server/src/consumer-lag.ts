/**
 * Consumer lag as telemetry (Substrate "Guaranteeing the telling" G17): a consumer falling behind announces itself in numbers before its silence becomes a mystery.
 *
 * Each registered consumer's lag is read from its recorded position (G7): how many events lie after its checkpoint (of the kinds it registered for, when it named any) and how long
 * the oldest of them has been waiting. A consumer that has never checkpointed is `no-position`, called out rather than counted as caught up. The worst lag across consumers is written
 * to the metric history in GreptimeDB (`consumer.lag_events`, `consumer.lag_seconds`) and the summary rides on `fabric_status`.
 *
 * Pure: the state rule and the summary test without a service.
 */
export const LAG_BEHIND_S = 60;
export const LAG_STALLED_S = 3600;

export type LagState = "caught-up" | "behind" | "stalled" | "no-position" | "retired";

export interface ConsumerLag {
	surface: string;
	name: string;
	programme: string;
	state: LagState;
	/** Events after the consumer's position; null while it has none. */
	lag_events: number | null;
	/** Seconds the oldest of them has waited; 0 when caught up, null while the consumer has no position. */
	lag_seconds: number | null;
}

export function lagState(position: { cursor: string | null }, retired: boolean, lagEvents: number, oldestWaitS: number): LagState {
	if (retired) return "retired";
	if (position.cursor === null) return "no-position";
	if (lagEvents === 0) return "caught-up";
	return oldestWaitS > LAG_STALLED_S ? "stalled" : oldestWaitS > LAG_BEHIND_S ? "behind" : "caught-up";
}

export interface LagSummary {
	consumers: number;
	caught_up: number;
	behind: number;
	stalled: number;
	no_position: number;
	max_lag_events: number;
	max_lag_seconds: number;
	/** The consumers not caught up, worst first, capped at 10. */
	worst: Array<{ surface: string; name: string; state: LagState; lag_events: number | null; lag_seconds: number | null }>;
}

const SEVERITY: Readonly<Record<LagState, number>> = { stalled: 4, behind: 3, "no-position": 2, "caught-up": 1, retired: 0 };

export function summarizeLags(lags: readonly ConsumerLag[]): LagSummary {
	const live = lags.filter((lag) => lag.state !== "retired");
	const summary: LagSummary = { consumers: live.length, caught_up: 0, behind: 0, stalled: 0, no_position: 0, max_lag_events: 0, max_lag_seconds: 0, worst: [] };
	for (const lag of live) {
		if (lag.state === "caught-up") summary.caught_up += 1;
		else if (lag.state === "behind") summary.behind += 1;
		else if (lag.state === "stalled") summary.stalled += 1;
		else summary.no_position += 1;
		summary.max_lag_events = Math.max(summary.max_lag_events, lag.lag_events ?? 0);
		summary.max_lag_seconds = Math.max(summary.max_lag_seconds, lag.lag_seconds ?? 0);
	}
	summary.worst = live
		.filter((lag) => lag.state !== "caught-up")
		.sort((a, b) => SEVERITY[b.state] - SEVERITY[a.state] || (b.lag_seconds ?? 0) - (a.lag_seconds ?? 0))
		.slice(0, 10)
		.map(({ surface, name, state, lag_events, lag_seconds }) => ({ surface, name, state, lag_events, lag_seconds }));
	return summary;
}
