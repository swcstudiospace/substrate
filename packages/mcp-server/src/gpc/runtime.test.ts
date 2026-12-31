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
	const langfuse = { ok: true };
	const boot = () => new GpcRuntime({
		mode,
		history: async () => ({ transitions: [...history], truncated: false }),
		receiptEvents: async (ids) => ids.filter((id) => receipts.has(id)).map((id) => ({ id, graph_id: "g1", action: null })),
		ledger: createGpcLedger(createDatabendClient(DATABEND, { fetch: databend.fetch }), DATABEND.database),
		recentGraphs: async (after) => (history.length > 0 && after < "g1" ? ["g1"] : []),
		flow: flow.flow,
		exportSpans: async (batch) => {
			if (langfuse.ok) spans.push(...batch);
			return { ok: langfuse.ok };
		},
		log: (line) => logs.push(line),
		alert: (graph, node, store) => alerts.push(`${graph}/${node}:${store}`),
	});
	const runtime = boot();
	const store = async (transition: GpcTransition) => {
		history.push(transition);
		runtime.noteStored("g1");
		await runtime.idle();
	};
	return { runtime, boot, history, receipts, databend, flow, spans, langfuse, logs, alerts, store };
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

describe("repair", () => {
	test("superseding a contradicted node makes the ledger agree again without rewriting a row", async () => {
		const w = world("shadow");
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		const [first] = w.databend.rows.values();
		if (first === undefined) throw new Error("nothing was recorded");
		w.databend.rows.set("stray#0", { ...first, to_state: "held", source_key: "stray" });
		expect((await w.runtime.report("g1")).nodes[0]).toMatchObject({ ledger: "diverged", ledger_head: { node_seq: w.databend.rows.size } });
		const before = w.databend.rows.size;
		expect(await w.runtime.appendHistory("g1", "n1", "supersede")).toEqual({ ok: true });
		expect((await w.runtime.report("g1")).nodes[0]?.ledger).toBe("agreed");
		expect(w.databend.rows.size).toBeGreaterThan(before);
		await w.store(t(2, "PHASE_EXECUTING", "PHASE_BLOCKED"));
		expect((await w.runtime.report("g1")).nodes[0]?.ledger).toBe("agreed");
	});
});

