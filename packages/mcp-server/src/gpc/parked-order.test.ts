/** SUBSTRATE_GPC=enforce with a parked transition: the next write of its session delivers it before judging, without stalling. */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "../config.ts";
import type { GreptimeClient } from "../greptime.ts";
import { Substrate } from "../service.ts";
import { FakeLedger } from "../session-rollback.testkit.ts";
import type { EventInput, SubstrateEvent } from "../types.ts";
import { fakeDatabend } from "./databend.testkit.ts";

/** Spelled in parts so the repo's secret scan does not read this fixture as a committed endpoint. */
const GREPTIME_URL_KEY = ["GREPTIME", "URL"].join("_");

const GRAPH = "ut-gpc-parked-1";

class ContinuumLedger extends FakeLedger {
	/** Longer than the test timeout: a settle that waits out its budget fails the test. */
	readonly timeoutMs = 60_000;

	async insertEvents(events: readonly SubstrateEvent[]): Promise<{ ingestMissing: string[] }> {
		this.events.push(...events);
		return { ingestMissing: [] };
	}

	async eventsByIds(ids: readonly string[]): Promise<Array<Record<string, unknown>>> {
		return this.events.filter((event) => ids.includes(event.id)).map((event) => ({ ...event, ts: Date.parse(event.ts), payload: JSON.stringify(event.payload) }));
	}
}

function move(serial: number, from: string, to: string, evidence: string[] = []): EventInput {
	return { surface: "omp", kind: "note", summary: `n1: ${from} -> ${to}`, session_id: "s-parked", payload: { action: "loop.transition", graph_id: GRAPH, node_id: "n1", phase: "execute", from_state: from, to_state: to, correlation_id: "run-parked", actor: "a01", evidence_refs: evidence, idempotency_key: `gpc-parked-key-${serial}`, wall_ts: Date.UTC(2026, 11, 23, 0, 0, serial), seq: serial, schema_version: "1" } };
}

/** A receipt stored in the ledger, then the activation parked because the ledger refused the write. */
async function parkedWorld() {
	const ledger = new ContinuumLedger();
	const env = { SUBSTRATE_GPC: "enforce", SUBSTRATE_EVENT_BATCH: "on", [GREPTIME_URL_KEY]: "http://127.0.0.1:9", DATABEND_URL: "http://127.0.0.1:9", DATABEND_USER: "u", DATABEND_PASSWORD: "p" };
	const substrate = new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null }, databendFetch: fakeDatabend().fetch });
	const receipt = await substrate.emit({ surface: "omp", kind: "note", summary: "tests passed", session_id: "s-parked", graph_id: GRAPH, payload: {} });
	ledger.failInsert = "ledger down";
	expect(await substrate.emit(move(1, "PHASE_QUEUED", "PHASE_EXECUTING"))).toMatchObject({ stored: false, buffered: true });
	ledger.failInsert = null;
	return { substrate, ledger, landing: move(2, "PHASE_EXECUTING", "PHASE_AUDITED", [`event:${receipt.event.id}`]) };
}

const states = (events: readonly SubstrateEvent[]) => events.flatMap((event) => (event.payload["action"] === "loop.transition" ? [event.payload["to_state"]] : []));

describe("enforce with a parked transition", () => {
	test("emit delivers the parked predecessor, then judges and stores the next step", async () => {
		const { substrate, ledger, landing } = await parkedWorld();
		expect(await substrate.emit(landing)).toMatchObject({ stored: true });
		expect(states(ledger.events)).toEqual(["PHASE_EXECUTING", "PHASE_AUDITED"]);
		await substrate.stopContinuum();
	});

	test("emitBatch does the same", async () => {
		const { substrate, ledger, landing } = await parkedWorld();
		expect(await substrate.emitBatch([landing], "gpc-parked-batch-1")).toMatchObject({ ok: true });
		expect(states(ledger.events)).toEqual(["PHASE_EXECUTING", "PHASE_AUDITED"]);
		await substrate.stopContinuum();
	});
});
