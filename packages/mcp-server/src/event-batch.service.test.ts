/**
 * Atomic batch emit (G16, SPE-52833) at the service seam over a fake ledger that writes a batch as one statement: all or none, chained per session,
 * idempotent as a whole by its key, and refused whole on one invalid event.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { verifyChain } from "./event.ts";
import type { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";
import type { SubstrateEvent } from "./types.ts";

class BatchLedger extends FakeLedger {
	statements = 0;
	failBatch: string | null = null;
	async insertEvents(events: readonly SubstrateEvent[]): Promise<{ ingestMissing: string[] }> {
		this.statements += 1;
		if (this.failBatch !== null) throw new Error(this.failBatch);
		this.events.push(...events);
		return { ingestMissing: [] };
	}
	async eventsByIds(positions: ReadonlyArray<string | { id: string }>): Promise<Array<Record<string, unknown>>> {
		const ids = new Set(positions.map((position) => (typeof position === "string" ? position : position.id)));
		return this.events.filter((event) => ids.has(event.id)).map((event) => ({ ...event, ts: Date.parse(event.ts), payload: undefined }));
	}
}

function world(env: Record<string, string> = { SUBSTRATE_EVENT_BATCH: "on" }, ledger: BatchLedger = new BatchLedger()) {
	const substrate = new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}

const note = (session: string | undefined, summary: string, extra: Record<string, unknown> = {}) => ({ surface: "omp" as const, kind: "note" as const, summary, ...(session === undefined ? {} : { session_id: session }), payload: {}, ...extra });
const KEY = "batch-key-0001";

describe("a batch", () => {
	test("off: refused typed and nothing written", async () => {
		const { substrate, ledger } = world({});
		expect(await substrate.emitBatch([note("s-one-0001", "a")], KEY)).toMatchObject({ ok: false, error: "event-batch.disabled" });
		expect(ledger.statements).toBe(0);
	});

	test("on: written as one statement, chained per session in order, ids and hashes returned in order", async () => {
		const { substrate, ledger } = world();
		const result = await substrate.emitBatch([note("s-one-0001", "a1"), note("s-two-0002", "b1"), note("s-one-0001", "a2"), note("s-one-0001", "a3")], KEY);
		expect(result.ok).toBe(true);
		expect(ledger.statements).toBe(1);
		expect(ledger.events).toHaveLength(4);
		if (!result.ok) return;
		expect(result.events.map((event) => event.id)).toEqual(ledger.events.map((event) => event.id));
		const one = ledger.events.filter((event) => event.session_id === "s-one-0001");
		expect(one.map((event) => event.summary)).toEqual(["a1", "a2", "a3"]);
		expect(one[1]?.prev).toBe(one[0]?.hash);
		expect(one[2]?.prev).toBe(one[1]?.hash);
		expect(one[0]?.prev).toBeNull();
		expect(verifyChain(one)).toEqual({ ok: true });
	});

	test("a batch chains onto the session's stored tip, and the next emit chains onto the batch", async () => {
		const { substrate, ledger } = world();
		await substrate.emit(note("s-one-0001", "before"));
		await substrate.emitBatch([note("s-one-0001", "x"), note("s-one-0001", "y")], KEY);
		await substrate.emit(note("s-one-0001", "after"));
		const chain = ledger.events.filter((event) => event.session_id === "s-one-0001");
		expect(chain.map((event) => event.summary)).toEqual(["before", "x", "y", "after"]);
		expect(verifyChain(chain)).toEqual({ ok: true });
	});

	test("with G5 on, the batch is numbered continuing the session", async () => {
		const { substrate, ledger } = world({ SUBSTRATE_EVENT_BATCH: "on", SUBSTRATE_EVENT_SEQ: "on" });
		await substrate.emit(note("s-one-0001", "before"));
		await substrate.emitBatch([note("s-one-0001", "x"), note("s-one-0001", "y")], KEY);
		await substrate.emit(note("s-one-0001", "after"));
		expect(ledger.events.map((event) => event.payload["_seq"])).toEqual([0, 1, 2, 3]);
	});
});

describe("idempotency and failure", () => {
	test("a replay of the same batch with the same key writes nothing and answers the original ids, hashes and times", async () => {
		const { substrate, ledger } = world();
		const batch = [note("s-one-0001", "a"), note("s-two-0002", "b")];
		const first = await substrate.emitBatch(batch, KEY);
		const again = await substrate.emitBatch(batch, KEY);
		expect(ledger.statements).toBe(1);
		expect(ledger.events).toHaveLength(2);
		expect(again).toMatchObject({ ok: true, deduplicated: true });
		expect(again.ok && first.ok && again.events).toEqual(first.ok ? first.events : []);
		const other = await substrate.emitBatch(batch, "batch-key-0002");
		expect(other).toMatchObject({ ok: true, deduplicated: false });
		expect(ledger.events).toHaveLength(4);
	});

	test("only some of a batch key's ids stored is refused for an operator and nothing is written", async () => {
		const first = world();
		await first.substrate.emitBatch([note("s-one-0001", "a"), note("s-two-0002", "b")], KEY);
		const ledger = new BatchLedger();
		ledger.events.push(first.ledger.events[0] as SubstrateEvent);
		const { substrate } = world({ SUBSTRATE_EVENT_BATCH: "on" }, ledger);
		const result = await substrate.emitBatch([note("s-one-0001", "a"), note("s-two-0002", "b")], KEY);
		expect(result).toMatchObject({ ok: false, error: "event-batch.partial" });
		expect(ledger.statements).toBe(0);
		expect(ledger.events).toHaveLength(1);
	});

	test("one invalid event refuses the whole batch with its index, before anything is sent", async () => {
		const { substrate, ledger } = world();
		const result = await substrate.emitBatch([note("s-one-0001", "ok"), note("s-one-0001", ""), note("s-one-0001", "also ok")], KEY);
		expect(result).toMatchObject({ ok: false, error: "event-batch.invalid", failed_index: 1 });
		expect(ledger.statements).toBe(0);
		expect(ledger.events).toHaveLength(0);
	});

	test("a failed write stores nothing, says the outcome is unknown, and a retry with the same key then lands", async () => {
		const { substrate, ledger } = world();
		ledger.failBatch = "ledger write timed out";
		const failed = await substrate.emitBatch([note("s-one-0001", "a"), note("s-one-0001", "b")], KEY);
		expect(failed).toMatchObject({ ok: false, error: "event-batch.unavailable" });
		expect(failed.ok === false && failed.problem).toContain("same batch_key");
		expect(ledger.events).toHaveLength(0);
		ledger.failBatch = null;
		expect(await substrate.emitBatch([note("s-one-0001", "a"), note("s-one-0001", "b")], KEY)).toMatchObject({ ok: true, deduplicated: false });
		expect(ledger.events).toHaveLength(2);
	});

	test("the size and key rules: 0 or 51 events and a short key are refused", async () => {
		const { substrate, ledger } = world();
		expect(await substrate.emitBatch([], KEY)).toMatchObject({ ok: false, error: "event-batch.invalid" });
		expect(await substrate.emitBatch(Array.from({ length: 51 }, (_, i) => note("s-one-0001", `n${i}`)), KEY)).toMatchObject({ ok: false, error: "event-batch.invalid" });
		expect(await substrate.emitBatch([note("s-one-0001", "a")], "short")).toMatchObject({ ok: false, error: "event-batch.invalid" });
		expect(ledger.statements).toBe(0);
	});

	test("session-less events batch too, and two concurrent batches on one session both land in order", async () => {
		const { substrate, ledger } = world();
		expect(await substrate.emitBatch([note(undefined, "loose a"), note(undefined, "loose b")], KEY)).toMatchObject({ ok: true });
		const [a, b] = await Promise.all([substrate.emitBatch([note("s-one-0001", "a1"), note("s-one-0001", "a2")], "batch-key-000a"), substrate.emitBatch([note("s-one-0001", "b1"), note("s-one-0001", "b2")], "batch-key-000b")]);
		expect(a.ok && b.ok).toBe(true);
		const chain = ledger.events.filter((event) => event.session_id === "s-one-0001");
		expect(chain).toHaveLength(4);
		expect(verifyChain(chain)).toEqual({ ok: true });
	});
});
