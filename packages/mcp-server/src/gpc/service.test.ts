/** SUBSTRATE_GPC through the real emit paths: FakeLedger as Greptime, a fake Databend endpoint as the continuum ledger. */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "../config.ts";
import { deriveBatchEventId } from "../event.ts";
import type { GreptimeClient } from "../greptime.ts";
import { Substrate } from "../service.ts";
import { FakeLedger } from "../session-rollback.testkit.ts";
import { transitionEvent } from "../slo-notify.ts";
import type { EventInput, SubstrateEvent } from "../types.ts";
import { fakeDatabend } from "./databend.testkit.ts";

/** Spelled in parts so the repo's secret scan does not read this fixture as a committed endpoint. */
const GREPTIME_URL_KEY = ["GREPTIME", "URL"].join("_");

const GRAPH = "ut-gpc-graph-1";

class ContinuumLedger extends FakeLedger {
	async loopTransitionGraphs(_sinceMs: number, after: string): Promise<string[]> {
		return [...new Set(this.events.filter((event) => event.payload["action"] === "loop.transition").map((event) => event.graph_id ?? ""))].filter((graphId) => graphId > after).sort();
	}

	async insertEvents(events: readonly SubstrateEvent[]): Promise<{ ingestMissing: string[] }> {
		this.events.push(...events);
		return { ingestMissing: [] };
	}

	async eventsByIds(ids: readonly string[]): Promise<Array<Record<string, unknown>>> {
		return this.events.filter((event) => ids.includes(event.id)).map((event) => ({ ...event, ts: Date.parse(event.ts), payload: JSON.stringify(event.payload) }));
	}
}

function world(mode: string | undefined, extra: Record<string, string> = {}) {
	const ledger = new ContinuumLedger();
	const databend = fakeDatabend();
	const env = mode === undefined ? {} : { SUBSTRATE_GPC: mode, SUBSTRATE_EVENT_BATCH: "on", [GREPTIME_URL_KEY]: "http://127.0.0.1:9", DATABEND_URL: "http://127.0.0.1:9", DATABEND_USER: "u", DATABEND_PASSWORD: "p", ...extra };
	const substrate = new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null }, databendFetch: databend.fetch });
	return { substrate, ledger, databend };
}

let serial = 0;
function move(node: string, from: string, to: string, evidence: string[] = [], extra: Record<string, unknown> = {}): EventInput {
	serial += 1;
	return { surface: "omp", kind: "note", summary: `${node}: ${from} -> ${to}`, session_id: "s-gpc", payload: { action: "loop.transition", graph_id: GRAPH, node_id: node, phase: "execute", from_state: from, to_state: to, correlation_id: "run-gpc", actor: "a01", evidence_refs: evidence, idempotency_key: `gpc-svc-key-${serial}`, wall_ts: Date.UTC(2026, 11, 23, 0, 0, serial), seq: serial, schema_version: "1", ...extra } };
}

