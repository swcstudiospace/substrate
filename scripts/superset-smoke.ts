#!/usr/bin/env bun
/**
 * The Superset twin smoke (v1.19 phase 133, XFD-44 and XFD-50).
 *
 *   SUBSTRATE_TEST_SUPERSET=on SUBSTRATE_SUPERSET=on SUBSTRATE_SUPERSET_URL=… bun run smoke:superset
 *
 * With no twin named it skips and says so. Against one it proves four things: Superset answers its health check; every database it
 * holds is a derived store it can only read; it serves no dataset outside the aggregate role's list; and one dataset query returns
 * rows. `scripts/superset-smoke.test.ts` runs it inside `bun test`, so `bun run verify` runs it too.
 */
import { createSupersetPort, loadSupersetSettings, type SupersetPort } from "../packages/mcp-server/src/planes/superset.ts";
import { mayReadDataset } from "../packages/mcp-server/src/superset/roles.ts";

/** The engines of the derived stores. A Postgres or MySQL connection would be a path to substrate truth. */
export const DERIVED_BACKENDS: readonly string[] = ["databend", "clickhouse", "clickhousedb"];
/** One row per warehouse table whatever the tables hold, so it has rows in any twin whose schema was built. */
export const SMOKE_DATASET = "wh_v_sync_lag";

export type SmokeResult = { outcome: "skipped"; reason: string } | { outcome: "passed"; rows: number } | { outcome: "failed"; problems: string[] };

/** The settings of the twin to smoke, or null when none is named. Both flags are needed, so a deployment's own settings never start it. */
export function smokeSettings(env: Record<string, string | undefined>): ReturnType<typeof loadSupersetSettings> {
	if (env.SUBSTRATE_TEST_SUPERSET?.trim().toLowerCase() !== "on") return null;
	try {
		return loadSupersetSettings(env);
	} catch {
		return null;
	}
}

export async function runSmoke(port: Pick<SupersetPort, "probe" | "databases" | "datasets" | "datasetRows"> | null): Promise<SmokeResult> {
	if (port === null) return { outcome: "skipped", reason: "no Superset twin: SUBSTRATE_TEST_SUPERSET and SUBSTRATE_SUPERSET are not both on" };
	const problems: string[] = [];
	const step = async <T>(name: string, work: () => Promise<T>): Promise<T | null> => {
		try {
			return await work();
		} catch (cause) {
			problems.push(`${name}: ${cause instanceof Error ? cause.message : "failed"}`);
			return null;
		}
	};
	await step("health", () => port.probe());
	const databases = await step("databases", () => port.databases());
	if (databases?.length === 0) problems.push("databases: none is registered");
	for (const database of databases ?? []) {
		if (!DERIVED_BACKENDS.includes(database.backend)) problems.push(`database ${database.name}: ${database.backend} is not a derived store`);
		if (database.writable) problems.push(`database ${database.name}: is not read-only`);
	}
	for (const dataset of (await step("datasets", () => port.datasets())) ?? []) if (!mayReadDataset("substrate_service", dataset)) problems.push(`dataset ${dataset}: is outside the service role`);
	const rows = await step("query", () => port.datasetRows(SMOKE_DATASET));
	if (rows === 0) problems.push(`query: ${SMOKE_DATASET} returned no rows`);
	return problems.length > 0 || rows === null ? { outcome: "failed", problems } : { outcome: "passed", rows };
}

export async function main(env: Record<string, string | undefined> = process.env): Promise<number> {
	const settings = smokeSettings(env);
	if (settings === null && env.SUBSTRATE_TEST_SUPERSET?.trim().toLowerCase() === "on" && env.SUBSTRATE_SUPERSET?.trim().toLowerCase() === "on") {
		try {
			loadSupersetSettings(env);
		} catch (cause) {
			process.stderr.write(`superset smoke: settings: ${cause instanceof Error ? cause.message : "invalid"}\n`);
			return 1;
		}
	}
	const result = await runSmoke(settings === null ? null : createSupersetPort(settings));
	if (result.outcome === "failed") for (const problem of result.problems) process.stderr.write(`superset smoke: ${problem}\n`);
	process.stdout.write(`superset smoke: ${result.outcome}${result.outcome === "skipped" ? ` (${result.reason})` : result.outcome === "passed" ? ` (${result.rows} rows in ${SMOKE_DATASET})` : ""}\n`);
	return result.outcome === "failed" ? 1 : 0;
}

if (import.meta.main) process.exit(await main());