describe("recording", () => {
	// The MERGE-era contract ("answers only the ids it inserted itself", d4d3a399b on the PR #509 branch)
	// did not survive the merge with PR #531's SELECT-then-INSERT ledger, whose documented guarantee is
	// per-instance serialization (see ledger.ts). This test now pins the surviving semantics: a racing
	// peer does not fail the append, and a later append of an already-stored record answers [].
	test("an append that races a peer still stores its records, and a repeat append answers none", async () => {
		const databend = fakeDatabend();
		const record = (id: string): GpcRecord => ({ id, graph_id: "g1", node_id: "n1", node_seq: 1, event: "ACTIVATE", from_state: "proposed", to_state: "active", origin: null, evidence_ref: null, at: "2026-12-23T00:00:00.000Z", source_key: id, seq: 1 });
		const peer = createGpcLedger(createDatabendClient(DATABEND, { fetch: databend.fetch }), DATABEND.database, () => new Date("2026-12-23T00:00:01.000Z"));
		// The peer stores the first record between this ledger's SELECT and its INSERT.
		const racing = async (url: string | URL | Request, init?: RequestInit) => {
			if (String(init?.body).includes("INSERT INTO")) await peer.append([record("a#0")]);
			return databend.fetch(url, init);
		};
		const ledger = createGpcLedger(createDatabendClient(DATABEND, { fetch: racing }), DATABEND.database, () => new Date("2026-12-23T00:00:02.000Z"));
		expect(await ledger.append([record("a#0"), record("b#0")])).toEqual({ ok: true, value: ["a#0", "b#0"] });
		expect(await ledger.append([record("a#0")])).toEqual({ ok: true, value: [] });
	});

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

	test("a flow that lost a node's messages is republished by the next sync, never by a report", async () => {
		const w = world("shadow");
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		w.flow.forget();
		const publishedBefore = w.flow.published.length;
		expect((await w.runtime.report("g1")).nodes).toMatchObject([{ flow: "lagging", ledger: "agreed" }]);
		await w.runtime.idle();
		expect(w.flow.published.length).toBe(publishedBefore);
		w.runtime.noteStored("g1");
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
		expect([...w.databend.rows.keys()]).toEqual(expect.arrayContaining([`${rework.key}#0`, `${rework.key}#1`, `${rework.key}#2`]));
		expect(w.flow.published.map((record) => record.id)).toEqual(expect.arrayContaining([`${rework.key}#0`, `${rework.key}#2`]));
		// The BLOCK attempt left as attempt 1 before the rework arrived, and a span is never re-exported; only the new HOLD attempt follows.
		expect(w.spans.map((span) => [span.attributes["gpc.attempt"], span.attributes["gpc.ended_by"]])).toEqual([
			[1, "BLOCK"],
			[1, "HOLD"],
		]);
		expect((await w.runtime.report("g1")).agreement).toBe("agreed");
		const published = w.flow.published.length;
		const spans = w.spans.length;
		w.runtime.noteStored("g1");
		await w.runtime.idle();
		expect(w.flow.published.length).toBe(published);
		expect(w.spans.length).toBe(spans);
		expect((await w.runtime.report("g1")).agreement).toBe("agreed");
	});

	test("a restarted runtime records a graph its predecessor never did, and republishes nothing the flow already holds", async () => {
		const w = world("shadow");
		w.databend.state.down = true;
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		w.databend.state.down = false;
		const restarted = w.boot();
		restarted.start();
		await restarted.idle();
		expect((await restarted.report("g1")).agreement).toBe("agreed");
		const published = w.flow.published.length;
		const again = w.boot();
		again.start();
		await again.idle();
		expect(w.flow.published.length).toBe(published);
		restarted.stop();
		again.stop();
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

	test("an export answered ok:false is counted and offered again on the next sync", async () => {
		const w = world("shadow");
		w.langfuse.ok = false;
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		await w.store(t(2, "PHASE_EXECUTING", "PHASE_BLOCKED"));
		expect(w.runtime.stats().export_failed).toBe(1);
		w.langfuse.ok = true;
		w.runtime.noteStored("g1");
		await w.runtime.idle();
		expect(w.spans.map((span) => span.attributes["gpc.ended_by"])).toEqual(["BLOCK"]);
		expect(w.runtime.stats().export_failed).toBe(1);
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

describe("as-of report (GAP-T02)", () => {
	test("report with `at` folds only the transitions at or before the instant, and reads the ledger as of it too", async () => {
		const w = world("shadow");
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		await w.store(t(2, "PHASE_EXECUTING", "PHASE_BLOCKED"));
		await w.store(t(3, "PHASE_BLOCKED", "PHASE_EXECUTING"));
		await w.store(t(4, "PHASE_EXECUTING", "human_needed"));

		const present = await w.runtime.report("g1");
		expect(present.as_of).toBeUndefined();
		expect(present.nodes[0]).toMatchObject({ state: "gated", node_seq: 4, ledger: "agreed", flow: "agreed" });

		const asOf = await w.runtime.report("g1", "2026-12-23T00:00:02.000Z");
		expect(asOf.as_of).toBe("2026-12-23T00:00:02.000Z");
		expect(asOf.nodes[0]).toMatchObject({ state: "held", node_seq: 2, ledger: "agreed", flow: "unavailable" });
		expect(asOf.agreement).toBe("unavailable");

		const beforeAll = await w.runtime.report("g1", "2026-12-22T00:00:00.000Z");
		expect(beforeAll.nodes).toEqual([]);
	});
});

describe("windowReport (GAP-T04)", () => {
	test("refusals are counted by code inside the window of their transition, and agreement rides along", async () => {
		const w = world();
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		// An unresolved landing at second 2: the fold refuses it (unresolved-evidence).
		await w.store(t(2, "PHASE_EXECUTING", "PHASE_AUDITED", ["event:evt-missing"]));
		w.receipts.add("evt-proof-0001");
		await w.store(t(3, "PHASE_EXECUTING", "PHASE_AUDITED", ["event:evt-proof-0001"]));

		const full = await w.runtime.windowReport("g1");
		expect(full.refusals.total).toBe(1);
		expect(full.refusals.by_code).toEqual({ "unresolved-evidence": 1 });
		expect(full.refusals.by_node).toEqual([{ node_id: "n1", total: 1, by_code: { "unresolved-evidence": 1 } }]);
		expect(full.refusals.unattributed).toBe(0);
		expect(full.transitions_in_window).toBe(3);
		expect(full.window).toEqual({ since: null, until: null });
		expect(full.nodes).toEqual([{ node_id: "n1", state: "landed", ledger: expect.any(String), flow: expect.any(String), agreement: expect.any(String) }]);
		expect(full.nodes_by_agreement[full.agreement]).toBeGreaterThanOrEqual(0);

		// A window starting after the refused transition holds none of it.
		const after = await w.runtime.windowReport("g1", { since: "2026-12-23T00:00:03.000Z" });
		expect(after.refusals.total).toBe(0);
		expect(after.refusals.by_code).toEqual({});
		expect(after.transitions_in_window).toBe(1);

		// A window ending at the refused transition holds exactly it.
		const upto = await w.runtime.windowReport("g1", { until: "2026-12-23T00:00:02.000Z" });
		expect(upto.refusals.total).toBe(1);
		expect(upto.transitions_in_window).toBe(2);
	});

	test("stored history refusals carry no transition time and are counted apart, never windowed", async () => {
		const databend = fakeDatabend();
		const runtime = new GpcRuntime({
			mode: "shadow",
			history: async () => ({ transitions: [], truncated: false, refusals: [{ code: "illegal-transition", key: "judge-1", node_id: "n1", from_state: "PHASE_QUEUED", to_state: "PHASE_AUDITED", detail: "refused at the door" }] }),
			recentGraphs: async () => [],
			receiptEvents: async () => [],
			ledger: createGpcLedger(createDatabendClient(DATABEND, { fetch: databend.fetch }), DATABEND.database),
			flow: null,
			exportSpans: async () => ({ ok: true }),
			log: () => {},
			alert: () => {},
		});
		const report = await runtime.windowReport("g1", { since: "2020-01-01T00:00:00.000Z", until: "2999-01-01T00:00:00.000Z" });
		expect(report.refusals.total).toBe(0);
		expect(report.refusals.unattributed).toBe(1);
	});
});

describe("attributeEvent (GAP-T05)", () => {
	test("the node whose transition cites the event as a resolving receipt, with its folded state", async () => {
		const w = world();
		w.receipts.add("evt-proof-0001");
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		await w.store(t(2, "PHASE_EXECUTING", "PHASE_AUDITED", ["event:evt-proof-0001"]));
		expect(await w.runtime.attributeEvent("g1", "evt-proof-0001")).toEqual({ node_id: "n1", state: "landed", via: "evidence" });
	});

	test("an uncited event, and a citation whose receipt does not resolve, attribute nothing", async () => {
		const w = world();
		await w.store(t(1, "PHASE_QUEUED", "PHASE_EXECUTING"));
		await w.store(t(2, "PHASE_EXECUTING", "PHASE_AUDITED", ["event:evt-missing"]));
		expect(await w.runtime.attributeEvent("g1", "evt-missing")).toBeNull();
		expect(await w.runtime.attributeEvent("g1", "evt-never-cited")).toBeNull();
	});
});
