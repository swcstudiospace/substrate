/**
 * MF28: the nightly canary over the standing golden set, across the three recall planes (v1.17 phase 117A,
 * SUBSTRATE_CANARY_GOLDEN, off by default).
 *
 * The F20 golden set, extended to the planes `anda`, `hindsight` and `lightrag`. Each golden row names, per plane, the item ids a
 * healthy plane returns in its top K for that query. A regression is one (row, plane) pair whose expected id is absent from that
 * plane's top K. A plane that fails, returns a malformed answer or runs past its deadline is `unavailable` for the run and raises
 * no regression.
 *
 * A run with at least one regression publishes ONE `fabric.alert.recall` through the MF1 NATS plane, carrying the count. A clean
 * run publishes nothing. Flag off: no plane is called, nothing is published and no timer is armed.
 */
import { withDeadline } from "./docs-freshness.ts";
import { envFlag } from "./env-flag.ts";
import { PARITY_STORES, type ParityStore } from "./anda/reliability.ts";
import type { RecallIntent } from "./brief-recall-intent.ts";
import { type IntentParity, parityByIntent } from "./canary-parity.ts";
import type { NatsPlane, PublishResult } from "./planes/nats.ts";

/** The MF1 subject the recall regression alert is published on. */
export const RECALL_ALERT_SUBJECT = "fabric.alert.recall";
/** The top K a plane is judged on when the caller does not say otherwise. */
export const CANARY_TOP_K = 5;

export type CanaryPlane = ParityStore;

/** One golden row: a query and, per plane, the item ids that must appear in that plane's top K. */
export interface CanaryGoldenRow {
	query: string;
	expected: Partial<Record<CanaryPlane, readonly string[]>>;
	/** The recall intent the row is labelled with (MF8). A labelled row is fed to the source bandit; an unlabelled one is scored and never fed. */
	intent?: RecallIntent | undefined;
}

/** The top ids a plane returns for one query, best first. It may reject; the run treats that as the plane being unavailable. */
export interface CanaryPlanePort {
	topIds(query: string, k: number): Promise<readonly string[]>;
}

/** The alert path: the MF1 NATS plane's publish, which never rejects on broker trouble. */
export type CanaryAlertPort = Pick<NatsPlane, "publish">;

export interface CanaryPorts {
	golden: readonly CanaryGoldenRow[];
	planes: Readonly<Record<CanaryPlane, CanaryPlanePort>>;
	/** `null` when no alert path is wired: regressions are still returned and reported, nothing is published. */
	alerts: CanaryAlertPort | null;
}

export type PlaneAnswer = { state: "ok"; results: readonly { query: string; ids: readonly string[] }[] } | { state: "unavailable" };

export interface CanaryRegression {
	query: string;
	plane: CanaryPlane;
	/** The expected ids that are absent from the plane's top K, in golden order. */
	missing: string[];
}

export type CanaryAlertOutcome = "none" | "published" | "skipped" | "failed" | "unwired";

export type CanaryRunOutcome =
	| { state: "skipped"; reason: "off" }
	| { state: "ran"; regressions: CanaryRegression[]; unavailable: CanaryPlane[]; alert: CanaryAlertOutcome; parity: IntentParity[] };

/** `1`, `true`, `yes` or `on` (case- and space-insensitive) turns the canary on; anything else, blank included, is off. */
export function parseCanaryGoldenFlag(raw: string | undefined): boolean {
	return envFlag(raw);
}

/**
 * Compares each plane's answers with the golden rows. Planes are judged in {@link PARITY_STORES} order and rows in golden order.
 * A plane answer with no row for a golden query counts as an absent top K, so every expected id is missing. An unavailable plane
 * contributes nothing. Only the first `k` ids of an answer count.
 */
export function compareCanary(
	golden: readonly CanaryGoldenRow[],
	answers: Readonly<Record<CanaryPlane, PlaneAnswer>>,
	k: number = CANARY_TOP_K,
): CanaryRegression[] {
	const regressions: CanaryRegression[] = [];
	for (const plane of PARITY_STORES) {
		const answer = answers[plane];
		if (answer.state === "unavailable") continue;
		const topByQuery = new Map<string, readonly string[]>();
		for (const result of answer.results) {
			if (!topByQuery.has(result.query)) topByQuery.set(result.query, result.ids.slice(0, k));
		}
		for (const row of golden) {
			const expected = row.expected[plane];
			if (expected === undefined || expected.length === 0) continue;
			const top = new Set(topByQuery.get(row.query) ?? []);
			const missing = expected.filter((id) => !top.has(id));
			if (missing.length > 0) regressions.push({ query: row.query, plane, missing });
		}
	}
	return regressions;
}

