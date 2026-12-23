/** The runtime over the real Databend client and ledger (against a fake endpoint), a fake flow and a list of transitions. */
import type { SpanRecord } from "@substrate/observability";
import { describe, expect, test } from "bun:test";
import { createDatabendClient } from "../planes/databend.ts";
import { fakeDatabend } from "./databend.testkit.ts";
import type { GpcFlow } from "./flow.ts";
import { createGpcLedger, type GpcHead } from "./ledger.ts";
import type { GpcRecord, GpcTransition } from "./machine.ts";
import { GpcRuntime } from "./runtime.ts";

const DATABEND = { url: "http://127.0.0.1:9", user: "u", password: "p", database: "gpc_ut", timeoutMs: 1_000 };

let serial = 0;
function t(seq: number, from: string, to: string, evidence: string[] = [], node = "n1"): GpcTransition {
	serial += 1;
	return { key: `idem-rt-${serial}`, graph_id: "g1", node_id: node, from_state: from, to_state: to, actor: "a01", evidence_refs: evidence, wall_ts: new Date(Date.UTC(2026, 11, 23, 0, 0, seq)).toISOString(), seq };
}

function fakeFlow() {
	const published: GpcRecord[] = [];
	const heads = new Map<string, GpcHead>();
	const state = { down: false };
	const forget = () => heads.clear();
	const flow: GpcFlow = {
		publish: async (records) => {
			if (state.down) return { ok: false, reason: "breaker-open" };
			for (const record of records) {
				published.push(record);
				heads.set(record.node_id, { node_seq: record.node_seq, state: record.to_state });
			}
			return { ok: true, value: undefined };
		},
		head: async (_graph, node) => (state.down ? { ok: false, reason: "timeout" } : { ok: true, value: heads.get(node) ?? null }),
	};
	return { flow, published, state, forget };
}

function world(mode: "shadow" | "enforce" = "enforce") {
	const history: GpcTransition[] = [];
	const receipts = new Set<string>();
	const databend = fakeDatabend();
	const flow = fakeFlow();
	const spans: SpanRecord[] = [];
	const logs: string[] = [];
	const alerts: string[] = [];
	const runtime = new GpcRuntime({
		mode,
		history: async () => ({ transitions: [...history], truncated: false }),
		receiptEvents: async (ids) => ids.filter((id) => receipts.has(id)).map((id) => ({ id, graph_id: "g1", action: null })),
		ledger: createGpcLedger(createDatabendClient(DATABEND, { fetch: databend.fetch }), DATABEND.database),
		flow: flow.flow,
		exportSpans: async (batch) => {
			spans.push(...batch);
		},
		log: (line) => logs.push(line),
		alert: (graph, node, store) => alerts.push(`${graph}/${node}:${store}`),
	});
	const store = async (transition: GpcTransition) => {
		history.push(transition);
		runtime.noteStored("g1");
		await runtime.idle();
	};
	return { runtime, history, receipts, databend, flow, spans, logs, alerts, store };
}

