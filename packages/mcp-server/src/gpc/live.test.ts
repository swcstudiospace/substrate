/** The ledger's SQL and the flow's subjects against real stores. Each half skips unless its scratch store is named. */
import { describe, expect, test } from "bun:test";
import { createDatabendClient } from "../planes/databend.ts";
import { connectNatsPort, NatsPlane } from "../planes/nats.ts";
import { createGpcFlow } from "./flow.ts";
import { createGpcLedger } from "./ledger.ts";
import type { GpcRecord } from "./machine.ts";

const NATS = process.env.SUBSTRATE_TEST_NATS_URL?.trim();
const DATABEND = process.env.SUBSTRATE_TEST_DATABEND_URL?.trim();
const RUN = `ut-gpc-${Date.now().toString(36)}`;

function record(node: string, nodeSeq: number, to: GpcRecord["to_state"]): GpcRecord {
	return { id: `${RUN}-${node}-${nodeSeq}#0`, graph_id: `${RUN}.g/1`, node_id: node, node_seq: nodeSeq, event: "ACTIVATE", from_state: "proposed", to_state: to, origin: null, evidence_ref: null, at: "2026-12-23T00:00:00.000Z", source_key: `${RUN}-${nodeSeq}`, seq: nodeSeq };
}

(NATS ? describe : describe.skip)("continuum flow on a live broker", () => {
	test("publishes once per record on a subject per node, and reads each node's head back", async () => {
		const port = await connectNatsPort({ servers: NATS as string, deadlineMs: 5_000 });
		const plane = new NatsPlane({ mode: "enforce", port, deadlineMs: 2_000 });
		const flow = createGpcFlow(() => plane);
		const records = [record("a.b", 1, "active"), record("a.b", 2, "gated"), record("a", 1, "active")];
		expect(await flow.publish(records)).toEqual({ ok: true, value: undefined });
		expect(await flow.publish([records[0] as GpcRecord])).toEqual({ ok: true, value: undefined });
		expect(await flow.head(`${RUN}.g/1`, "a.b")).toEqual({ ok: true, value: { node_seq: 2, state: "gated" } });
		expect(await flow.head(`${RUN}.g/1`, "a")).toEqual({ ok: true, value: { node_seq: 1, state: "active" } });
		expect(await flow.head(`${RUN}.g/1`, "never")).toEqual({ ok: true, value: null });
		await port.close();
	}, 30_000);
});

(DATABEND ? describe : describe.skip)("continuum ledger on a live Databend", () => {
	test("appends each record once and reads the heads, then drops its own database", async () => {
		const database = `gpc_ut_${Date.now().toString(36)}`;
		const client = createDatabendClient({ url: DATABEND as string, user: process.env.SUBSTRATE_TEST_DATABEND_USER ?? "", password: process.env.SUBSTRATE_TEST_DATABEND_PASSWORD ?? "", database, timeoutMs: 30_000 });
		const ledger = createGpcLedger(client, database);
		try {
			const records = [record("n'1", 1, "active"), record("n'1", 2, "held"), record("n2", 1, "active")];
			expect(await ledger.append(records)).toEqual({ ok: true, value: records.map((r) => r.id) });
			expect(await ledger.append([...records, record("n2", 2, "landed")])).toEqual({ ok: true, value: [`${RUN}-n2-2#0`] });
			const heads = await ledger.heads(`${RUN}.g/1`);
			expect(heads.ok && [...heads.value].sort()).toEqual([["n'1", { node_seq: 2, state: "held" }], ["n2", { node_seq: 2, state: "landed" }]]);
		} finally {
			expect(/^[A-Za-z_][A-Za-z0-9_]*$/.test(database)).toBe(true);
			expect((await client.query(`DROP DATABASE IF EXISTS "${database}"`, 30_000)).ok).toBe(true);
		}
	}, 120_000);

	test("a raced duplicate append adds nothing to the heads, and seq 0 legacy rows order by at, source_key, id", async () => {
		const database = `gpc_ut_${Date.now().toString(36)}r`;
		const client = createDatabendClient({ url: DATABEND as string, user: process.env.SUBSTRATE_TEST_DATABEND_USER ?? "", password: process.env.SUBSTRATE_TEST_DATABEND_PASSWORD ?? "", database, timeoutMs: 30_000 });
		const ledger = createGpcLedger(client, database);
		try {
			const base = record("legacy", 1, "active");
			const legacy: GpcRecord[] = [
				{ ...base, id: `${RUN}-legacy-1#0`, seq: 0, at: "2026-12-23T00:00:00.000Z", source_key: `${RUN}-a`, to_state: "active" },
				{ ...base, id: `${RUN}-legacy-2#0`, seq: 0, at: "2026-12-23T00:00:00.000Z", source_key: `${RUN}-b`, to_state: "held" },
				{ ...base, id: `${RUN}-legacy-3#0`, seq: 1, at: "2026-12-22T00:00:00.000Z", source_key: `${RUN}-a`, to_state: "landed" },
			];
			expect((await ledger.append(legacy)).ok).toBe(true);
			const raced = record("raced", 1, "active");
			const both = await Promise.all([ledger.append([raced]), ledger.append([raced])]);
			expect(both.every((answer) => answer.ok)).toBe(true);
			const heads = await ledger.heads(`${RUN}.g/1`);
			expect(heads.ok && [...heads.value].sort()).toEqual([["legacy", { node_seq: 3, state: "landed" }], ["raced", { node_seq: 1, state: "active" }]]);
		} finally {
			expect(/^[A-Za-z_][A-Za-z0-9_]*$/.test(database)).toBe(true);
			expect((await client.query(`DROP DATABASE IF EXISTS "${database}"`, 30_000)).ok).toBe(true);
		}
	}, 120_000);
});