/** The distinct queries a plane must answer: the rows that carry an expectation for it. */
function queriesFor(golden: readonly CanaryGoldenRow[], plane: CanaryPlane): string[] {
	const queries = new Set<string>();
	for (const row of golden) {
		const expected = row.expected[plane];
		if (expected !== undefined && expected.length > 0) queries.add(row.query);
	}
	return [...queries];
}

/**
 * Asks one plane every query under one deadline. Any failure, a malformed id list or an expired deadline makes the plane
 * `unavailable`. After the deadline the sweep stops at its next query, so a hung plane is not called again.
 */
async function sweepPlane(port: CanaryPlanePort, queries: readonly string[], k: number, deadlineMs: number): Promise<PlaneAnswer> {
	let abandoned = false;
	const work = (async (): Promise<PlaneAnswer> => {
		const results: { query: string; ids: readonly string[] }[] = [];
		for (const query of queries) {
			if (abandoned) return { state: "unavailable" };
			const ids: unknown = await port.topIds(query, k);
			if (!Array.isArray(ids) || !ids.every((id) => typeof id === "string")) return { state: "unavailable" };
			results.push({ query, ids });
		}
		return { state: "ok", results };
	})();
	try {
		return await withDeadline(work, deadlineMs);
	} catch {
		abandoned = true;
		return { state: "unavailable" };
	}
}

/**
 * Publishes the single recall regression alert. Never throws: a missing alert path, a skipped publish and a failed publish are
 * reported as outcomes.
 */
async function publishRecallAlert(
	alerts: CanaryAlertPort | null,
	runId: string,
	regressions: readonly CanaryRegression[],
	unavailable: readonly CanaryPlane[],
): Promise<CanaryAlertOutcome> {
	if (alerts === null) return "unwired";
	const byPlane: Record<CanaryPlane, number> = { anda: 0, hindsight: 0, lightrag: 0 };
	for (const regression of regressions) byPlane[regression.plane] += 1;
	try {
		const result: PublishResult = await alerts.publish(
			RECALL_ALERT_SUBJECT,
			{ kind: "canary-golden", run_id: runId, regressions: regressions.length, by_plane: byPlane, unavailable_planes: [...unavailable] },
			{ dedupeKey: `canary-golden:${runId}` },
		);
		if (result.ok) return "published";
		return result.outcome === "skipped" ? "skipped" : "failed";
	} catch {
		return "failed";
	}
}

/**
 * One canary run. Flag off returns `skipped` and calls nothing. Otherwise every plane is swept concurrently under `deadlineMs`,
 * the answers are compared with the golden rows, and one alert is published when there is at least one regression. `runId`
 * names the run and makes its alert idempotent in the outbox dedupe. Never throws.
 */
export async function runCanary(
	ports: CanaryPorts,
	deadlineMs: number,
	options: { enabled: boolean; runId: string; k?: number | undefined },
): Promise<CanaryRunOutcome> {
	if (!options.enabled) return { state: "skipped", reason: "off" };
	const k = options.k ?? CANARY_TOP_K;
	const [anda, hindsight, lightrag] = await Promise.all([
		sweepPlane(ports.planes.anda, queriesFor(ports.golden, "anda"), k, deadlineMs),
		sweepPlane(ports.planes.hindsight, queriesFor(ports.golden, "hindsight"), k, deadlineMs),
		sweepPlane(ports.planes.lightrag, queriesFor(ports.golden, "lightrag"), k, deadlineMs),
	]);
	const answers = { anda, hindsight, lightrag };
	const unavailable = PARITY_STORES.filter((plane) => answers[plane].state === "unavailable");
	const regressions = compareCanary(ports.golden, answers, k);
	const alert = regressions.length > 0 ? await publishRecallAlert(ports.alerts, options.runId, regressions, unavailable) : "none";
	return { state: "ran", regressions, unavailable, alert, parity: parityByIntent(ports.golden, answers, k) };
}

/**
 * The nightly cadence. Flag off returns `null` and arms no timer. A tick that finds the previous run still in flight does
 * nothing. The timer is unref'd, so it never holds the process open.
 */
export function startCanaryTimer(options: { enabled: boolean; intervalMs: number; tick: () => Promise<unknown> }): { stop: () => void } | null {
	if (!options.enabled) return null;
	let inFlight = false;
	const handle = setInterval(() => {
		if (inFlight) return;
		inFlight = true;
		void options
			.tick()
			.catch(() => undefined)
			.finally(() => {
				inFlight = false;
			});
	}, options.intervalMs);
	handle.unref();
	return { stop: () => clearInterval(handle) };
}
