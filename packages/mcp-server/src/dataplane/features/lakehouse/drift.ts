/**
 * CF-LAKEHOUSE-11: the live dashboards and the warehouse reader role are compared with the repository on a schedule. The diff only
 * reads; an unreadable side is unknown, never in sync.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { dashboardDrift, readAssets } from "../../../../../../scripts/superset-assets.ts";
import { canonicalJson } from "../../../event.ts";
import { AGGREGATE_VIEWS, OPERATOR_VIEWS } from "../../../superset/roles.ts";
import type { DashboardDrift } from "../../catalogue/lakehouse.ts";
import { action, creation, feature, query, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { F, guarded, memo, NoInput, type Ports, Unavailable, type Warehouse } from "./shared.ts";

export interface DriftData extends DashboardDrift {
	/** A widened role outranks a changed chart. */
	readonly severity: "role" | "chart";
	readonly lines: readonly string[];
}

/** The warehouse role Superset reads with (`infra/superset/reader-grants.sql`). */
const READER_ROLE = "superset_reader";
const READABLE: ReadonlySet<string> = new Set<string>([...AGGREGATE_VIEWS, ...OPERATOR_VIEWS]);
const MAX_LINES = 50;
/** Its ClickHouse datasets are granted to `substrate_operator` alone, so the account this signs in with cannot compare it. */
const UNSEEN_DASHBOARD = "memory-fabric";

const sha = (value: unknown): string => createHash("sha256").update(canonicalJson(value)).digest("hex");

/** Each grant statement that lets the reader do more than the repository's SELECTs, and each repository grant it has lost. */
function roleDrift(grants: readonly string[]): string[] {
	const lines: string[] = [];
	const held = new Set<string>();
	for (const grant of grants) {
		// The object is the last name after ON: `'default'.'substrate_warehouse'.'wh_v_x'`, or `*` for a wildcard.
		const view = /\sON\s+(\S+)/i.exec(grant)?.[1]?.match(/[A-Za-z0-9_*]+/g)?.at(-1);
		const onlySelect = /^GRANT\s+SELECT\s+ON\s/i.test(grant);
		if (onlySelect && view !== undefined && READABLE.has(view)) held.add(view);
		else lines.push(`role ${READER_ROLE}: unexpected grant ${grant.slice(0, 200)}`);
	}
	for (const view of READABLE) if (!held.has(view)) lines.push(`role ${READER_ROLE}: no longer reads ${view}`);
	return lines;
}

/** Every asset with how it differs now; a clean asset has no lines. Rejects when Superset or the warehouse cannot be read. */
async function compare(ports: Ports, deps: FeatureDeps): Promise<DriftData[]> {
	const superset = ports.superset(deps);
	if (superset === null) throw new Unavailable("Superset is not configured");
	const repo = readAssets().dashboards.filter((dashboard) => dashboard.slug !== UNSEEN_DASHBOARD);
	const live = (await superset.dashboards()).filter((dashboard) => dashboard.slug !== UNSEEN_DASHBOARD);
	const drift = dashboardDrift(repo, live);
	const slugs = new Set([...repo.map((dashboard) => dashboard.slug), ...live.map((dashboard) => dashboard.slug)]);
	const found: DriftData[] = [...slugs].map((slug) => ({
		asset: `dashboard:${slug}`,
		repoSha256: sha(repo.find((dashboard) => dashboard.slug === slug) ?? null),
		liveSha256: sha(live.find((dashboard) => dashboard.slug === slug) ?? null),
		severity: "chart",
		lines: drift.filter((line) => line.startsWith(`${slug}: `)).slice(0, MAX_LINES),
	}));
	const warehouse = ports.warehouse(deps);
	if (warehouse !== null) found.unshift(await readerRole(warehouse));
	return found;
}

/** The reader role against the repository. Grants that cannot be read (no such role, no privilege) are unknown: never in sync, and no reason to lose the dashboard diff. */
async function readerRole(warehouse: Warehouse): Promise<DriftData> {
	const role = { asset: `role:${READER_ROLE}`, repoSha256: sha([...READABLE].sort()), severity: "role" } as const;
	try {
		const grants = (await warehouse.rows(`SHOW GRANTS FOR ROLE ${READER_ROLE}`)).map((row) => String(row.Grants ?? row.grants ?? "")).sort();
		return { ...role, liveSha256: sha(grants), lines: roleDrift(grants).slice(0, MAX_LINES) };
	} catch (error) {
		if (!(error instanceof Unavailable)) throw error;
		return { ...role, liveSha256: null, lines: [`role ${READER_ROLE}: its grants cannot be read (${error.message})`] };
	}
}

