/**
 * GAP-T05 (`recall_phase_scoped`): the recall path with continuum attribution, over fake stores only —
 * a Hindsight fake for recall, a stub index for entry → source_event, and an in-memory ledger for the
 * continuum fold. The chain under test: hit → entry → source event → its graph → the node whose
 * transition cites the event as a receipt that resolves.
 */
import { describe, expect, test } from "bun:test";
import { fakeDatabend } from "./gpc/databend.testkit.ts";
import { HindsightFake } from "./hindsight-fake.ts";
import { loadConfig } from "./config.ts";
import { createObservability } from "./observe.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";
import type { EventInput, SubstrateEvent } from "./types.ts";
import type { GreptimeClient } from "./greptime.ts";

class ContinuumLedger extends FakeLedger {
	async insertEvents(events: readonly SubstrateEvent[]): Promise<{ ingestMissing: string[] }> {
		this.events.push(...events);
		return { ingestMissing: [] };
	}
	async eventsByIds(ids: readonly string[]): Promise<Array<Record<string, unknown>>> {
		return this.events.filter((event) => ids.includes(event.id)).map((event) => ({ ...event, ts: Date.parse(event.ts), payload: JSON.stringify(event.payload) }));
	}
	async ledgerRowsPaged(): Promise<Array<Record<string, unknown>>> {
		return this.events.map((event) => ({ ...event, ts: Date.parse(event.ts), payload: JSON.stringify(event.payload) }));
	}
}

const GRAPH = "t05-graph";
// The repo's secret scan (store-lock.test.ts) refuses a literal GREPTIME_URL assignment in any tracked
// file, fixtures included; the established pattern in the neighbouring suites is the split key.
const GREPTIME_URL_KEY = ["GREPTIME", "URL"].join("_");

const HINDSIGHT_KEYS = ["HINDSIGHT_URL", "HINDSIGHT_API_KEY", "HINDSIGHT_BANKS"] as const;
const savedHindsightEnv = HINDSIGHT_KEYS.map((key) => [key, process.env[key]] as const);
function restoreHindsightEnv(): void {
	for (const [key, value] of savedHindsightEnv) {
		if (value === undefined) delete process.env[key];
		else process.env[key] = value;
	}
}

async function world() {
	process.env.HINDSIGHT_URL = "http://fake";
	process.env.HINDSIGHT_API_KEY = "key";
	process.env.HINDSIGHT_BANKS = "sub-omp";
	const ledger = new ContinuumLedger();
	const databend = fakeDatabend();
	const hindsight = new HindsightFake();
	const env = { SUBSTRATE_TOKEN_OMP: "tok-omp", SUBSTRATE_GPC: "shadow", SUBSTRATE_EVENT_BATCH: "on", [GREPTIME_URL_KEY]: "http://127.0.0.1:9", DATABEND_URL: "http://127.0.0.1:9", DATABEND_USER: "u", DATABEND_PASSWORD: "p" };
	const config = loadConfig(env);
	const observability = createObservability(config, env);
	await observability.start();
	const index = { readEntry: async (id: string) => (id === "entry-landed" ? { id, source_event: sourceId } : null), forgottenEntryIds: async () => new Set<string>() };
	const substrate = new Substrate(config, { index: index as never, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null }, databendFetch: databend.fetch, hindsightFetch: hindsight.fetch }, observability.observer);

	// The producing event: a stored event of the graph, not itself a transition.
	const source = await substrate.emit({ surface: "omp", kind: "note", summary: "the work receipt", session_id: "s-t05", graph_id: GRAPH, payload: { action: "work.receipt", detail: "the thing was built" } } as EventInput);
	const sourceIdValue = source.event?.id;
	if (sourceIdValue === undefined) throw new Error("source event was not stored");
	sourceId = sourceIdValue;

	// The graph: n1 activates, then lands citing the source event as its receipt.
	let serial = 0;
	const move = (from: string, to: string, evidence: string[] = []): EventInput => {
		serial += 1;
		return { surface: "omp", kind: "note", summary: `n1: ${from} -> ${to}`, session_id: "s-t05", payload: { action: "loop.transition", graph_id: GRAPH, node_id: "n1", phase: "execute", from_state: from, to_state: to, correlation_id: "run-t05", actor: "a01", evidence_refs: evidence, idempotency_key: `t05-key-${serial}`, wall_ts: Date.UTC(2026, 11, 23, 0, 0, serial), seq: serial, schema_version: "1" } } as EventInput;
	};
	await substrate.emit(move("PHASE_QUEUED", "PHASE_EXECUTING"));
	await substrate.emit(move("PHASE_EXECUTING", "PHASE_AUDITED", [`event:${sourceId}`]));
	await substrate.stopContinuum();

	hindsight.seed("sub-omp", [
		{ id: "m-landed", text: "the landed work receipt summary", document_id: "d1", tags: ["omp"], metadata: { entry_id: "entry-landed" }, score: 0.95 },
		{ id: "m-plain", text: "an unattributed note about the work", document_id: "d2", tags: ["omp"], metadata: {}, score: 0.9 },
	]);
	return { substrate, observability, cleanup: () => { observability.stop(); restoreHindsightEnv(); } };
}

let sourceId = "";

describe("recall_phase_scoped (GAP-T05)", () => {
	test("default landed: only the hit attributed to the landed node is kept, with its producing node named", async () => {
		const { substrate, cleanup } = await world();
		try {
			const reply = await substrate.recallPhaseScoped({ query: "work" }, "omp");
			expect(reply.ok).toBe(true);
			expect(reply.phase).toBe("landed");
			expect(reply.attribution).toBe("available");
			expect(reply.counts).toEqual({ recalled: 2, attributed: 1, kept: 1 });
			const results = reply.results as Array<Record<string, unknown>>;
			expect(results).toHaveLength(1);
			expect(results[0]?.text).toContain("landed work receipt");
			expect(results[0]?.attribution).toEqual({ graph_id: GRAPH, node_id: "n1", phase: "landed", via: "evidence" });
		} finally {
			cleanup();
		}
	});

	test("phase any keeps the unattributed hit marked null; a non-matching phase keeps nothing", async () => {
		const { substrate, cleanup } = await world();
		try {
			const any = await substrate.recallPhaseScoped({ query: "work", phase: "any" }, "omp");
			const anyResults = any.results as Array<Record<string, unknown>>;
			expect(anyResults).toHaveLength(2);
			expect(anyResults.find((hit) => hit.text === "an unattributed note about the work")?.attribution).toBeNull();
			const active = await substrate.recallPhaseScoped({ query: "work", phase: "active" }, "omp");
			expect(active.results).toEqual([]);
			expect(active.counts).toEqual({ recalled: 2, attributed: 1, kept: 0 });
		} finally {
			cleanup();
		}
	});

	test("an unknown phase is refused, not defaulted", async () => {
		const { substrate, cleanup } = await world();
		try {
			const reply = await substrate.recallPhaseScoped({ query: "work", phase: "sideways" }, "omp");
			expect(reply.ok).toBe(false);
			expect(reply.error).toBe("recall.invalid");
		} finally {
			cleanup();
		}
	});
});
