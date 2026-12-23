/**
 * Deterministic event ids (G4) through the emit path: a keyed replay is recognised by one read of its id, a row written before the flag is still
 * found by its key, and the flag off leaves ids random.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

/** FakeLedger plus the point read by id that G4's replay lookup uses. */
class IdLedger extends FakeLedger {
	async eventsByIds(positions: ReadonlyArray<string | { id: string }>): Promise<Array<Record<string, unknown>>> {
		const ids = new Set(positions.map((position) => (typeof position === "string" ? position : position.id)));
		return this.events.filter((event) => ids.has(event.id)).map((event) => ({ ...event, ts: Date.parse(event.ts), payload: undefined }));
	}
}

function world(env: Record<string, string>, ledger: IdLedger = new IdLedger()) {
	const substrate = new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}

const keyed = (key: string, summary = "built") => ({ surface: "omp" as const, kind: "note" as const, summary, session_id: "s-one-0001", idempotency_key: key, payload: {} });
const ENFORCE = { SUBSTRATE_EVENT_IDEMPOTENCY: "enforce" };

describe("keyed replay", () => {
	test("on: the second emit of a key is deduplicated by its id, writes no row, and the key scan is not run", async () => {
		const { substrate, ledger } = world({ ...ENFORCE, SUBSTRATE_EVENT_ID: "deterministic" });
		let scans = 0;
		const scan = ledger.findByIdempotencyKey.bind(ledger);
		ledger.findByIdempotencyKey = async (...args: Parameters<FakeLedger["findByIdempotencyKey"]>) => {
			scans += 1;
			return scan(...args);
		};
		const first = await substrate.emit(keyed("idem-key-0001"));
		const again = await substrate.emit(keyed("idem-key-0001", "built, resent with other words"));
		expect(first.stored).toBe(true);
		expect(again).toMatchObject({ stored: true, deduplicated: true });
		expect(again.event.id).toBe(first.event.id);
		expect(ledger.events).toHaveLength(1);
		expect(scans).toBe(1);
	});

	test("on: a row written before the flag (random id) is still found by its key", async () => {
		const before = world(ENFORCE);
		const first = await before.substrate.emit(keyed("idem-key-0001"));
		const after = world({ ...ENFORCE, SUBSTRATE_EVENT_ID: "deterministic" }, before.ledger);
		const again = await after.substrate.emit(keyed("idem-key-0001"));
		expect(again).toMatchObject({ stored: true, deduplicated: true });
		expect(again.event.id).toBe(first.event.id);
		expect(before.ledger.events).toHaveLength(1);
	});

	test("a lookup by id that fails is not read as a miss: the event is not stored", async () => {
		const { substrate, ledger } = world({ ...ENFORCE, SUBSTRATE_EVENT_ID: "deterministic" });
		ledger.eventsByIds = async () => {
			throw new Error("ledger read timed out");
		};
		const result = await substrate.emit(keyed("idem-key-0001"));
		expect(result.stored).toBe(false);
		expect(result.lookupFailed).toBe(true);
		expect(ledger.events).toHaveLength(0);
	});

	test("off: ids stay random, and two keys never share one", async () => {
		const { substrate } = world(ENFORCE);
		const a = await substrate.emit(keyed("idem-key-0001"));
		const b = await substrate.emit(keyed("idem-key-0002"));
		expect(a.event.id).toMatch(/^evt_[0-9a-f]{32}$/);
		expect(a.event.id).not.toBe(b.event.id);
	});
});

describe("unkeyed", () => {
	test("on: ids are derived, chain, and the same event given the same position is the same id", async () => {
		const a = world({ SUBSTRATE_EVENT_ID: "deterministic" });
		const b = world({ SUBSTRATE_EVENT_ID: "deterministic" });
		const input = { surface: "omp" as const, kind: "note" as const, summary: "same", session_id: "s-one-0001", ts: "2026-12-20T00:00:00.000Z", payload: {} };
		const one = await a.substrate.emit(input);
		const two = await b.substrate.emit(input);
		expect(one.event.id).toBe(two.event.id);
		expect(one.event.id).toMatch(/^evt_[0-9a-f]{32}$/);
	});
});
