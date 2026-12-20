/**
 * Aggregate leases (G15, SPE-52832) at the service seam: acquire/renew/release/status over the lease chain, one winner among racers, expiry, and the writer gate in shadow and enforce.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const OMP = { surface: "omp", isOperator: false } as const;
const MUSE = { surface: "muse", isOperator: false } as const;
const AGG = "s-agg-00001";

function make(mode: string) {
	const ledger = new FakeLedger();
	const substrate = new Substrate(loadConfig({ SUBSTRATE_AGGREGATE_LEASE: mode }), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}
const write = (substrate: Substrate, surface: "omp" | "muse", summary = "work") => substrate.emit({ surface, kind: "note", summary, session_id: AGG, payload: {} }, { gate: true });
const violations = (ledger: FakeLedger) => ledger.events.filter((event) => event.session_id?.startsWith("aggregate-lease-violation:") === true);

describe("aggregate_lease", () => {
	test("off is refused typed; an unauthenticated caller, a bad action and a lease-chain aggregate are refused", async () => {
		expect((await make("off").substrate.aggregateLeaseReply(OMP, { action: "status", aggregate: AGG })).body).toMatchObject({ error: "aggregate-lease.disabled" });
		const { substrate } = make("shadow");
		expect((await substrate.aggregateLeaseReply({ surface: null, isOperator: false }, { action: "acquire", aggregate: AGG })).status).toBe(401);
		expect((await substrate.aggregateLeaseReply(OMP, { action: "steal", aggregate: AGG })).status).toBe(400);
		expect((await substrate.aggregateLeaseReply(OMP, { action: "acquire", aggregate: "aggregate-lease:s-x" })).status).toBe(400);
		expect((await substrate.aggregateLeaseReply(OMP, { action: "acquire", aggregate: AGG, ttl_s: 5 })).status).toBe(400);
	});

	test("acquire takes it at epoch 1; another surface is 409 with the holder; the holder renews and a stranger cannot renew or release", async () => {
		const { substrate } = make("shadow");
		const got = await substrate.aggregateLeaseReply(OMP, { action: "acquire", aggregate: AGG, ttl_s: 60 });
		expect(got).toMatchObject({ status: 200, body: { ok: true, holder: "omp", epoch: 1, live: true } });
		expect(await substrate.aggregateLeaseReply(MUSE, { action: "acquire", aggregate: AGG })).toMatchObject({ status: 409, body: { error: "aggregate-lease.held", holder: "omp", epoch: 1 } });
		expect((await substrate.aggregateLeaseReply(MUSE, { action: "renew", aggregate: AGG })).status).toBe(409);
		expect((await substrate.aggregateLeaseReply(MUSE, { action: "release", aggregate: AGG })).status).toBe(409);
		expect(await substrate.aggregateLeaseReply(OMP, { action: "renew", aggregate: AGG, ttl_s: 120 })).toMatchObject({ status: 200, body: { holder: "omp", epoch: 1 } });
		expect((await substrate.aggregateLeaseReply(MUSE, { action: "status", aggregate: AGG })).body).toMatchObject({ holder: "omp", live: true });
	});

	test("release frees it; the next surface takes it at epoch 2; releasing again is a deduplicated no-op", async () => {
		const { substrate } = make("shadow");
		await substrate.aggregateLeaseReply(OMP, { action: "acquire", aggregate: AGG });
		expect((await substrate.aggregateLeaseReply(OMP, { action: "release", aggregate: AGG })).body).toMatchObject({ holder: null, live: false });
		expect((await substrate.aggregateLeaseReply(OMP, { action: "release", aggregate: AGG })).body).toMatchObject({ deduplicated: true });
		expect((await substrate.aggregateLeaseReply(MUSE, { action: "acquire", aggregate: AGG })).body).toMatchObject({ holder: "muse", epoch: 2 });
	});

	test("two surfaces racing for one aggregate: exactly one wins", async () => {
		const { substrate } = make("shadow");
		const [a, b] = await Promise.all([substrate.aggregateLeaseReply(OMP, { action: "acquire", aggregate: AGG }), substrate.aggregateLeaseReply(MUSE, { action: "acquire", aggregate: AGG })]);
		expect([a.status, b.status].sort()).toEqual([200, 409]);
	});

	test("an expired lease is not live: another surface takes it at the next epoch", async () => {
		const { substrate, ledger } = make("enforce");
		const old = new Date(Date.now() - 600_000).toISOString();
		await ledger.insertEvent({ id: "old1", ts: old, surface: "omp", kind: "note", summary: "x", session_id: `aggregate-lease:${AGG}`, payload: { action: "aggregate.lease.acquire", aggregate: AGG, ttl_s: 60 }, prev: null, hash: "h1" } as never);
		expect((await substrate.aggregateLeaseReply(MUSE, { action: "status", aggregate: AGG })).body).toMatchObject({ holder: null, live: false, epoch: 1 });
		expect((await substrate.aggregateLeaseReply(MUSE, { action: "acquire", aggregate: AGG })).body).toMatchObject({ holder: "muse", epoch: 2 });
	});
});

describe("the writer gate", () => {
	test("off or no lease: every surface writes freely", async () => {
		const { substrate } = make("enforce");
		expect((await write(substrate, "muse")).stored).toBe(true);
	});

	test("shadow stores a foreign write and notes it once a minute per aggregate and writer, with no content", async () => {
		const { substrate, ledger } = make("shadow");
		await substrate.aggregateLeaseReply(OMP, { action: "acquire", aggregate: AGG });
		expect((await write(substrate, "muse", "TOP-SECRET-SUMMARY")).stored).toBe(true);
		expect((await write(substrate, "muse")).stored).toBe(true);
		expect(violations(ledger)).toHaveLength(1);
		expect(violations(ledger)[0]?.payload).toMatchObject({ action: "aggregate.lease.violation", mode: "shadow", outcome: "stored", holder: "omp", writer_surface: "muse", aggregate: AGG });
		expect(JSON.stringify(violations(ledger)[0]?.payload)).not.toContain("TOP-SECRET");
	});

	test("enforce refuses a foreign write with nothing stored while the holder still writes; release lets the other in", async () => {
		const { substrate, ledger } = make("enforce");
		await substrate.aggregateLeaseReply(OMP, { action: "acquire", aggregate: AGG });
		const refused = await write(substrate, "muse");
		expect(refused.stored).toBe(false);
		expect(refused.error).toContain("aggregate-lease.held: omp holds the writer lease");
		expect(ledger.events.filter((event) => event.session_id === AGG && event.surface === "muse")).toHaveLength(0);
		expect((await write(substrate, "omp")).stored).toBe(true);
		await substrate.aggregateLeaseReply(OMP, { action: "release", aggregate: AGG });
		expect((await write(substrate, "muse")).stored).toBe(true);
	});

	test("a batch with one foreign write to a leased session is refused whole; internal emits are not gated", async () => {
		const ledger = new FakeLedger();
		const substrate = new Substrate(loadConfig({ SUBSTRATE_AGGREGATE_LEASE: "enforce", SUBSTRATE_EVENT_BATCH: "on" }), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		await substrate.aggregateLeaseReply(OMP, { action: "acquire", aggregate: AGG });
		const result = await substrate.emitBatch([{ surface: "muse", kind: "note", summary: "a", session_id: "s-free-0001", payload: {} }, { surface: "muse", kind: "note", summary: "b", session_id: AGG, payload: {} }], "batch-key-0001");
		expect(result).toMatchObject({ ok: false, error: "event-batch.refused", failed_index: 1 });
		expect(ledger.events.filter((event) => event.session_id === "s-free-0001")).toHaveLength(0);
		expect((await substrate.emit({ surface: "muse", kind: "note", summary: "internal", session_id: AGG, payload: {} })).stored).toBe(true);
	});
});