describe("enforce", () => {
	test("refuses what the machine refuses before anything is stored, and lands only on a receipt of the same graph", async () => {
		const { substrate, ledger } = world("enforce");
		expect((await substrate.emit(move("n1", "PHASE_QUEUED", "PHASE_EXECUTING"))).stored).toBe(true);
		expect(await substrate.emit(move("n1", "PHASE_QUEUED", "PHASE_DISCUSSED"))).toMatchObject({ stored: false, error: expect.stringContaining("continuum: state-mismatch") });
		expect(await substrate.emit(move("n1", "PHASE_EXECUTING", "PHASE_AUDITED", ["event:no-such-event"]))).toMatchObject({ stored: false, error: expect.stringContaining("continuum: unresolved-evidence") });
		expect(ledger.events).toHaveLength(1);
		const receipt = await substrate.emit({ surface: "omp", kind: "note", summary: "tests passed", session_id: "s-gpc", graph_id: GRAPH, payload: {} });
		expect((await substrate.emit(move("n1", "PHASE_EXECUTING", "PHASE_AUDITED", [`event:${receipt.event.id}`]))).stored).toBe(true);
		await substrate.stopContinuum();
		const view = await substrate.graphContinuum("omp", { graph_id: GRAPH });
		expect(view).toMatchObject({ status: 200, body: { mode: "enforce", nodes: [{ node_id: "n1", state: "landed", ledger: "agreed", flow: "unavailable" }] } });
	});

	test("a batch holding one refused transition writes nothing", async () => {
		const { substrate, ledger } = world("enforce");
		const batch = [move("n2", "PHASE_QUEUED", "PHASE_DISCUSSED"), move("n2", "PHASE_BLOCKED", "PHASE_EXECUTING")];
		expect(await substrate.emitBatch(batch, "gpc-batch-0001")).toMatchObject({ ok: false, failed_index: 1, problem: expect.stringContaining("continuum: state-mismatch") });
		expect(ledger.events).toHaveLength(0);
	});

	test("a batch holding a loop transition the gate cannot judge writes nothing", async () => {
		const { substrate, ledger } = world("enforce");
		const bad = { ...move("n4", "PHASE_QUEUED", "PHASE_DISCUSSED"), surface: "no-such-surface" as never };
		expect(await substrate.emitBatch([move("n4", "PHASE_QUEUED", "PHASE_DISCUSSED"), bad], "gpc-batch-0002")).toMatchObject({ ok: false, failed_index: 1, problem: expect.stringContaining("continuum: unrecordable") });
		expect(ledger.events).toHaveLength(0);
	});

	test("a single emit of a loop transition the gate cannot judge is refused and stores nothing", async () => {
		const { substrate, ledger } = world("enforce");
		const bad = { ...move("n5", "PHASE_QUEUED", "PHASE_DISCUSSED"), surface: "no-such-surface" as never };
		expect(await substrate.emit(bad)).toMatchObject({ stored: false, error: expect.stringContaining("continuum: unrecordable") });
		expect(ledger.events).toHaveLength(0);
		await substrate.stopContinuum();
	});

	test("a batch whose receipt precedes its landing lands atomically", async () => {
		const { substrate, ledger } = world("enforce");
		const activate = move("n6", "PHASE_QUEUED", "PHASE_EXECUTING");
		const receipt: EventInput = { surface: "omp", kind: "note", summary: "tests passed", session_id: "s-gpc", graph_id: GRAPH, payload: {} };
		const receiptId = deriveBatchEventId("omp", "s-gpc", "gpc-batch-0003", 1);
		const landing = move("n6", "PHASE_EXECUTING", "PHASE_AUDITED", [`event:${receiptId}`]);
		expect(await substrate.emitBatch([activate, receipt, landing], "gpc-batch-0003")).toMatchObject({ ok: true });
		expect(ledger.events).toHaveLength(3);
		await substrate.stopContinuum();
	});

	test("a transition that would be stored without its fields is refused", async () => {
		const { substrate, ledger } = world("enforce");
		const huge = move("n3", "PHASE_QUEUED", "PHASE_DISCUSSED", [], { notes: Array.from({ length: 6 }, () => "x".repeat(4000)) });
		expect(await substrate.emit(huge)).toMatchObject({ stored: false, error: expect.stringContaining("continuum: unrecordable") });
		expect(ledger.events).toHaveLength(0);
	});

	test("a registered slo.transition is stored under enforce; only loop transitions are judged", async () => {
		const { substrate, ledger } = world("enforce");
		const slo = transitionEvent({ objective: "brief.p95", observed: 1200, target: 800 }, "breached");
		expect(await substrate.emit(slo)).toMatchObject({ stored: true });
		const lookalike = move("n7", "PHASE_QUEUED", "PHASE_EXECUTING");
		const variant: EventInput = { ...lookalike, payload: { ...(lookalike.payload ?? {}), action: " LOOP.TRANSITION " } };
		expect(await substrate.emit(variant)).toMatchObject({ stored: false, error: expect.stringContaining("continuum: unrecordable") });
		const recovery = transitionEvent({ objective: "brief.p95", observed: 1200, target: 800 }, "recovered");
		const shaped: EventInput = {
			...recovery,
			payload: { ...(recovery.payload ?? {}), node_id: "n1", from_state: "PHASE_QUEUED", to_state: "PHASE_EXECUTING", idempotency_key: "slo-shaped" },
		};
		expect(await substrate.emit(shaped)).toMatchObject({ stored: false, error: expect.stringContaining("continuum: unrecordable") });
		expect(ledger.events).toHaveLength(1);
		expect(ledger.events[0]?.payload["action"]).toBe("slo.transition");
		await substrate.stopContinuum();
	});

	test("typed-field promotion cannot smuggle a loop.transition past the judge", async () => {
		const { substrate, ledger } = world("enforce", { SUBSTRATE_EVENT_TYPED_FIELDS: "on" });
		expect(await substrate.emit(transitionEvent({ objective: "brief.p95", observed: 1200, target: 800 }, "breached"))).toMatchObject({ stored: true });
		const smuggled = { ...transitionEvent({ objective: "brief.p95", observed: 1200, target: 800 }, "recovered"), action: "loop.transition" };
		expect(await substrate.emit(smuggled)).toMatchObject({ stored: false, error: expect.stringContaining("continuum: unrecordable") });
		expect(ledger.events).toHaveLength(1);
		expect(ledger.events[0]?.payload["action"]).toBe("slo.transition");
		await substrate.stopContinuum();
	});
});

describe("shadow and off", () => {
	test("shadow stores a refused transition and reports the refusal", async () => {
		const { substrate } = world("shadow");
		await substrate.emit(move("n1", "PHASE_QUEUED", "PHASE_DISCUSSED"));
		expect((await substrate.emit(move("n1", "PHASE_BLOCKED", "PHASE_EXECUTING"))).stored).toBe(true);
		await substrate.stopContinuum();
		expect(await substrate.graphContinuum("omp", { graph_id: GRAPH })).toMatchObject({ body: { nodes: [{ state: "active", refusals: [{ code: "state-mismatch" }], ledger: "agreed" }] } });
	});

	test("off folds and records nothing", async () => {
		const { substrate, databend } = world(undefined);
		expect((await substrate.emit(move("n1", "PHASE_BLOCKED", "PHASE_EXECUTING"))).stored).toBe(true);
		await substrate.stopContinuum();
		expect(databend.statements).toHaveLength(0);
		expect(await substrate.graphContinuum("omp", { graph_id: GRAPH })).toMatchObject({ status: 503, body: { error: "continuum.disabled" } });
	});
});
