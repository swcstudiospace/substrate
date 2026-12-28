import { describe, expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { WRITER_FIELD } from "../../engine/types.ts";
import { AUTHORITY_MODULE } from "./authority.ts";
import { fakeSql, ledgerEvent, named, OPERATOR, SURFACE } from "./testkit.ts";

const ID = "CF-SUBSTRATE-01";

function setup() {
	const grants = new Map<string, string[]>([
		["memory_entries", ["substrate_app"]],
		["graph_nodes", ["substrate_app"]],
	]);
	const tables = ["memory_entries", "graph_nodes"];
	const sql = fakeSql((text, values) => {
		if (text.includes("aclexplode")) return (grants.get(String(values[0])) ?? []).map((grantee) => ({ grantee }));
		return tables.map((name) => ({ name }));
	});
	const h = testHarness([AUTHORITY_MODULE], { sql });
	const declare = (dataset: string) => h.create(OPERATOR, ID, { dataset, store: "postgres", writer: "substrate_app", manifestVersion: 1 });
	return { h, grants, tables, declare };
}

describe(ID, () => {
	test("Given a manifest, when verified, then every dataset has exactly one writer role", async () => {
		const { h, declare } = setup();
		await declare("memory_entries");
		await declare("graph_nodes");
		await h.sweep();
		const records = await h.features.list<{ writers: string[] }>(ID);
		expect(records.map((record) => [record.state, record.data.writers])).toEqual([
			["VERIFIED", ["substrate_app"]],
			["VERIFIED", ["substrate_app"]],
		]);
	});

	test("Given a second role granted insert, when verified, then it is VIOLATED and named", async () => {
		const { h, grants, declare } = setup();
		await declare("memory_entries");
		grants.set("memory_entries", ["substrate_app", "reporting"]);
		expect((await h.act(OPERATOR, ID, "memory_entries|1", "verify")).ok).toBe(false);
		await h.sweep();
		const record = await h.features.get<{ writers: string[] }>(ID, "memory_entries|1");
		expect(record?.state).toBe("VIOLATED");
		expect(record?.data.writers).toContain("reporting");
		expect(named(h.emitted, "substrate.authority.violated")).toHaveLength(1);
		expect((await h.act(OPERATOR, ID, "memory_entries|1", "redeclare", {})).ok).toBe(false);
		grants.set("memory_entries", ["substrate_app"]);
		expect((await h.act(OPERATOR, ID, "memory_entries|1", "redeclare", {})).ok).toBe(true);
	});

	test("only the server's own write reports count as writers", async () => {
		const write = (writer: string, by: "server" | "codex") => ledgerEvent("substrate.authority.write", "2026-12-01T00:00:00.000Z", { dataset: "events", writer, [WRITER_FIELD]: by });
		const h = testHarness([AUTHORITY_MODULE], { ledger: [write("substrate", "server"), write("intruder", "codex")] });
		await h.create(OPERATOR, ID, { dataset: "events", store: "greptime", writer: "substrate", manifestVersion: 1 });
		expect((await h.act(OPERATOR, ID, "events|1", "verify")).ok).toBe(true);
		expect((await h.features.get<{ writers: string[] }>(ID, "events|1"))?.data.writers).toEqual(["substrate"]);
	});

	test("Given a new table with no entry, when verified, then it is reported undeclared", async () => {
		const { h, tables, declare } = setup();
		await declare("memory_entries");
		await declare("graph_nodes");
		tables.push("shadow_copy");
		await h.sweep();
		const report = await h.query(SURFACE, ID, "report");
		expect(report).toMatchObject({ ok: true, result: { verified: false, undeclared: ["shadow_copy"] } });
	});
});
