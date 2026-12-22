/** XFD-14: the lakehouse tables may only grow by nullable columns past `fixtures/iceberg-schemas.json`, the released schema. */
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import type { Column } from "./iceberg-format.ts";
import { ICEBERG_TABLES, schemaDiffProblem } from "./iceberg-schema.ts";
import { defined } from "../test-support.ts";

const RELEASED: Record<string, Column[]> = JSON.parse(readFileSync(new URL("../../../../fixtures/iceberg-schemas.json", import.meta.url), "utf8"));
const BASE: Column[] = [
	{ id: 1, name: "event_id", type: "string", required: true },
	{ id: 2, name: "rows", type: "long", required: true },
	{ id: 3, name: "note", type: "string", required: false },
];
const change = (id: number, over: Partial<Column>): Column[] => BASE.map((column) => (column.id === id ? { ...column, ...over } : column));

describe("Iceberg schema evolution gate (XFD-14)", () => {
	test("each table in the code is its released schema or an additive step past it, and no released table is gone", () => {
		const current = new Map(ICEBERG_TABLES.map((table) => [table.name, table.columns]));
		for (const [name, released] of Object.entries(RELEASED)) expect({ name, problem: schemaDiffProblem(released, defined(current.get(name), name)) }).toEqual({ name, problem: null });
		for (const name of current.keys()) expect(Object.keys(RELEASED)).toContain(name);
	});
	test("a new nullable column passes, wherever it is listed", () => {
		const added: Column = { id: 4, name: "extra", type: "timestamptz", required: false };
		expect(schemaDiffProblem(BASE, BASE)).toBeNull();
		expect(schemaDiffProblem(BASE, [...BASE, added])).toBeNull();
		expect(schemaDiffProblem(BASE, [added, ...BASE])).toBeNull();
	});
	test("a drop, a retype, a rename, a nullability change, a required addition and a reused id each fail by name", () => {
		expect(schemaDiffProblem(BASE, BASE.slice(0, 2))).toContain("note (id 3) was dropped");
		expect(schemaDiffProblem(BASE, change(2, { type: "string" }))).toContain("rows was retyped from long to string");
		expect(schemaDiffProblem(BASE, change(2, { name: "count" }))).toContain("renamed");
		expect(schemaDiffProblem(BASE, change(3, { required: true }))).toContain("required and nullable");
		expect(schemaDiffProblem(BASE, [...BASE, { id: 4, name: "extra", type: "long", required: true }])).toContain("must be nullable");
		expect(schemaDiffProblem(BASE.filter(({ id }) => id !== 2), [...BASE.filter(({ id }) => id !== 2), { id: 2, name: "back", type: "long", required: false }])).toContain("not past the last released id");
		expect(schemaDiffProblem(BASE, [...BASE, { id: 3, name: "twin", type: "long", required: false }])).toContain("share an id");
		expect(schemaDiffProblem(BASE, [...BASE, { id: 4, name: "note", type: "long", required: false }])).toContain("share a name");
	});
});
