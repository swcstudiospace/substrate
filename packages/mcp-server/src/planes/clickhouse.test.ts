import { describe, expect, test } from "bun:test";
import { BatchInserter, ClickHouseArgumentError, ClickHousePlane, assertReadOnlyStatement, createClickHousePort, createFakeClickHousePort, parseClickHouseMode, startClickHousePlane } from "./clickhouse.ts";

const plane = (mode: "off" | "shadow" = "shadow") => {
	const port = createFakeClickHousePort();
	return { port, plane: new ClickHousePlane({ mode, port, deadlineMs: 25, breaker: { failureThreshold: 50, openMs: 1000 } }) };
};

describe("read-only guard", () => {
	test("accepts one SELECT or WITH statement", () => {
		expect(() => assertReadOnlyStatement("SELECT 1")).not.toThrow();
		expect(() => assertReadOnlyStatement("  with t as (select 1) select * from t;")).not.toThrow();
		expect(() => assertReadOnlyStatement("SELECT 'drop table x' AS s -- delete\n")).not.toThrow();
	});
	test("tolerates comment markers and quotes inside literals and comments", () => {
		expect(() => assertReadOnlyStatement("SELECT 'x--y' AS s")).not.toThrow();
		expect(() => assertReadOnlyStatement("SELECT 'x/*y*/z' AS s")).not.toThrow();
		expect(() => assertReadOnlyStatement("SELECT 'it''s -- fine' AS s")).not.toThrow();
		expect(() => assertReadOnlyStatement("SELECT 'it\\'s /* fine */' AS s")).not.toThrow();
		expect(() => assertReadOnlyStatement("SELECT 1 /* DROP TABLE x */")).not.toThrow();
		expect(() => assertReadOnlyStatement("SELECT 1 -- DROP TABLE x\n")).not.toThrow();
		expect(() => assertReadOnlyStatement("SELECT /* ' */ 1 -- '; DROP TABLE x\n")).not.toThrow();
	});
	test("does not let comment markers inside literals hide following statements", () => {
		for (const sql of ["SELECT 'x--'; DROP TABLE substrate_x", "SELECT 'a/*'; DROP TABLE substrate_x; SELECT '*/b'", "SELECT 'it''s--x'; DROP TABLE substrate_x"]) {
			expect(() => assertReadOnlyStatement(sql)).toThrow(ClickHouseArgumentError);
		}
	});
	test("refuses DDL, DML, multi-statements, comments hiding them, and empties", () => {
		for (const sql of ["DROP TABLE substrate_x", "INSERT INTO substrate_x VALUES (1)", "SELECT 1; SELECT 2", "SELECT 1; DROP TABLE a", "ALTER TABLE a DELETE WHERE 1", "SELECT /* x */ 1 FROM a WHERE 1 = (SELECT 1) ; TRUNCATE TABLE a", "SYSTEM RELOAD CONFIG", "", "  "]) {
			expect(() => assertReadOnlyStatement(sql)).toThrow(ClickHouseArgumentError);
		}
	});
});

describe("ClickHousePlane", () => {
	test("off sends nothing", async () => {
		const { port, plane: p } = plane("off");
		expect(await p.insertRows("substrate_recall", [{ a: 1 }])).toEqual({ ok: false, outcome: "skipped", reason: "off" });
		expect(await p.query("SELECT 1")).toEqual({ ok: false, outcome: "skipped", reason: "off" });
		expect(await p.probe()).toEqual({ ok: false, outcome: "skipped", reason: "off" });
		expect(port.calls).toBe(0);
	});
	test("table names are validated before the mode check", async () => {
		const { plane: p } = plane("off");
		await expect(p.insertRows("other_table", [])).rejects.toBeInstanceOf(ClickHouseArgumentError);
		await expect(p.insertRows("substrate_X; drop", [])).rejects.toBeInstanceOf(ClickHouseArgumentError);
	});
	test("insert and capped query round trip", async () => {
		const { port, plane: p } = plane();
		expect(await p.insertRows("substrate_recall", [{ a: 1 }, { a: 2 }])).toEqual({ ok: true, value: 2 });
		expect(port.tables.get("substrate_recall")).toHaveLength(2);
		port.queryResult = Array.from({ length: 20_000 }, (_, i) => ({ i }));
		const r = await p.query("SELECT i FROM substrate_recall WHERE a = {a:UInt8}", { a: 1 });
		expect(r.ok && r.value.length).toBe(10_000);
		expect(port.lastQuery?.limits).toEqual({ maxResultRows: 10_000, maxExecutionSeconds: 5 });
	});
	test("a hang is a timeout and a fault never rejects", async () => {
		const { port, plane: p } = plane();
		port.hangNext();
		expect(await p.insertRows("substrate_recall", [{ a: 1 }])).toEqual({ ok: false, outcome: "failed", reason: "timeout" });
		port.failNext();
		expect(await p.insertRows("substrate_recall", [{ a: 1 }])).toEqual({ ok: false, outcome: "failed", reason: "error" });
	});
	test("snapshot carries no credentials or payload", async () => {
		const { plane: p } = plane();
		await p.insertRows("substrate_recall", [{ secret: "hunter2" }]);
		expect(JSON.stringify(p.snapshot())).not.toContain("hunter2");
	});
});

