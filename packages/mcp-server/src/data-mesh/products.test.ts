import { describe, expect, test } from "bun:test";
import { CLICKHOUSE_MIGRATIONS } from "../clickhouse-migrations.ts";
import { FABRIC_SUBJECTS } from "../fabric/subjects.ts";
import { GPC_LEDGER_TABLE } from "../gpc/ledger.ts";
import { WH_TABLES, WH_VIEWS } from "../planes/databend.ts";
import { REDPANDA_TOPICS } from "../redpanda-topics.ts";
import { SERVED_TOOL_NAMES } from "../tool-names.ts";
import { DATA_PRODUCTS, type DataProduct, describeMesh, meshClaimProblems, meshDescribeInput, type MeshSources } from "./products.ts";

/** The ClickHouse tables that exist once every migration has run. */
function clickhouseTables(): string[] {
	const tables = new Set<string>();
	for (const statement of CLICKHOUSE_MIGRATIONS.flatMap((migration) => migration.up)) {
		const [, verb, table] = /^(CREATE|DROP) TABLE (?:IF (?:NOT )?EXISTS )?([A-Za-z0-9_]+)/i.exec(statement) ?? [];
		if (table === undefined) continue;
		if (verb?.toUpperCase() === "DROP") tables.delete(table);
		else tables.add(table);
	}
	return [...tables];
}

const declared: MeshSources = {
	tables: [...clickhouseTables(), ...WH_TABLES, GPC_LEDGER_TABLE],
	views: WH_VIEWS,
	topics: REDPANDA_TOPICS.map((topic) => topic.name),
	subjects: FABRIC_SUBJECTS.map((entry) => entry.subject),
};

describe("data mesh registry", () => {
	test("every declared topic, table, view and subject family has exactly one owner", () => {
		expect(meshClaimProblems(declared)).toEqual([]);
	});

	test("warehouse copies of files, journals and other stores name that source, not their reader", () => {
		const storeOf = (table: string) => DATA_PRODUCTS.find((entry) => entry.tables.includes(table))?.store;
		expect(["wh_resources", "wh_docs", "wh_phase_state", "wh_anda_salience", "wh_sync_dlq"].map(storeOf)).toEqual(["files", "files", "files", "files", "files"]);
		expect(["wh_anda_recall_runs", "wh_anda_relations", GPC_LEDGER_TABLE].map(storeOf)).toEqual(["greptime", "hindsight", "databend"]);
	});

	test("reports an orphan, a double claim and a stale claim", () => {
		const owner = (id: string, topics: string[]): DataProduct => ({ id, domain: "ledger", authority: "a", store: "greptime", tables: [], views: [], topics, subjects: [], contractVersion: 1, readers: [], readTool: null });
		const sources: MeshSources = { tables: [], views: [], topics: ["shared", "orphan"], subjects: [] };
		expect(meshClaimProblems(sources, [owner("one", ["shared", "gone"]), owner("two", ["shared"])])).toEqual([
			"topics: one claims gone, which nothing declares",
			"topics: shared is claimed twice (one, two)",
			"topics: orphan is claimed by no product",
		]);
	});

	test("ids are unique and every read tool is one the server serves", () => {
		expect(new Set(DATA_PRODUCTS.map((entry) => entry.id)).size).toBe(DATA_PRODUCTS.length);
		expect(DATA_PRODUCTS.flatMap((entry) => (entry.readTool === null || SERVED_TOOL_NAMES.includes(entry.readTool) ? [] : [entry.readTool]))).toEqual([]);
	});

	test("describes one domain or the whole mesh, and refuses an unknown domain", () => {
		const ledger = describeMesh("ledger");
		expect(ledger.map((entry) => entry.id)).toEqual(["ledger-events", "ledger-anchors"]);
		expect(describeMesh()).toHaveLength(DATA_PRODUCTS.length);
		expect(meshDescribeInput.safeParse({ domain: "nope" }).success).toBe(false);
		expect(meshDescribeInput.safeParse({}).success).toBe(true);
	});
});