describe("enforce", () => {
	test("an illegal transition and an unresolved landing are refused; the receipt makes the landing pass; a replay is accepted", async () => {
		const w = world();
		await w.store(t(1, "PHASE_QUEUED", "PHASE_DISCUSSED"));
		expect(await w.runtime.refusal("g1", [t(2, "PHASE_BLOCKED", "PHASE_EXECUTING")])).toMatchObject({ code: "state-mismatch" });
		const landing = t(3, "PHASE_MERGED", "PHASE_AUDITED", ["event:evt-proof-0001"]);
		expect(await w.runtime.refusal("g1", [landing])).toMatchObject({ code: "unresolved-evidence" });
		w.receipts.add("evt-proof-0001");
		expect(await w.runtime.refusal("g1", [landing])).toBeNull();
		expect(await w.runtime.refusal("g1", [w.history[0] as GpcTransition])).toBeNull();
		expect(w.runtime.stats().refused).toBe(2);
	});

	test("a batch is refused at its first bad transition, checked in order", async () => {
		const w = world();
		const batch = [t(1, "PHASE_QUEUED", "PHASE_EXECUTING"), t(2, "PHASE_EXECUTING", "PHASE_IN_REVIEW"), t(3, "PHASE_QUEUED", "PHASE_DISCUSSED")];
		expect(await w.runtime.refusal("g1", batch)).toMatchObject({ index: 2, code: "state-mismatch" });
	});

	test("a duplicated candidate in one batch is a replay, not a second application", async () => {
		const w = world();
		const activate = t(1, "PHASE_QUEUED", "PHASE_EXECUTING");
		expect(await w.runtime.refusal("g1", [activate, activate])).toBeNull();
		const blocked = t(3, "PHASE_EXECUTING", "PHASE_BLOCKED");
		const discussing = t(2, "PHASE_QUEUED", "PHASE_EXECUTING");
		expect(await w.runtime.refusal("g1", [blocked, discussing, blocked])).toBeNull();
	});

	test("phase work stops while the continuum ledger does not answer", async () => {
		const w = world();
		w.databend.state.down = true;
		expect(await w.runtime.refusal("g1", [t(1, "PHASE_QUEUED", "PHASE_DISCUSSED")])).toMatchObject({ code: "ledger-unavailable" });
	});
});

