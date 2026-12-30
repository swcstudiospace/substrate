/** XFD-47: the role matrix, the deny cases, and the three files that must say the same thing. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { buildSchemaSql } from "../../../../scripts/databend-sync.ts";
import { AGGREGATE_VIEWS, mayReadDataset, OPERATOR_VIEWS, SUPERSET_ROLES, supersetRoleFor } from "./roles.ts";

const INFRA = join(import.meta.dir, "../../../../infra/superset");
const ddl = buildSchemaSql("wh");
const tables = ddl.flatMap((sql) => /^CREATE TABLE IF NOT EXISTS wh\.(\w+)/.exec(sql)?.[1] ?? []);
const views = new Map(ddl.flatMap((sql) => { const found = /^CREATE VIEW IF NOT EXISTS wh\.(\w+) AS (.+)$/s.exec(sql); return found?.[1] !== undefined && found[2] !== undefined ? [[found[1], found[2]] as const] : []; }));

describe("the role matrix", () => {
	test("only an operator with a surface gets the operator role; everyone else, unknown principals included, gets the aggregate one", () => {
		expect(supersetRoleFor({ surface: "omp", isOperator: true })).toBe("substrate_operator");
		expect(supersetRoleFor({ surface: "omp", isOperator: false })).toBe("substrate_aggregate");
		expect(supersetRoleFor({ surface: null, isOperator: false })).toBe("substrate_aggregate");
		expect(supersetRoleFor({ surface: null, isOperator: true })).toBe("substrate_aggregate");
	});

	test("an unknown principal reads every aggregate view and nothing else", () => {
		const role = supersetRoleFor({ surface: null, isOperator: false });
		expect([...views.keys(), ...tables].filter((name) => mayReadDataset(role, name)).sort()).toEqual([...AGGREGATE_VIEWS].sort());
	});

	test("deny cases: no role reads a base table or a view with a row per event, session or memory", () => {
		expect(tables.length).toBeGreaterThan(20);
		const denied = [...tables, "wh_v_memory_recent", "wh_v_steering", "wh_v_contradictions", "wh_v_swarm_handoffs", "wh_v_anda_sessions", "wh_v_ledger_chain", "agent_events", "", "wh_v_sync_lag; drop table x"];
		for (const role of ["substrate_aggregate", "substrate_operator", "substrate_service"] as const) for (const name of denied) expect(mayReadDataset(role, name)).toBe(false);
		for (const name of OPERATOR_VIEWS) expect([mayReadDataset("substrate_operator", name), mayReadDataset("substrate_aggregate", name)]).toEqual([true, false]);
	});

	test("every readable view is a rollup in the DDL: it groups or counts, and selects no text, body, hash or id of an event", () => {
		for (const name of SUPERSET_ROLES.substrate_operator) {
			const sql = views.get(name) ?? "";
			expect(sql).toMatch(/GROUP BY|count\(\*\)/);
			expect(sql).not.toMatch(/\b(summary|body|payload|title|event_id|session_id|entry_id)\b/);
		}
	});
});

describe("the files the twin applies", () => {
	test("roles.json is this table", () => {
		expect(JSON.parse(readFileSync(join(INFRA, "roles.json"), "utf8"))).toEqual(SUPERSET_ROLES);
	});

	test("the warehouse user is granted SELECT on those views and nothing else", () => {
		const statements = readFileSync(join(INFRA, "reader-grants.sql"), "utf8").split("\n").filter((line) => line !== "" && !line.startsWith("--"));
		expect(statements.shift()).toBe("CREATE ROLE IF NOT EXISTS superset_reader;");
		expect(statements).toEqual([...SUPERSET_ROLES.substrate_operator].sort().map((view) => `GRANT SELECT ON substrate_warehouse.${view} TO ROLE superset_reader;`));
	});

	test("a guest gets the aggregate role, and nobody is let in without one", () => {
		const config = readFileSync(join(INFRA, "superset_config.py"), "utf8");
		expect(config).toContain('GUEST_ROLE_NAME = "substrate_aggregate"');
		expect(config).toContain("PUBLIC_ROLE_LIKE = None");
		expect(config).toContain("AUTH_USER_REGISTRATION = False");
	});
});
