/** The ledger's append-once enforcement — the deployed Databend has no unique key, so the module serializes appends — over the fake endpoint. */
import { describe, expect, test } from "bun:test";
import { createDatabendClient } from "../planes/databend.ts";
import { fakeDatabend } from "./databend.testkit.ts";
import { createGpcLedger } from "./ledger.ts";
import type { GpcRecord } from "./machine.ts";

const DATABEND = { url: "http://127.0.0.1:9", user: "u", password: "p", database: "gpc_ut", timeoutMs: 1_000 };

function record(id: string, nodeSeq = 1): GpcRecord {
	return { id, graph_id: "g1", node_id: "n1", node_seq: nodeSeq, event: "ACTIVATE", from_state: "proposed", to_state: "active", origin: null, evidence_ref: null, at: "2026-12-23T00:00:00.000Z", source_key: id, seq: nodeSeq };
}

describe("ledger append-once", () => {
	test("two concurrent appends of the same record insert it once", async () => {
		const databend = fakeDatabend();
		const ledger = createGpcLedger(createDatabendClient(DATABEND, { fetch: databend.fetch }), DATABEND.database);
		const rec = record("tx-1#0");
		const [a, b] = await Promise.all([ledger.append([rec]), ledger.append([rec])]);
		expect(a.ok && b.ok).toBe(true);
		const inserted = [...(a.ok ? a.value : []), ...(b.ok ? b.value : [])];
		expect(inserted).toEqual(["tx-1#0"]);
		const inserts = databend.statements.filter((sql) => sql.startsWith("INSERT INTO") && sql.includes("'tx-1#0'"));
		expect(inserts).toHaveLength(1);
		expect(databend.rows.size).toBe(1);
	});

	test("concurrent appends of different records both land", async () => {
		const databend = fakeDatabend();
		const ledger = createGpcLedger(createDatabendClient(DATABEND, { fetch: databend.fetch }), DATABEND.database);
		const [a, b] = await Promise.all([ledger.append([record("tx-1#0", 1)]), ledger.append([record("tx-2#0", 2)])]);
		expect(a.ok && b.ok).toBe(true);
		expect(databend.rows.size).toBe(2);
	});
});

describe("ledger headsAt (GAP-T02)", () => {
	test("heads as of an instant count only the rows at or before it", async () => {
		const databend = fakeDatabend();
		const ledger = createGpcLedger(createDatabendClient(DATABEND, { fetch: databend.fetch }), DATABEND.database);
		const early = { ...record("tx-1#0", 1), at: "2026-12-23T00:00:01.000Z" };
		const late: GpcRecord = { ...record("tx-2#0", 2), at: "2026-12-23T00:00:02.000Z", to_state: "landed" };
		await ledger.append([early, late]);
		const now = await ledger.heads("g1", { ensure: false });
		expect(now.ok && now.value.get("n1")).toEqual({ node_seq: 2, state: "landed" });
		const asOf = await ledger.headsAt("g1", "2026-12-23T00:00:01.000Z", { ensure: false });
		expect(asOf.ok && asOf.value.get("n1")).toEqual({ node_seq: 1, state: "active" });
		const before = await ledger.headsAt("g1", "2026-12-22T00:00:00.000Z", { ensure: false });
		expect(before.ok && before.value.size).toBe(0);
	});
});