describe("BatchInserter", () => {
	test("flushes on size and on age", async () => {
		const { port, plane: p } = plane();
		let t = 0;
		const b = new BatchInserter({ plane: p, maxRows: 3, maxAgeMs: 1000, now: () => t });
		await b.add("substrate_t", { n: 1 });
		await b.add("substrate_t", { n: 2 });
		expect(port.tables.get("substrate_t")).toBeUndefined();
		await b.add("substrate_t", { n: 3 });
		expect(port.tables.get("substrate_t")).toHaveLength(3);
		await b.add("substrate_t", { n: 4 });
		t = 1000;
		await b.add("substrate_t", { n: 5 });
		expect(port.tables.get("substrate_t")).toHaveLength(5);
		expect(b.buffered).toBe(0);
	});
	test("a failing flush keeps rows, caps them, counts drops, and never throws", async () => {
		const { port, plane: p } = plane();
		const b = new BatchInserter({ plane: p, maxRows: 2, maxBuffered: 3 });
		port.failNext(5);
		for (let i = 0; i < 6; i++) await b.add("substrate_t", { i });
		expect(b.buffered).toBe(3);
		expect(b.dropped).toBe(3);
		await b.flush();
		await b.flush();
		expect(port.tables.get("substrate_t")?.map((r) => r.i)).toEqual([3, 4, 5]);
	});
	test("rows are dropped and counted when the plane is off", async () => {
		const { plane: p } = plane("off");
		const b = new BatchInserter({ plane: p, maxRows: 1 });
		await b.add("substrate_t", { i: 1 });
		expect(b.buffered).toBe(0);
		expect(b.dropped).toBe(1);
	});
});

describe("live adapter and start", () => {
	test("start returns null when off and refuses a plaintext remote URL", async () => {
		expect(await startClickHousePlane({ mode: "off", url: undefined })).toBeNull();
		await expect(startClickHousePlane({ mode: "shadow", url: "http://ch.example:8123" })).rejects.toThrow("SUBSTRATE_CLICKHOUSE_URL");
		expect(parseClickHouseMode(undefined)).toBe("off");
	});
	test("sends JSONEachRow inserts and readonly queries with basic auth", async () => {
		const seen: { url: string; init?: RequestInit | undefined }[] = [];
		const fetchImpl = (async (url: string, init?: RequestInit) => {
			seen.push({ url, init });
			return new Response(url.includes("INSERT") ? "" : '{"a":1}\n{"a":2}\n', { status: 200 });
		}) as unknown as typeof fetch;
		const port = createClickHousePort("http://127.0.0.1:8123", { user: "u", password: "p" }, fetchImpl);
		await port.insert("substrate_t", [{ a: 1 }, { a: 2 }]);
		expect(seen[0]?.init?.body).toBe('{"a":1}\n{"a":2}');
		expect((seen[0]?.init?.headers as Record<string, string> | undefined)?.authorization).toBe(`Basic ${btoa("u:p")}`);
		const rows = await port.query("SELECT a FROM substrate_t WHERE a > {n:UInt8}", { n: 0 }, { maxResultRows: 10, maxExecutionSeconds: 2 });
		expect(rows).toEqual([{ a: 1 }, { a: 2 }]);
		expect(seen[1]?.url).toContain("readonly=1");
		expect(seen[1]?.url).toContain("param_n=0");
		expect(seen[1]?.url).toContain("max_execution_time=2");
	});
	test("a non-2xx response is a port failure", async () => {
		const port = createClickHousePort("http://127.0.0.1:8123", {}, (async () => new Response("no", { status: 500 })) as unknown as typeof fetch);
		await expect(port.probe()).rejects.toThrow();
	});
});
