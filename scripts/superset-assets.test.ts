/** XFD-44, XFD-45 and XFD-46: the twin record, the datasets against the sync DDL, and the dry-run dashboard diff over a fake Superset. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, test } from "bun:test";
import { createSupersetPort } from "../packages/mcp-server/src/planes/superset.ts";
import { fakeSuperset, type FakeSupersetData } from "../packages/mcp-server/src/superset/fake-superset.test-support.ts";
import { SUPERSET_ROLES } from "../packages/mcp-server/src/superset/roles.ts";
import { OPS_DASHBOARDS } from "../packages/mcp-server/src/superset/routes.ts";
import { buildSchemaSql, DEFAULT_DATABEND_DATABASE } from "./databend-sync.ts";
import { ASSETS_DIR, datasetProblems, readAssets, type RepoDataset, warehouseRelations } from "./superset-assets.ts";
import { main } from "./superset-dashboards.ts";

const assets = readAssets();
const relations = warehouseRelations(buildSchemaSql(DEFAULT_DATABEND_DATABASE));
const INFRA = join(ASSETS_DIR, "..");
const closing: (() => void)[] = [];
afterAll(() => {
	for (const close of closing) close();
});

describe("the twin record (XFD-44)", () => {
	test("the image is pinned by digest and its drivers by version", () => {
		const dockerfile = readFileSync(join(INFRA, "Dockerfile"), "utf8");
		expect(dockerfile.match(/^FROM .*$/gm)).toEqual([expect.stringMatching(/^FROM apache\/superset@sha256:[0-9a-f]{64}$/)]);
		expect(dockerfile).toMatch(/--no-deps databend-sqlalchemy==[\d.]+ databend-driver==[\d.]+$/m);
	});

	test("it listens on loopback, has no default secret, and does not start by itself", () => {
		const compose = readFileSync(join(INFRA, "compose.yaml"), "utf8");
		expect(compose.match(/^\s+- "[^"]*:8088"$/gm)).toEqual(['      - "127.0.0.1:${SUPERSET_PORT:-8088}:8088"']);
		expect(compose).toContain('restart: "no"');
		for (const name of ["SUPERSET_SECRET_KEY", "SUPERSET_GUEST_TOKEN_SECRET", "SUPERSET_WAREHOUSE_URI"]) expect(compose).toContain(`${name}: \${${name}:?`);
	});

	test("the alert broker is out of the web tier's reach, and the worker and beat wait until it answers", () => {
		const { services, networks } = Bun.YAML.parse(readFileSync(join(INFRA, "compose.yaml"), "utf8")) as {
			services: Record<string, { networks?: string[]; depends_on?: unknown; healthcheck?: unknown }>;
			networks: Record<string, unknown>;
		};
		expect(networks.broker).toEqual({ internal: true });
		expect(services.redis?.networks).toEqual(["broker"]);
		expect(services.redis?.healthcheck).toMatchObject({ test: ["CMD", "redis-cli", "ping"] });
		expect(Object.keys(services).filter((name) => services[name]?.networks?.includes("broker"))).toEqual(["redis", "worker", "beat"]);
		for (const name of ["worker", "beat"]) expect(services[name]?.depends_on).toEqual({ redis: { condition: "service_healthy" } });
	});

	test("the one database is the derived warehouse, with every write path off and no password in the file", () => {
		const text = readFileSync(join(ASSETS_DIR, "databases", "substrate_warehouse.yaml"), "utf8");
		expect(Bun.YAML.parse(text)).toMatchObject({ sqlalchemy_uri: "databend://superset_reader@databend:8000/substrate_warehouse", expose_in_sqllab: false, allow_ctas: false, allow_cvas: false, allow_dml: false, allow_csv_upload: false });
	});
});

describe("datasets against the sync DDL (XFD-45)", () => {
	test("every dataset names a real wh_* view, and every column and metric a real column of it", () => {
		expect(assets.datasets.length).toBeGreaterThan(0);
		expect(datasetProblems(assets.datasets, relations)).toEqual([]);
		expect(assets.datasets.map((dataset) => dataset.schema)).toEqual(assets.datasets.map(() => DEFAULT_DATABEND_DATABASE));
	});

	test("the DDL reader finds each view's own columns", () => {
		expect(relations.size).toBe(55);
		expect([...(relations.get("wh_v_sync_lag") ?? [])]).toEqual(["table_name", "rows", "newest_ingested_at", "lag_hours"]);
		expect([...(relations.get("wh_v_memory_health") ?? [])]).toContain("staleness_days");
		expect(relations.get("wh_events")?.has("payload")).toBe(true);
	});

	test("a dataset that drifted is named: an unknown view, a column that went away, a metric over one, hand-written SQL", () => {
		const base: RepoDataset = { uuid: "u", table: "wh_v_sync_lag", schema: "s", sql: null, columns: ["lag_hours"], metrics: [] };
		expect(datasetProblems([{ ...base, table: "wh_v_gone" }, { ...base, columns: ["lag_days"] }, { ...base, metrics: [{ name: "m", expression: "max(lag_min) / sum(rows)" }] }, { ...base, sql: "select * from wh_memory" }], relations)).toEqual([
			"wh_v_gone: no such wh_* table or view",
			"wh_v_sync_lag: no column lag_days",
			"wh_v_sync_lag: no column lag_min",
			"wh_v_sync_lag: is a virtual dataset; define the view in the sync DDL instead",
		]);
	});

	test("the datasets are exactly what the operator role may read", () => {
		expect(assets.datasets.map((dataset) => dataset.table).sort()).toEqual([...SUPERSET_ROLES.substrate_operator].sort());
	});
});

describe("dashboards as code (XFD-46)", () => {
	const datasets = assets.datasets.map((dataset) => dataset.table);
	const live = (): NonNullable<FakeSupersetData["dashboards"]> => assets.dashboards.map((d) => ({ slug: d.slug, title: d.title, charts: d.charts.map((c) => ({ name: c.name, dataset: c.dataset ?? "", params: { ...c.params } })) }));
	async function dryRun(dashboards: FakeSupersetData["dashboards"]) {
		const superset = fakeSuperset({ datasets, dashboards: dashboards ?? [] });
		closing.push(superset.stop);
		const lines: string[] = [];
		const code = await main(["--dry-run"], { port: createSupersetPort(superset.settings), write: (line) => void lines.push(line) });
		return { code, lines, requests: superset.requests };
	}

	test("health, recall latency and ledger, each over views an aggregate viewer may read, and each one the view route offers", () => {
		expect(Object.fromEntries(assets.dashboards.map((dashboard) => [dashboard.slug, dashboard.title]))).toEqual({ ...OPS_DASHBOARDS });
		for (const chart of assets.dashboards.flatMap((dashboard) => dashboard.charts)) expect(SUPERSET_ROLES.substrate_aggregate).toContain(chart.dataset ?? "");
	});

	test("every metric a chart names is one its dataset defines", () => {
		const metrics = new Map(assets.datasets.map((dataset) => [dataset.table, dataset.metrics.map((metric) => metric.name)]));
		for (const chart of assets.dashboards.flatMap((dashboard) => dashboard.charts)) for (const metric of [chart.params.metric ?? [], chart.params.metrics ?? []].flat()) expect(metrics.get(chart.dataset ?? "")).toContain(String(metric));
	});

	test("no drift: exit 0", async () => {
		expect(await dryRun(live())).toMatchObject({ code: 0, lines: ["superset dashboards: 3 match the repo; nothing was imported"] });
	});

	test("drift is listed, and nothing but the sign-in is ever posted", async () => {
		const changed = live();
		const [health, ledger, recall] = changed;
		if (health === undefined || ledger === undefined || recall === undefined) throw new Error("three dashboards expected");
		health.title = "Renamed";
		health.charts.pop();
		const [chart] = ledger.charts;
		if (chart !== undefined) Object.assign(chart, { dataset: "wh_v_corpus_lag", params: { ...chart.params, metric: "other" } });
		ledger.charts.push({ name: "By hand", dataset: "wh_v_sync_lag", params: {} });
		const { code, lines, requests } = await dryRun([health, ledger, { slug: "scratch", title: "Scratch", charts: [] }]);
		expect(code).toBe(1);
		expect(lines).toEqual([
			"drift: fabric-health: title differs",
			expect.stringMatching(/^drift: fabric-health: chart ".+" missing in Superset$/),
			'drift: ledger: chart "Hours since the newest anchor" reads wh_v_corpus_lag, not wh_v_anchor_event_gap',
			'drift: ledger: chart "Hours since the newest anchor" setting metric differs',
			'drift: ledger: chart "By hand" is not in the repo',
			"drift: recall-latency: missing in Superset",
			"drift: scratch: dashboard is not in the repo",
			"superset dashboards: 7 differences; nothing was imported",
		]);
		expect(requests.filter((request) => !request.startsWith("GET "))).toEqual(["POST /api/v1/security/login"]);
	});

	test("the flag off skips clean; any other mode, and settings that are wrong, are usage errors; a Superset that is down is not a match", async () => {
		const lines: string[] = [];
		const write = (line: string): void => void lines.push(line);
		expect(await main(["--dry-run"], { env: {}, write })).toBe(0);
		for (const argv of [[], ["--apply"], ["--dry-run", "--apply"]]) expect(await main(argv, { env: {}, write })).toBe(2);
		expect(await main(["--dry-run"], { env: { SUBSTRATE_SUPERSET: "on" }, write })).toBe(2);
		expect(await main(["--dry-run"], { port: { dashboards: async () => { throw new Error("SECRET"); } }, write })).toBe(1);
		expect(lines.join("\n")).not.toContain("SECRET");
	});
});
