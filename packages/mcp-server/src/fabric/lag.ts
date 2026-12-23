/**
 * Per-plane CDC and sync lag rows (v1.19 phase 132, XFD-32): the Databend freshness bound (`SUBSTRATE_DATABEND_FRESHNESS_S`,
 * 86400 s) generalized to every derived plane. Report-only.
 *
 * The one fact each plane answers is `freshAtMs`: the source instant through which the plane is known to hold everything.
 * Lag is now minus that, judged against the plane's budget. A plane that cannot say is `unknown`, never `ok`; a stamp from
 * the future is `degraded-skew` (XFD-37), never a lag of zero.
 *
 * Only a plane that is configured gets a row, so output is unchanged with every plane off.
 */
import type { DatabendClient } from "../planes/databend.ts";
import { assertIdentifier, qualifiedTable } from "../planes/databend-rows.ts";
import { stampState } from "./clock-skew.ts";
import { FABRIC_OUTBOX_MAX_AGE_S, type PlaneResourceName } from "./status.ts";

export const LAG_PLANES = ["databend", "redpanda", "qdrant", "clickhouse"] as const satisfies ReadonlyArray<"databend" | PlaneResourceName>;
export type LagPlane = (typeof LAG_PLANES)[number];

/**
 * Freshness budgets, seconds. Databend's is the operator's `SUBSTRATE_DATABEND_FRESHNESS_S`, carried by the caller. Redpanda is
 * fed by the outbox relay, so it has the outbox row's bound. Qdrant's sync runs every 60 s and ClickHouse's sink every
 * 5 s; fifteen minutes is many missed rounds, not one slow one.
 */
export const LAG_BUDGET_S: Readonly<Record<Exclude<LagPlane, "databend">, number>> = { redpanda: FABRIC_OUTBOX_MAX_AGE_S, qdrant: 900, clickhouse: 900 };

export type LagState = "ok" | "stale" | "degraded-skew" | "unknown";

export interface PlaneLagRow {
	resource: LagPlane;
	state: LagState;
	/** Whole seconds behind the source; null when unknown or skewed. */
	lagS: number | null;
	budgetS: number;
	source: `${LagPlane}.sync`;
	checkedAt: string;
}

/** One plane's lag reader. Resolves `freshAtMs`, or null when the plane has not said (no completed sync since boot). */
export type LagSource = () => Promise<number | null>;
export type LagSources = Partial<Record<LagPlane, LagSource>>;

/** One row. `freshAtMs` null covers a plane that has not synced yet and a read that failed. Pure. */
export function lagRow(resource: LagPlane, freshAtMs: number | null, checkedAt: string, budgetS: number): PlaneLagRow {
	const base = { resource, budgetS, source: `${resource}.sync`, checkedAt } as const;
	const nowMs = Date.parse(checkedAt);
	const clock = stampState(freshAtMs, nowMs);
	if (clock !== "ok" || freshAtMs === null) return { ...base, state: clock === "degraded-skew" ? clock : "unknown", lagS: null };
	const lagS = Math.max(0, Math.floor((nowMs - freshAtMs) / 1000));
	return { ...base, state: lagS > budgetS ? "stale" : "ok", lagS };
}

/**
 * What the outbox backlog says about a plane fed by its relay: caught up when nothing is pending, else complete only up to the
 * oldest unpublished row. An undrained relay has said nothing yet. Pure.
 */
export function outboxFreshAt(reading: { pending: number; oldestCreatedAt: string | null; relayDrained: boolean }, nowMs: number): number | null {
	if (!reading.relayDrained) return null;
	if (reading.pending === 0) return nowMs;
	const oldest = reading.oldestCreatedAt === null ? Number.NaN : Date.parse(reading.oldestCreatedAt);
	return Number.isFinite(oldest) ? oldest : null;
}

/**
 * The source instant the warehouse is known to hold: the START of its last full sync with no source failed, because a change made
 * while that sync ran may have been read past. `to_int64` answers microseconds since the epoch, so the
 * reading does not depend on a session time zone. Throws when the warehouse does not answer; null when it never synced.
 */
export async function warehouseFreshAt(databend: Pick<DatabendClient, "query" | "snapshot">): Promise<number | null> {
	const { database } = databend.snapshot();
	assertIdentifier(database, "database");
	const answer = await databend.query(`SELECT to_int64(max(started_at)) AS fresh_us FROM ${qualifiedTable(`${database}.wh_sync_runs`)} WHERE source = 'all' AND status = 'succeeded'`);
	if (!answer.ok) throw new Error(`databend ${answer.reason}`);
	const cell = answer.rows[0]?.fresh_us;
	const micros = cell === null || cell === undefined || cell === "" ? Number.NaN : Number(cell);
	return Number.isFinite(micros) ? Math.floor(micros / 1000) : null;
}
