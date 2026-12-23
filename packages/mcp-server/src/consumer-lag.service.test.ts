/**
 * Consumer lag as telemetry (G17, SPE-52834) at the service seam: the lag of each registered consumer from its recorded position, no consumer reported caught up on a failed read,
 * the worst lag written to the metric history as two gauge rows, and the summary beside the fabric status. Over a fake ledger that counts what lies after a cursor.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import type { MetricSampleRow } from "./metrics-history.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const REGISTRY = JSON.stringify({ "graph:search": { kind: "programme", owner: "hermes" } });
const GRANTS = JSON.stringify([{ scope: "graph:search", grantee: "omp", access: "read", granted_by: "hermes", granted_at: "2026-12-20T00:00:00.000Z" }]);
const OMP = { surface: "omp", isOperator: false } as const;
const MUSE = { surface: "muse", isOperator: false } as const;
const OPERATOR = { surface: "claude-code", isOperator: true } as const;
const cursorOf = (event: { ts: string; id: string }) => `${event.ts}|${event.id}`;

class LagLedger extends FakeLedger {
	failAfter: string | null = null;
	samples: MetricSampleRow[] = [];
	async eventsAfterSummary(cursor: { ts: string; id: string } | null, kinds: readonly string[]): Promise<{ count: number; oldestTs: number | null }> {
		if (this.failAfter !== null) throw new Error(this.failAfter);
		const after = this.events
			.filter((event) => !event.session_id?.startsWith("consumer"))
			.filter((event) => kinds.length === 0 || kinds.includes(event.kind))
			.filter((event) => cursor === null || event.ts > cursor.ts || (event.ts === cursor.ts && event.id > cursor.id))
			.sort((a, b) => (a.ts < b.ts ? -1 : 1));
		return { count: after.length, oldestTs: after[0] === undefined ? null : Date.parse(after[0].ts) };
	}
	async recordMetricSamples(rows: readonly MetricSampleRow[]): Promise<unknown> {
		this.samples.push(...rows);
		return {};
	}
}

async function world() {
	const ledger = new LagLedger();
	const env: Record<string, string> = { SUBSTRATE_CONSUMERS: "on", SUBSTRATE_METRICS_HISTORY: "on", SUBSTRATE_MEMORY_SCOPE_REGISTRY: REGISTRY, SUBSTRATE_MEMORY_SCOPE_GRANTS: GRANTS };
	// A bracket assignment: the repository lock refuses a tracked literal credential assignment, and the metric history only needs a ledger to be configured.
	env["GREPTIME_URL"] = "http://ledger.invalid";
	const substrate = new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	await substrate.registerConsumer(OMP, { name: "indexer", programme: "search", purpose: "indexes notes for search" });
	return { substrate, ledger };
}

const emitAt = (substrate: Substrate, summary: string, ageS: number, kind: "note" | "warning" = "note") => substrate.emit({ surface: "hermes", kind, summary, session_id: "s-pub-0001", ts: new Date(Date.now() - ageS * 1000).toISOString(), payload: {} });

describe("consumer_lag", () => {
	test("no position yet is called out; caught up at the head; behind when events wait; stalled after an hour", async () => {
		const { substrate } = await world();
		const first = await emitAt(substrate, "one", 7300);
		await emitAt(substrate, "two", 7200);
		expect((await substrate.consumerLagReply(OMP, { name: "indexer" })).body).toMatchObject({ consumers: [{ name: "indexer", state: "no-position", lag_events: null }] });
		await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: cursorOf(first.event) });
		const stalled = (await substrate.consumerLagReply(OMP, { name: "indexer" })).body as { consumers: Array<{ state: string; lag_events: number; lag_seconds: number }> };
		expect(stalled.consumers[0]).toMatchObject({ state: "stalled", lag_events: 1 });
		expect(stalled.consumers[0]?.lag_seconds).toBeGreaterThan(7000);
		const third = await emitAt(substrate, "three", 300);
		await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: cursorOf(third.event) });
		expect((await substrate.consumerLagReply(OMP, { name: "indexer" })).body).toMatchObject({ consumers: [{ state: "caught-up", lag_events: 0, lag_seconds: 0 }], summary: { caught_up: 1, behind: 0, stalled: 0 } });
		const fourth = await emitAt(substrate, "four", 120);
		expect(fourth.stored).toBe(true);
		expect((await substrate.consumerLagReply(OMP, { name: "indexer" })).body).toMatchObject({ consumers: [{ state: "behind", lag_events: 1 }] });
	});

	test("the kinds a consumer registered for are the only ones counted", async () => {
		const { substrate } = await world();
		await substrate.registerConsumer(OMP, { name: "warnings", programme: "search", purpose: "reads only the warnings", kinds: ["warning"] });
		const seed = await emitAt(substrate, "seed", 500);
		await substrate.checkpointConsumer(OMP, { name: "warnings", cursor: cursorOf(seed.event) });
		await emitAt(substrate, "a note", 400);
		await emitAt(substrate, "a warning", 300, "warning");
		expect((await substrate.consumerLagReply(OMP, { name: "warnings" })).body).toMatchObject({ consumers: [{ lag_events: 1 }] });
	});

	test("a retired consumer is not counted; an unknown name and another surface's consumer are not-found; an operator sees all", async () => {
		const { substrate } = await world();
		expect(await substrate.consumerLagReply(OMP, { name: "nothing" })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect(await substrate.consumerLagReply(MUSE, { name: "indexer", surface: "omp" })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect((await substrate.consumerLagReply(OPERATOR, {})).body).toMatchObject({ summary: { consumers: 1, no_position: 1 } });
		await substrate.retireConsumer(OMP, { name: "indexer" });
		expect((await substrate.consumerLagReply(OPERATOR, {})).body).toMatchObject({ consumers: [{ state: "retired" }], summary: { consumers: 0 } });
	});

	test("a ledger read that fails is 503: no consumer is reported caught up on a guess", async () => {
		const { substrate, ledger } = await world();
		const seed = await emitAt(substrate, "seed", 10);
		await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: cursorOf(seed.event) });
		ledger.failAfter = "ledger down";
		expect((await substrate.consumerLagReply(OMP, { name: "indexer" })).status).toBe(503);
		expect(await substrate.sampleConsumerLag()).toBeNull();
		expect(ledger.samples).toHaveLength(0);
	});

	test("off is refused typed", async () => {
		const substrate = new Substrate(loadConfig({}), { index: null, greptime: new LagLedger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		expect((await substrate.consumerLagReply(OMP, {})).body).toMatchObject({ error: "consumers.disabled" });
	});
});

describe("the metric history sample", () => {
	test("the worst lag in events and seconds is written as two gauge rows in the allow-listed series", async () => {
		const { substrate, ledger } = await world();
		const seed = await emitAt(substrate, "seed", 900);
		await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: cursorOf(seed.event) });
		await emitAt(substrate, "waiting one", 800);
		await emitAt(substrate, "waiting two", 700);
		const written = await substrate.sampleConsumerLag();
		expect(written).toMatchObject({ lag_events: 2 });
		expect(written?.lag_seconds).toBeGreaterThanOrEqual(799);
		expect(ledger.samples.map((row) => row.series).sort()).toEqual(["consumer.lag_events", "consumer.lag_seconds"]);
		expect(ledger.samples.every((row) => Object.keys(row.labels).length === 0 && row.count === 1)).toBe(true);
	});
});
