/**
 * Redaction at the gate (G13, SPE-52830) through the emit path: off changes nothing, shadow stores and notes a defect, enforce refuses with rule names
 * only and notes a defect, internal emits are never gated, and a batch is refused whole. The defect note never carries the secret.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { EVENT_GATE_ACTION } from "./event-gate.ts";
import type { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";
import type { SubstrateEvent } from "./types.ts";

const SECRET = `ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2)}`;

class BatchLedger extends FakeLedger {
	statements = 0;
	async insertEvents(events: readonly SubstrateEvent[]): Promise<{ ingestMissing: string[] }> {
		this.statements += 1;
		this.events.push(...events);
		return { ingestMissing: [] };
	}
	async eventsByIds(): Promise<Array<Record<string, unknown>>> {
		return [];
	}
}

function world(mode: string | undefined) {
	const ledger = new BatchLedger();
	const env: Record<string, string> = { SUBSTRATE_EVENT_BATCH: "on", ...(mode === undefined ? {} : { SUBSTRATE_EVENT_GATE: mode }) };
	return { substrate: new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } }), ledger };
}

const dirty = { surface: "omp" as const, kind: "note" as const, summary: `deployed with ${SECRET}`, session_id: "s-one-0001", payload: {} };
const clean = { surface: "omp" as const, kind: "note" as const, summary: "deployed", session_id: "s-one-0001", payload: {} };
const everything = (ledger: BatchLedger) => JSON.stringify(ledger.events);

describe("emit", () => {
	test("off: a secret is redacted at ingest as before, nothing is refused and no defect is written", async () => {
		const { substrate, ledger } = world(undefined);
		const result = await substrate.emit(dirty, { gate: true });
		expect(result.stored).toBe(true);
		expect(ledger.byAction(EVENT_GATE_ACTION)).toHaveLength(0);
		expect(everything(ledger)).not.toContain(SECRET);
	});

	test("shadow: the event is stored (redacted) and one defect note records the rules", async () => {
		const { substrate, ledger } = world("shadow");
		const result = await substrate.emit(dirty, { gate: true });
		expect(result.stored).toBe(true);
		const defects = ledger.byAction(EVENT_GATE_ACTION);
		expect(defects).toHaveLength(1);
		expect(defects[0]?.payload).toMatchObject({ mode: "shadow", outcome: "stored", event_surface: "omp", event_session_id: "s-one-0001" });
		const rules = defects[0]?.payload["rules"];
		expect(Array.isArray(rules) && rules.length > 0).toBe(true);
		expect(everything(ledger)).not.toContain(SECRET);
	});

	test("enforce: the emit is refused with rule names, nothing of the event is stored, and the defect note has no secret", async () => {
		const { substrate, ledger } = world("enforce");
		const result = await substrate.emit(dirty, { gate: true });
		expect(result.stored).toBe(false);
		expect(result.error).toContain("event-gate.secret-findings");
		expect(result.error).not.toContain(SECRET);
		expect(ledger.events).toHaveLength(1);
		expect(ledger.events[0]?.payload).toMatchObject({ action: EVENT_GATE_ACTION, outcome: "refused", mode: "enforce" });
		expect(ledger.events[0]?.session_id).toBe("event-gate:omp");
		expect(everything(ledger)).not.toContain(SECRET);
	});

	test("enforce: a clean event is stored with no defect, and an internal emit (no gate option) is never gated", async () => {
		const { substrate, ledger } = world("enforce");
		expect((await substrate.emit(clean, { gate: true })).stored).toBe(true);
		expect((await substrate.emit(dirty)).stored).toBe(true);
		expect(ledger.byAction(EVENT_GATE_ACTION)).toHaveLength(0);
		expect(ledger.events).toHaveLength(2);
	});
});

describe("batch", () => {
	test("enforce: one dirty event refuses the whole batch naming its index; the other events are not written", async () => {
		const { substrate, ledger } = world("enforce");
		const result = await substrate.emitBatch([clean, dirty, clean], "batch-key-0001");
		expect(result).toMatchObject({ ok: false, error: "event-batch.refused", failed_index: 1 });
		expect(ledger.statements).toBe(0);
		expect(ledger.events.every((event) => event.payload["action"] === EVENT_GATE_ACTION)).toBe(true);
		expect(everything(ledger)).not.toContain(SECRET);
	});

	test("shadow: the batch lands and each finding is noted", async () => {
		const { substrate, ledger } = world("shadow");
		expect(await substrate.emitBatch([clean, dirty], "batch-key-0001")).toMatchObject({ ok: true });
		expect(ledger.byAction(EVENT_GATE_ACTION)).toHaveLength(1);
		expect(ledger.statements).toBe(1);
	});
});