describe("recording", () => {
	test("each edge is recorded and published once, and each ended attempt exported once", async () => {
		const w = world("shadow");
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		await w.store(t(2, "PHASE_EXECUTING", "PHASE_BLOCKED"));
		await w.store(t(3, "PHASE_BLOCKED", "PHASE_EXECUTING"));
		await w.store(t(4, "PHASE_EXECUTING", "human_needed"));
		w.runtime.noteStored("g1");
		await w.runtime.idle();
		expect([...w.databend.rows.values()].map((row) => row.node_seq).sort()).toEqual([1, 2, 3, 4]);
		expect(w.flow.published.map((record) => record.event)).toEqual(["ACTIVATE", "BLOCK", "RESUME", "GATE"]);
		expect(w.spans.map((span) => [span.attributes["gpc.attempt"], span.attributes["gpc.ended_by"]])).toEqual([[1, "BLOCK"], [2, "GATE"]]);
		expect(new Set(w.spans.map((span) => span.traceId)).size).toBe(1);
	});

	test("a flow that lost a node's messages is republished by resync, never by a report", async () => {
		const w = world("shadow");
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		w.flow.forget();
		const publishedBefore = w.flow.published.length;
		expect((await w.runtime.report("g1")).nodes).toMatchObject([{ flow: "lagging", ledger: "agreed" }]);
		await w.runtime.idle();
		expect(w.flow.published.length).toBe(publishedBefore);
		w.runtime.resync("g1");
		await w.runtime.idle();
		expect(w.flow.published.length).toBeGreaterThan(publishedBefore);
		expect((await w.runtime.report("g1")).agreement).toBe("agreed");
	});

	test("a flow lost after the publish cache was primed is republished by the next sync, without a resync", async () => {
		const w = world("shadow");
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		w.flow.forget();
		const publishedBefore = w.flow.published.length;
		w.runtime.noteStored("g1");
		await w.runtime.idle();
		expect(w.flow.published.length).toBeGreaterThan(publishedBefore);
		expect((await w.runtime.report("g1")).agreement).toBe("agreed");
	});

	test("a flow divergence arising after the cache was primed is alerted on the next sync", async () => {
		const w = world("shadow");
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		const record = w.flow.published[0];
		if (record === undefined) throw new Error("no flow record");
		expect((await w.flow.flow.publish([{ ...record, to_state: "landed" }])).ok).toBe(true);
		w.runtime.noteStored("g1");
		await w.runtime.idle();
		expect(w.alerts).toEqual(["g1/n1:flow"]);
		expect((await w.runtime.report("g1")).nodes).toMatchObject([{ node_id: "n1", flow: "diverged" }]);
	});

	test("attempts ended in a sync whose flow step fails are still exported, exactly once", async () => {
		const w = world("shadow");
		w.flow.state.down = true;
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		await w.store(t(2, "PHASE_EXECUTING", "PHASE_BLOCKED"));
		expect(w.spans).toHaveLength(1);
		w.flow.state.down = false;
		w.runtime.noteStored("g1");
		await w.runtime.idle();
		expect(w.spans.map((span) => [span.attributes["gpc.attempt"], span.attributes["gpc.ended_by"]])).toEqual([[1, "BLOCK"]]);
	});

	test("a ledger head that contradicts the history is alerted once, reported diverged and never rewritten", async () => {
		const w = world("shadow");
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		const [id, row] = [...w.databend.rows.entries()][0] ?? [];
		if (id === undefined || row === undefined) throw new Error("no ledger row");
		w.databend.rows.set(id, { ...row, to_state: "landed" });
		for (let sync = 0; sync < 2; sync++) {
			w.runtime.noteStored("g1");
			await w.runtime.idle();
		}
		expect(w.alerts).toEqual(["g1/n1:ledger"]);
		expect((await w.runtime.report("g1")).nodes).toMatchObject([{ node_id: "n1", ledger: "diverged" }]);
		expect(w.databend.rows.get(id)?.to_state).toBe("landed");
	});

	test("an out-of-order rework inserted between recorded transitions is recorded, published and exported on the next sync", async () => {
		const w = world("shadow");
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		await w.store(t(2, "PHASE_EXECUTING", "PHASE_BLOCKED"));
		await w.store(t(3, "PHASE_BLOCKED", "PHASE_EXECUTING"));
		const rework = t(1, "PHASE_IN_REVIEW", "PHASE_EXECUTING");
		await w.store(rework);
		expect([...w.databend.rows.keys()]).toEqual(expect.arrayContaining([`g1/n1/${rework.key}#0`, `g1/n1/${rework.key}#1`, `g1/n1/${rework.key}#2`]));
		expect(w.flow.published.map((record) => record.id)).toEqual(expect.arrayContaining([`g1/n1/${rework.key}#0`, `g1/n1/${rework.key}#2`]));
		const blocks = w.spans.filter((span) => span.attributes["gpc.ended_by"] === "BLOCK");
		expect(blocks).toHaveLength(2);
		expect(new Set(blocks.map((span) => span.spanId)).size).toBe(2);
		expect(w.spans.map((span) => [span.attributes["gpc.attempt"], span.attributes["gpc.ended_by"]])).toEqual(expect.arrayContaining([
			[1, "HOLD"],
			[2, "BLOCK"],
		]));
		expect((await w.runtime.report("g1")).agreement).toBe("agreed");
		const published = w.flow.published.length;
		const spans = w.spans.length;
		w.runtime.noteStored("g1");
		await w.runtime.idle();
		expect(w.flow.published.length).toBe(published);
		expect(w.spans.length).toBe(spans);
		expect((await w.runtime.report("g1")).agreement).toBe("agreed");
	});

	test("a restarted runtime does not re-export attempts already in the ledger", async () => {
		const w = world("shadow");
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		await w.store(t(2, "PHASE_EXECUTING", "PHASE_BLOCKED"));
		expect(w.spans).toHaveLength(1);
		const restartedSpans: SpanRecord[] = [];
		const restarted = new GpcRuntime({
			mode: "shadow",
			history: async () => ({ transitions: [...w.history], truncated: false }),
			receiptEvents: async (ids) => ids.filter((id) => w.receipts.has(id)).map((id) => ({ id, graph_id: "g1", action: null })),
			ledger: createGpcLedger(createDatabendClient(DATABEND, { fetch: w.databend.fetch }), DATABEND.database),
			flow: w.flow.flow,
			exportSpans: async (batch) => { restartedSpans.push(...batch); },
			log: () => {},
			alert: () => {},
		});
		restarted.noteStored("g1");
		await restarted.idle();
		expect(restartedSpans).toEqual([]);
	});

	test("idleGraph waits only for its own graph's turns", async () => {
		const w = world("shadow");
		let release!: () => void;
		const slow = w.runtime.turn("g2", () => new Promise<void>((resolve) => (release = resolve)));
		let settled = false;
		void slow.then(() => (settled = true));
		w.history.push(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		w.runtime.noteStored("g1");
		await w.runtime.idleGraph("g1");
		expect(settled).toBe(false);
		release();
		await w.runtime.idle();
	});

	test("a ledger outage leaves the graph pending, reported lagging, and the next sync records everything", async () => {
		const w = world("shadow");
		w.databend.state.down = true;
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		expect(w.runtime.stats()).toMatchObject({ sync_failed: 1, awaiting_retry: 1 });
		expect(w.logs.at(-1)).toContain("g1");
		w.databend.state.down = false;
		expect((await w.runtime.report("g1")).nodes).toMatchObject([{ node_id: "n1", state: "active", ledger: "lagging", flow: "lagging" }]);
		w.runtime.noteStored("g1");
		await w.runtime.idle();
		expect((await w.runtime.report("g1")).agreement).toBe("agreed");
		expect(w.runtime.stats().awaiting_retry).toBe(0);
	});
});

describe("round-7 regressions", () => {
	test("a cold-cache sync leaves a diverged flow head as-is instead of republishing over it", async () => {
		const w = world("shadow");
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		const record = w.flow.published[0];
		if (record === undefined) throw new Error("no flow record");
		await w.flow.flow.publish([{ ...record, to_state: "landed" }]);
		const restarted = new GpcRuntime({
			mode: "shadow",
			history: async () => ({ transitions: [...w.history], truncated: false }),
			receiptEvents: async (ids) => ids.filter((id) => w.receipts.has(id)).map((id) => ({ id, graph_id: "g1", action: null })),
			ledger: createGpcLedger(createDatabendClient(DATABEND, { fetch: w.databend.fetch }), DATABEND.database),
			flow: w.flow.flow,
			log: () => {},
			alert: (graph, node, store) => w.alerts.push(`${graph}/${node}:${store}`),
		});
		const before = w.flow.published.length;
		restarted.noteStored("g1");
		await restarted.idle();
		expect(w.flow.published.length).toBe(before);
		expect((await restarted.report("g1")).nodes).toMatchObject([{ node_id: "n1", flow: "diverged" }]);
	});

	test("an unattributable history refusal is graph-level: no phantom node and no refusal of identifiable candidates", async () => {
		const runtime = new GpcRuntime({
			mode: "enforce",
			history: async () => ({ transitions: [], truncated: false, refusals: [{ code: "unrecordable", key: "bad-1", node_id: null, from_state: "", to_state: "", detail: "unreadable" }] }),
			receiptEvents: async () => [],
			ledger: createGpcLedger(createDatabendClient(DATABEND, { fetch: fakeDatabend().fetch }), DATABEND.database),
			flow: null,
			log: () => {},
			alert: () => {},
		});
		const report = await runtime.report("g1");
		expect(report.nodes).toEqual([]);
		expect(report.graph_refusals).toMatchObject([{ code: "unrecordable", key: "bad-1" }]);
		expect(await runtime.refusal("g1", [t(1, "PHASE_QUEUED", "PHASE_EXECUTING")])).toBeNull();
	});

	test("a receipt stored after the landing citing it does not resolve that landing", async () => {
		const activate = t(1, "PHASE_QUEUED", "PHASE_EXECUTING");
		const landing = t(2, "PHASE_EXECUTING", "PHASE_AUDITED", ["event:late-proof"]);
		const make = (seq: number) => new GpcRuntime({
			mode: "enforce",
			history: async () => ({ transitions: [activate, landing], truncated: false }),
			receiptEvents: async () => [{ id: "late-proof", graph_id: "g1", action: null, seq }],
			ledger: createGpcLedger(createDatabendClient(DATABEND, { fetch: fakeDatabend().fetch }), DATABEND.database),
			flow: null,
			log: () => {},
			alert: () => {},
		});
		expect((await make(999).report("g1")).nodes).toMatchObject([{ node_id: "n1", state: "active", refusals: [{ code: "unresolved-evidence" }] }]);
		expect((await make(0).report("g1")).nodes).toMatchObject([{ node_id: "n1", state: "landed" }]);
	});
});
