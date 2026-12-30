/**
 * Reads the Superset assets in `infra/superset/assets` (v1.19 phase 133, XFD-45 and XFD-46), and says what is wrong with them
 * against the warehouse DDL. The files are Superset's own export format, so `bootstrap.py` imports them unchanged.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { SupersetDashboard } from "../packages/mcp-server/src/planes/superset.ts";

export const ASSETS_DIR = join(import.meta.dir, "..", "infra", "superset", "assets");

export interface RepoDataset {
	uuid: string;
	/** The folder under `datasets/`, named after the database the dataset reads. */
	database: string;
	table: string;
	schema: string;
	/** Set only on a virtual dataset. The warehouse check refuses one: its SQL could read anything. */
	sql: string | null;
	columns: string[];
	metrics: { name: string; expression: string }[];
}

export interface RepoAssets {
	datasets: RepoDataset[];
	dashboards: SupersetDashboard[];
}

type Node = Record<string, unknown>;
function node(value: unknown, where: string): Node {
	if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${where}: expected a mapping`);
	return value as Node;
}
function text(value: unknown, where: string): string {
	if (typeof value !== "string" || value === "") throw new Error(`${where}: expected text`);
	return value;
}
const list = (value: unknown, where: string): Node[] => {
	if (!Array.isArray(value)) throw new Error(`${where}: expected a list`);
	return value.map((entry) => node(entry, where));
};

function files(dir: string): { where: string; doc: Node }[] {
	return readdirSync(dir)
		.filter((name) => name.endsWith(".yaml"))
		.sort()
		.map((name) => ({ where: name, doc: node(Bun.YAML.parse(readFileSync(join(dir, name), "utf8")), name) }));
}

/** Reads every asset. Throws, naming the file, for one that is not shaped like an export or names an asset that is not there. */
export function readAssets(dir: string = ASSETS_DIR): RepoAssets {
	const datasets = readdirSync(join(dir, "datasets"))
		.sort()
		.flatMap((database) =>
			files(join(dir, "datasets", database)).map(({ where, doc }): RepoDataset => ({
				uuid: text(doc.uuid, where),
				database,
				table: text(doc.table_name, where),
				schema: text(doc.schema, where),
				sql: doc.sql === undefined || doc.sql === null ? null : text(doc.sql, where),
				columns: list(doc.columns, where).map((column) => text(column.column_name, where)),
				metrics: list(doc.metrics, where).map((metric) => ({ name: text(metric.metric_name, where), expression: text(metric.expression, where) })),
			})),
		);
	const tableOf = new Map(datasets.map((dataset) => [dataset.uuid, dataset.table]));
	const charts = new Map(
		files(join(dir, "charts")).map(({ where, doc }) => {
			const dataset = tableOf.get(text(doc.dataset_uuid, where));
			if (dataset === undefined) throw new Error(`${where}: names a dataset that is not in the repo`);
			return [text(doc.uuid, where), { name: text(doc.slice_name, where), dataset, params: node(doc.params, where) }];
		}),
	);
	const dashboards = files(join(dir, "dashboards")).map(({ where, doc }) => ({
		slug: text(doc.slug, where),
		title: text(doc.dashboard_title, where),
		charts: Object.values(node(doc.position, where)).flatMap((entry) => {
			if (typeof entry !== "object" || entry === null || !("type" in entry) || entry.type !== "CHART" || !("meta" in entry)) return [];
			const chart = charts.get(text(node(entry.meta, where).uuid, where));
			if (chart === undefined) throw new Error(`${where}: names a chart that is not in the repo`);
			return [chart];
		}),
	}));
	return { datasets, dashboards };
}

/** The output columns of each `wh_*` table and view the sync creates, from its own statements. */
export function warehouseRelations(statements: readonly string[]): Map<string, Set<string>> {
	const relations = new Map<string, Set<string>>();
	for (const statement of statements) {
		const table = /^CREATE TABLE IF NOT EXISTS \w+\.(\w+) \((.+)\) ENGINE/s.exec(statement);
		if (table?.[1] !== undefined && table[2] !== undefined) relations.set(table[1], new Set(table[2].split(",").map((column) => column.trim().split(" ")[0] ?? "")));
		const view = /^CREATE VIEW IF NOT EXISTS \w+\.(\w+) AS (.+)$/s.exec(statement);
		if (view?.[1] !== undefined && view[2] !== undefined) relations.set(view[1], outputColumns(view[2]));
	}
	return relations;
}

/** The column names of a query's outermost SELECT: each item's alias, else the bare column it names. */
export function outputColumns(sql: string): Set<string> {
	const names = new Set<string>();
	let depth = 0;
	let start = -1;
	const take = (end: number): void => {
		const name = /(\w+)\s*$/.exec(sql.slice(start, end))?.[1];
		if (name !== undefined) names.add(name);
	};
	for (let i = 0; i < sql.length; i += 1) {
		const char = sql[i];
		if (char === "(") depth += 1;
		else if (char === ")") depth -= 1;
		if (depth !== 0) continue;
		if (start < 0) {
			if (/^SELECT\b/.test(sql.slice(i, i + 7))) start = i + 6;
		} else if (char === ",") {
			take(i);
			start = i + 1;
		} else if (/^\sFROM\b/.test(sql.slice(i, i + 6))) {
			take(i);
			break;
		}
	}
	return names;
}

/** What each dataset names that the warehouse does not have. Empty means every name resolves. */
export function datasetProblems(datasets: readonly RepoDataset[], relations: ReadonlyMap<string, ReadonlySet<string>>): string[] {
	return datasets.flatMap((dataset) => {
		if (dataset.sql !== null) return [`${dataset.table}: is a virtual dataset; define the view in the sync DDL instead`];
		const columns = relations.get(dataset.table);
		if (columns === undefined) return [`${dataset.table}: no such wh_* table or view`];
		const used = dataset.metrics.flatMap((metric) => [...metric.expression.matchAll(/\b[a-z_][a-z0-9_]*\b(?!\s*\()/g)].map((match) => match[0]));
		return [...new Set([...dataset.columns, ...used])].filter((name) => !columns.has(name)).map((name) => `${dataset.table}: no column ${name}`);
	});
}

/** Each way the live dashboards differ from the repo's, one line each, in repo order. Empty means no drift. Pure. */
export function dashboardDrift(repo: readonly SupersetDashboard[], live: readonly SupersetDashboard[]): string[] {
	const drift: string[] = [];
	const bySlug = new Map(live.map((dashboard) => [dashboard.slug, dashboard]));
	for (const wanted of repo) {
		const found = bySlug.get(wanted.slug);
		if (found === undefined) {
			drift.push(`${wanted.slug}: missing in Superset`);
			continue;
		}
		if (found.title !== wanted.title) drift.push(`${wanted.slug}: title differs`);
		const charts = new Map(found.charts.map((chart) => [chart.name, chart]));
		for (const chart of wanted.charts) {
			const other = charts.get(chart.name);
			charts.delete(chart.name);
			if (other === undefined) {
				drift.push(`${wanted.slug}: chart "${chart.name}" missing in Superset`);
				continue;
			}
			if (other.dataset !== chart.dataset) drift.push(`${wanted.slug}: chart "${chart.name}" reads ${other.dataset ?? "a dataset this account may not see"}, not ${chart.dataset ?? "none"}`);
			// Superset adds its own keys (slice_id, datasource), so only the repo's are compared.
			for (const [key, value] of Object.entries(chart.params)) if (!Bun.deepEquals(other.params[key], value)) drift.push(`${wanted.slug}: chart "${chart.name}" setting ${key} differs`);
		}
		for (const name of charts.keys()) drift.push(`${wanted.slug}: chart "${name}" is not in the repo`);
	}
	const known = new Set(repo.map((dashboard) => dashboard.slug));
	for (const dashboard of live) if (!known.has(dashboard.slug)) drift.push(`${dashboard.slug}: dashboard is not in the repo`);
	return drift;
}
