/**
 * The ledger's announcement outbox (G1, G2, G3) at the service seam, over the in-memory outbox store: every stored event (single, batch) is announced once under its kind's subject
 * with its id only, a failing outbox never fails an emit, and the sweep announces the stored events that bypassed the feed.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { PlaneGaugeReading } from "@substrate/observability";
import { FabricOutbox, MemoryFabricStore } from "./fabric-outbox.ts";
import type { CursorPosition, GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";
import type { SubstrateEvent } from "./types.ts";

class SweepLedger extends FakeLedger {
	async eventIdsAfter(cursor: CursorPosition, limit: number): Promise<CursorPosition[]> {
		return this.events
			.map((event) => ({ id: event.id, ingestedAt: Date.parse(event.ts) }))
			.filter((position) => position.ingestedAt > cursor.ingestedAt || (position.ingestedAt === cursor.ingestedAt && position.id > cursor.id))
			.sort((a, b) => a.ingestedAt - b.ingestedAt || (a.id < b.id ? -1 : 1))
			.slice(0, limit);
	}
	async eventsByIds(positions: ReadonlyArray<string | { id: string }>): Promise<Array<Record<string, unknown>>> {
		const ids = new Set(positions.map((position) => (typeof position === "string" ? position : position.id)));
		return this.events.filter((event) => ids.has(event.id)).map((event) => ({ ...event, ts: Date.parse(event.ts), payload: undefined }));
	}
	async insertEvents(events: readonly SubstrateEvent[]): Promise<{ ingestMissing: string[] }> {
		this.events.push(...events);
		return { ingestMissing: [] };
	}
}

function world(extra: Record<string, string> = { SUBSTRATE_EVENT_OUTBOX: "on", SUBSTRATE_EVENT_BATCH: "on" }, outbox: FabricOutbox | null = new FabricOutbox(new MemoryFabricStore())) {
	const ledger = new SweepLedger();
	const substrate = new Substrate(loadConfig(extra), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null }, fabricOutbox: outbox } as never);
	return { substrate, ledger, outbox };
}

const note = (summary: string, kind: "note" | "warning" = "note", session = "s-one-0001") => ({ surface: "omp" as const, kind, summary, session_id: session, payload: {} });
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function published(outbox: FabricOutbox) {
	const seen: Array<{ subject: string; payload: unknown; msgId: string }> = [];
	await outbox.drainOnce({ publish: async (subject, payload, msgId) => void seen.push({ subject, payload, msgId }), deadlineMs: 1000 });
	return seen;
}

describe("the outbox gauges (XFD-42)", () => {
	test("the reading carries the pending and the dead-lettered counts of a wired outbox", async () => {
		const store = new MemoryFabricStore();
		const wired = new FabricOutbox(store);
		const { substrate } = world({}, wired);
		await wired.transaction((tx) => wired.enqueue(tx, { dedupeKey: "a", subject: "fabric.test", payload: {} }));
		await wired.transaction(async (tx) => {
			for (const dedupeKey of ["b", "c"]) await store.writeDeadLetter(tx, { consumer: "worker", dedupeKey, attempts: 5, error: "boom", failedAt: 1 });
		});
		const reading = await (substrate as unknown as { planeGaugeReading(): Promise<PlaneGaugeReading> }).planeGaugeReading();
		expect(reading).toMatchObject({ outboxDepth: 1, dlqDepth: 2 });
	});
});

describe("the feed", () => {
	test("a stored event is announced under its kind's subject with its id, kind and time only, and a repeat is queued once", async () => {
		const { substrate, outbox } = world();
		const stored = await substrate.emit(note("deployed"));
		await substrate.emit(note("careful", "warning"));
		await settle();
		const seen = await published(outbox as FabricOutbox);
		expect(seen.map((message) => message.subject).sort()).toEqual(["fabric.ledger.event.note", "fabric.ledger.event.warning"]);
		const message = seen.find((candidate) => candidate.subject === "fabric.ledger.event.note");
		expect(message).toMatchObject({ msgId: `evt:${stored.event.id}`, payload: { v: 1, id: stored.event.id, kind: "note", ts: stored.event.ts } });
		expect(JSON.stringify(message?.payload)).not.toContain("deployed");
		expect(substrate.eventOutboxStats()).toMatchObject({ enqueued: 2, duplicate: 0, failed: 0, enabled: true, wired: true });
	});

	test("every event of a batch is announced", async () => {
		const { substrate, outbox } = world();
		await substrate.emitBatch([note("a"), note("b"), note("c", "warning", "s-two-0002")], "batch-key-0001");
		await settle();
		expect(await published(outbox as FabricOutbox)).toHaveLength(3);
	});

	test("off announces nothing, and an outbox that cannot take the row costs the announcement and never the emit", async () => {
		const off = world({});
		await off.substrate.emit(note("x"));
		await settle();
		expect(await published(off.outbox as FabricOutbox)).toHaveLength(0);
		expect(off.substrate.eventOutboxStats().enqueued).toBe(0);
		const broken = new FabricOutbox({ ...new MemoryFabricStore(), transaction: async () => { throw new Error("outbox down"); } } as never);
		const down = world({ SUBSTRATE_EVENT_OUTBOX: "on" }, broken);
		const result = await down.substrate.emit(note("still stored"));
		await settle();
		expect(result.stored).toBe(true);
		expect(down.substrate.eventOutboxStats()).toMatchObject({ failed: 1, last_error: expect.stringContaining("outbox down") });
	});

	test("on with no outbox wired reports unwired and does nothing", async () => {
		const { substrate } = world({ SUBSTRATE_EVENT_OUTBOX: "on" }, null);
		await substrate.emit(note("x"));
		expect(substrate.eventOutboxStats()).toMatchObject({ enabled: true, wired: false, enqueued: 0 });
		expect(await substrate.reconcileEventOutbox()).toMatchObject({ ok: false, error: expect.stringContaining("off or not wired") });
	});
});

describe("the sweep (bypass detector)", () => {
	test("an event that reached the ledger without being announced is found and announced once, and a second sweep finds nothing", async () => {
		const { substrate, ledger, outbox } = world();
		const announced = await substrate.emit(note("announced through the feed"));
		await settle();
		// A write that bypassed the feed: straight into the ledger.
		const bypass = { ...announced.event, id: `evt_${"b".repeat(32)}`, summary: "bypassed", hash: "f".repeat(64), ts: new Date(Date.now() + 5).toISOString() } as SubstrateEvent;
		await ledger.insertEvent(bypass);
		const first = await substrate.reconcileEventOutbox();
		expect(first).toMatchObject({ ok: true, missing: 1, repaired: 1, failed: 0 });
		expect(first.examined).toBeGreaterThanOrEqual(2);
		expect(await substrate.reconcileEventOutbox()).toMatchObject({ ok: true, missing: 0, repaired: 0 });
		const seen = await published(outbox as FabricOutbox);
		expect(seen.map((message) => message.msgId).sort()).toEqual([`evt:${announced.event.id}`, `evt:${bypass.id}`].sort());
	});

	test("a failing outbox leaves the cursor where it was, so the next sweep tries the same events again", async () => {
		const { substrate, ledger } = world({ SUBSTRATE_EVENT_OUTBOX: "on" }, new FabricOutbox(new MemoryFabricStore()));
		const seed = await substrate.emit(note("seed"));
		await settle();
		await ledger.insertEvent({ ...seed.event, id: `evt_${"c".repeat(32)}`, hash: "e".repeat(64), ts: new Date(Date.now() + 5).toISOString() } as SubstrateEvent);
		const real = (substrate as unknown as { fabricOutbox: FabricOutbox }).fabricOutbox;
		const original = real.transaction.bind(real);
		real.transaction = (async () => { throw new Error("outbox down"); }) as typeof real.transaction;
		const failed = await substrate.reconcileEventOutbox();
		expect(failed).toMatchObject({ ok: false, repaired: 0 });
		expect(failed.failed).toBeGreaterThan(0);
		real.transaction = original;
		const retried = await substrate.reconcileEventOutbox();
		expect(retried).toMatchObject({ ok: true, failed: 0 });
		expect(retried.repaired).toBe(failed.missing);
	});
});
