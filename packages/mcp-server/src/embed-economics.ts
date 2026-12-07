/**
 * Embedding economics (SB-9, SPE-45284): the D6 budget surface
 * (`bridge-budget.ts`) generalised to the two embedding planes.
 *
 * Pure and injected, like D6: every function reads the router's
 * plane snapshots and returns rows; the module holds no truth of
 * its own. What it declares is the COST MODEL — what serving from
 * each plane actually spends — because the planes' prices are not
 * both money:
 *
 *   - local: the VPS TEI container, already running for LightRAG
 *     extraction and ingest. Its marginal cost per call is ~0; the
 *     real cost is CONTENTION — bulk batches occupy a shared plane
 *     (~0.71 s per 32 texts at the SB-9 window's p50) that
 *     interactive recall also needs.
 *   - tailnet: the operator's Mac mini. Its cost is electricity
 *     plus contention with the operator's own desktop use — a
 *     borrowed, personal machine. It is marked `scarce`: spent
 *     deliberately (fall-over, or the router's contention-gated
 *     spillover), never as a silent default.
 *
 * The panel renderer follows D6's rule: states never fabricate
 * numbers. A plane that is not configured renders as not
 * configured; a plane with no serves yet renders its share as an
 * em dash, not a zero it has not earned.
 */
import type { EmbedPlaneSnapshot } from "./embed-router.ts";
import type { TeiPlane } from "./planes/tei.ts";

/** What serving from a plane spends, stated in the open. */
export interface PlaneCost {
	/** The cost basis, in operator language. */
	basis: string;
	/** True when the plane is a borrowed resource to spend deliberately. */
	scarce: boolean;
}

/** The declared cost model for the two planes. Closed over {@link TeiPlane}. */
export const PLANE_COSTS: Record<TeiPlane, PlaneCost> = {
	local: {
		basis: "shared VPS TEI container, already running for LightRAG + ingest; marginal cost ~0 — the real cost is contention on a shared plane",
		scarce: false,
	},
	tailnet: {
		basis: "the operator's Mac mini: electricity + contention with the operator's own desktop use — a borrowed machine, spent deliberately",
		scarce: true,
	},
};

/** One plane's economics row: its share of the serving, its failures, and what its serving costs. */
export interface PlaneEconomicsRow {
	plane: TeiPlane;
	configured: boolean;
	state: EmbedPlaneSnapshot["state"];
	/** This plane's share of all served embed calls, 0..1; null when nothing has been served yet. */
	servedShare: number | null;
	served: number;
	attempts: number;
	failures: number;
	latencyP95Ms: number | null;
	costBasis: string;
	scarce: boolean;
}

/** Rows for every plane the router reports, in the router's preference order. */
export function planeEconomicsRows(snapshots: readonly EmbedPlaneSnapshot[]): PlaneEconomicsRow[] {
	const totalServed = snapshots.reduce((sum, snapshot) => sum + snapshot.stats.served, 0);
	return snapshots.map((snapshot) => {
		const cost = PLANE_COSTS[snapshot.plane];
		return {
			plane: snapshot.plane,
			configured: snapshot.configured,
			state: snapshot.state,
			servedShare: totalServed > 0 ? snapshot.stats.served / totalServed : null,
			served: snapshot.stats.served,
			attempts: snapshot.stats.attempts,
			failures: snapshot.stats.failures,
			latencyP95Ms: snapshot.stats.latencyP95Ms,
			costBasis: cost.basis,
			scarce: cost.scarce,
		};
	});
}

function shareText(share: number | null): string {
	return share === null ? "—" : `${Math.round(share * 100)}%`;
}

function latencyText(ms: number | null): string {
	return ms === null ? "—" : `${Math.round(ms)} ms`;
}

/**
 * The economics panel, D6-style: one header line and one line per
 * plane. Numbers come only from the rows; a plane that is not
 * configured says so and shows no numbers it does not have.
 */
export function renderPlaneEconomicsPanel(rows: readonly PlaneEconomicsRow[]): string[] {
	const lines = ["embedding planes — utilisation, latency, failures, cost (per-process, since boot)"];
	for (const row of rows) {
		if (!row.configured) {
			lines.push(`${row.plane}: not configured — no numbers, no cost incurred. cost if enrolled: ${row.costBasis}`);
			continue;
		}
		lines.push(
			`${row.plane}: state ${row.state}, served ${row.served} (${shareText(row.servedShare)} of served), attempts ${row.attempts}, failures ${row.failures}, p95 ${latencyText(row.latencyP95Ms)}. cost: ${row.costBasis}`,
		);
	}
	return lines;
}