export function driftModules(ports: Ports): FeatureModule[] {
	type Context = ServerContext & { readonly record: FeatureRecord<DriftData> };
	const current = memo(async (context: Context): Promise<DriftData> => {
		const found = (await compare(ports, context.deps)).find((entry) => entry.asset === context.record.data.asset);
		if (found === undefined) throw new Unavailable("the asset is in neither the repository nor Superset");
		return found;
	});
	const clean = guarded(async (context: Context) => ((await current(context)).lines.length === 0 ? null : "the asset still differs"));

	return [
		feature<DriftData>({
			id: F.drift,
			read: "surface",
			create: creation({
				role: "operator",
				input: z.object({ asset: z.string().regex(/^(?:dashboard|role):[A-Za-z0-9_-]{1,80}$/), liveSha256: z.string().regex(/^[0-9a-f]{64}$/) }).strict(),
				key: (input) => `${input.asset}@${input.liveSha256}`,
				guard: guarded(async (context) => {
					const found = (await compare(ports, context.deps)).find((entry) => entry.asset === context.input.asset);
					return found !== undefined && found.liveSha256 === context.input.liveSha256 && found.lines.length > 0 ? null : "the live asset does not differ in that way";
				}),
				data: async (context) => {
					const found = (await compare(ports, context.deps)).find((entry) => entry.asset === context.input.asset);
					if (found === undefined) throw new Unavailable("the asset left between guard and data");
					return found;
				},
			}),
			actions: {
				drift: action<DriftData, unknown>({
					from: ["IN_SYNC"],
					to: "DRIFTED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						const found = await current(context);
						return found.lines.length > 0 && found.liveSha256 === context.record.data.liveSha256 ? null : "a diff finds no such change";
					}),
					data: current,
					event: "lakehouse.dashboard.drift",
				}),
				// Merged: the repository changed to match. Reverted: the repository did not, so the live side came back.
				adopt: action<DriftData, unknown>({
					from: ["DRIFTED"],
					to: "ADOPTED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => (await clean(context)) ?? ((await current(context)).repoSha256 === context.record.data.repoSha256 ? "the repository did not change" : null)),
				}),
				revert: action<DriftData, unknown>({
					from: ["DRIFTED"],
					to: "REVERTED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => (await clean(context)) ?? ((await current(context)).repoSha256 === context.record.data.repoSha256 ? null : "the repository changed: the drift was adopted")),
				}),
				settle: action<DriftData, unknown>({
					from: ["ADOPTED", "REVERTED"],
					to: "IN_SYNC",
					role: "operator",
					input: NoInput,
					guard: clean,
				}),
			},
			queries: {
				diff: query({
					role: "surface",
					input: z.object({}).strict().optional(),
					run: async (context) => (await compare(ports, context.deps)).filter((entry) => entry.lines.length > 0),
				}),
			},
			sweep: {
				everySeconds: 3600,
				run: async (context) => {
					if (ports.superset(context.deps) === null) return;
					const found = await compare(ports, context.deps);
					const records = await context.features.list<DriftData>(F.drift, { state: ["DRIFTED", "ADOPTED", "REVERTED"], limit: 200 });
					for (const record of records) {
						if (record.state === "DRIFTED") {
							if (!(await context.features.act(F.drift, record.key, "adopt")).ok) await context.features.act(F.drift, record.key, "revert");
						} else await context.features.act(F.drift, record.key, "settle");
					}
					for (const { asset, liveSha256, lines } of found) {
						if (lines.length === 0 || liveSha256 === null) continue;
						const made = await context.features.create<DriftData>(F.drift, { asset, liveSha256 });
						if (made.ok && made.record.state === "IN_SYNC") await context.features.act(F.drift, made.record.key, "drift");
					}
				},
			},
		}),
	];
}
