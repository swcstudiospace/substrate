/**
 * The per-plane rows of the cross-layer reconcile report (v1.19 phase 132, XFD-34): how much each plane holds, how deep its
 * dead letters are and how old its oldest unsynced change is. Pure over injected readers; the live ones are `consistency-live.ts`.
 *
 * Every plane gets a row on every run. One that is not configured says `off`, one that could not be read says `failed` and is
 * also a `consistency.finding` event: there is no third, silent outcome.
 */
import { type ClockState, stampState } from "./clock-skew.ts";
import { type ConsistencyEvent, consistencyEvent } from "./consistency-events.ts";
import { FABRIC_SOURCE_DEADLINE_MS, within } from "./gather.ts";

export const REPORT_PLANES = ["ledger", "index", "outbox", "databend", "redpanda", "qdrant", "clickhouse"] as const;
export type ReportPlane = (typeof REPORT_PLANES)[number];

export interface PlaneReading {
	/** Rows, entries or points held; null when the plane cannot count them. */
	count: number | null;
	/** Dead letters; null when the plane keeps none. */
	dlqDepth: number | null;
	/** The instant of the oldest change not yet synced, epoch ms; null when nothing is waiting or the plane has no such reading. */
	oldestAtMs: number | null;
}

/** A plane's reader, or null when the plane is not configured. */
export type PlaneReaders = Record<ReportPlane, (() => Promise<PlaneReading>) | null>;

export interface PlaneReportRow {
	plane: ReportPlane;
	state: "read" | "off" | "failed";
	count: number | null;
	dlqDepth: number | null;
	oldestLagS: number | null;
	/** `degraded-skew` when the oldest stamp is ahead of our clock, and then `oldestLagS` is null (XFD-37). */
	clock: ClockState;
	/** `timeout` or `failed`; null otherwise. Never an error text. */
	reason: "timeout" | "failed" | null;
}

export interface PlaneReport {
	rows: PlaneReportRow[];
	/** Dead letters over every plane that was read. */
	dlqDepth: number;
	/** The worst lag over every plane that was read; null when none is waiting. */
	oldestLagS: number | null;
	events: ConsistencyEvent[];
}

/** A plane's count can be a full scan, so its bound is wider than a status read's. */
export const PLANE_REPORT_DEADLINE_MS = FABRIC_SOURCE_DEADLINE_MS * 10;

export async function planeReport(readers: PlaneReaders, nowMs: number, deadlineMs: number = PLANE_REPORT_DEADLINE_MS): Promise<PlaneReport> {
	const rows = await Promise.all(
		REPORT_PLANES.map(async (plane): Promise<PlaneReportRow> => {
			const base = { plane, count: null, dlqDepth: null, oldestLagS: null, clock: "unknown", reason: null } as const;
			const reader = readers[plane];
			if (reader === null) return { ...base, state: "off" };
			const settled = await within(reader, deadlineMs);
			if (!settled.ok) return { ...base, state: "failed", reason: settled.reason };
			const { count, dlqDepth, oldestAtMs } = settled.value;
			const clock = stampState(oldestAtMs, nowMs);
			return { plane, state: "read", count, dlqDepth, oldestLagS: clock === "ok" && oldestAtMs !== null ? Math.max(0, Math.floor((nowMs - oldestAtMs) / 1000)) : null, clock, reason: null };
		}),
	);
	const lags = rows.flatMap((row) => (row.oldestLagS === null ? [] : [row.oldestLagS]));
	return {
		rows,
		dlqDepth: rows.reduce((sum, row) => sum + (row.dlqDepth ?? 0), 0),
		oldestLagS: lags.length === 0 ? null : Math.max(...lags),
		events: rows.flatMap((row) =>
			row.state === "failed" ? [consistencyEvent({ check: "reconcile", plane: row.plane, code: "failed", count: 1 })] : row.clock === "degraded-skew" ? [consistencyEvent({ check: "reconcile", plane: row.plane, code: "skew", count: 1 })] : [],
		),
	};
}

const cell = (value: number | null, unit = ""): string => (value === null ? "n/a" : `${value}${unit}`);

/** The journal's text: one line per plane, then the totals. */
export function renderPlaneReport(report: PlaneReport): string {
	const lines = report.rows.map((row) => `plane ${row.plane}: ${row.state}${row.reason === null ? "" : ` (${row.reason})`}, count=${cell(row.count)} dlq=${cell(row.dlqDepth)} oldest=${cell(row.oldestLagS, "s")}${row.clock === "degraded-skew" ? " clock=degraded-skew" : ""}`);
	return `${[...lines, `planes: dlq=${report.dlqDepth} oldest=${cell(report.oldestLagS, "s")}`].join("\n")}\n`;
}
