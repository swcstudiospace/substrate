/**
 * Durable consumer checkpoints (G7, SPE-52824) at the service seam: a registered consumer records how far it has read, resumes from the record after a restart, never
 * moves backwards on its own word, and is replayed only by an operator's governed reset, recorded with who and why.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { CONSUMER_CHECKPOINT_ACTION, CONSUMER_RESET_ACTION } from "./consumer-checkpoint.ts";
import type { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const REGISTRY = JSON.stringify({ "graph:search": { kind: "programme", owner: "hermes" } });
const GRANTS = JSON.stringify([{ scope: "graph:search", grantee: "omp", access: "read", granted_by: "hermes", granted_at: "2026-12-20T00:00:00.000Z" }]);
const OMP = { surface: "omp", isOperator: false } as const;
const MUSE = { surface: "muse", isOperator: false } as const;
const OPERATOR = { surface: "claude-code", isOperator: true } as const;
const at = (second: number, id: string) => `2026-12-20T00:00:0${second}.000Z|${id}`;

async function world() {
	const ledger = new FakeLedger();
	const env = { SUBSTRATE_CONSUMERS: "on", SUBSTRATE_MEMORY_SCOPE_REGISTRY: REGISTRY, SUBSTRATE_MEMORY_SCOPE_GRANTS: GRANTS };
	const substrate = new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	await substrate.registerConsumer(OMP, { name: "indexer", programme: "search", purpose: "indexes notes for search" });
	return { substrate, ledger };
}

describe("checkpoint and resume", () => {
	test("a consumer that is not registered, or is retired, cannot checkpoint; a bad cursor is refused", async () => {
		const { substrate, ledger } = await world();
		expect((await substrate.checkpointConsumer(OMP, { name: "stranger", cursor: at(1, "evt_aa") })).body).toMatchObject({ error: "consumers.not-registered" });
		expect((await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: "nope" })).status).toBe(400);
		expect((await substrate.checkpointConsumer({ surface: null }, { name: "indexer", cursor: at(1, "evt_aa") })).status).toBe(401);
		await substrate.retireConsumer(OMP, { name: "indexer" });
		expect((await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: at(1, "evt_aa") })).body).toMatchObject({ error: "consumers.not-registered" });
		expect(ledger.byAction(CONSUMER_CHECKPOINT_ACTION)).toHaveLength(0);
	});

	test("the position moves forward on the consumer's word, a repeat writes nothing, and a step back is refused", async () => {
		const { substrate, ledger } = await world();
		expect((await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: at(2, "evt_bb") })).body).toMatchObject({ ok: true, deduplicated: false });
		expect((await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: at(2, "evt_bb") })).body).toMatchObject({ ok: true, deduplicated: true });
		expect((await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: at(4, "evt_dd") })).body).toMatchObject({ ok: true, deduplicated: false });
		const back = await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: at(3, "evt_cc") });
		expect(back).toMatchObject({ status: 409, body: { error: "consumers.checkpoint-regression", position: at(4, "evt_dd") } });
		expect(ledger.byAction(CONSUMER_CHECKPOINT_ACTION)).toHaveLength(2);
		expect(ledger.byAction(CONSUMER_CHECKPOINT_ACTION)[0]?.session_id).toBe("consumer-checkpoint:omp:indexer");
	});

	test("resume is a lookup: nothing yet reads from the start, then the recorded cursor, with the query to continue it", async () => {
		const { substrate } = await world();
		expect((await substrate.resumeConsumer(OMP, { name: "indexer" })).body).toMatchObject({ ok: true, cursor: null, kind: "none", resume_with: { after: null, order: "asc" } });
		await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: at(2, "evt_bb") });
		expect((await substrate.resumeConsumer(OMP, { name: "indexer" })).body).toMatchObject({ cursor: at(2, "evt_bb"), kind: "checkpoint", checkpoints: 1, resume_with: { after: at(2, "evt_bb"), order: "asc" } });
	});

	test("another surface and an unknown consumer get the same not-found; an operator can read any consumer's position", async () => {
		const { substrate } = await world();
		expect(await substrate.resumeConsumer(MUSE, { name: "indexer", surface: "omp" })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect(await substrate.resumeConsumer(OMP, { name: "nothing" })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect((await substrate.resumeConsumer(OPERATOR, { name: "indexer", surface: "omp" })).status).toBe(200);
	});

	test("a ledger that cannot answer is 503, never a position of null", async () => {
		const { substrate, ledger } = await world();
		await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: at(2, "evt_bb") });
		ledger.failQuery = "ledger down";
		expect((await substrate.resumeConsumer(OMP, { name: "indexer" })).status).toBe(503);
		expect((await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: at(3, "evt_cc") })).status).toBe(503);
		ledger.failQuery = null;
	});
});

describe("governed reset", () => {
	test("only an operator, with a reason and a registered consumer; the reset is recorded and the consumer resumes from it, then moves on", async () => {
		const { substrate, ledger } = await world();
		await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: at(4, "evt_dd") });
		const ask = (caller: { surface: "omp" | "claude-code" | "muse"; isOperator: boolean }, over: Record<string, unknown> = {}) => substrate.resetConsumer(caller, { surface: "omp", name: "indexer", to_cursor: at(1, "evt_aa"), reason: "replay after the parser fix", ...over });
		expect((await ask(OMP)).body).toMatchObject({ error: "operator-required" });
		expect((await ask(OPERATOR, { reason: "short" })).status).toBe(400);
		expect((await ask(OPERATOR, { to_cursor: "garbage" })).status).toBe(400);
		expect((await ask(OPERATOR, { name: "nothing" })).status).toBe(404);
		expect(ledger.byAction(CONSUMER_RESET_ACTION)).toHaveLength(0);
		expect((await ask(OPERATOR)).body).toMatchObject({ ok: true, reset_by: "claude-code", to_cursor: at(1, "evt_aa") });
		expect((await substrate.resumeConsumer(OMP, { name: "indexer" })).body).toMatchObject({ cursor: at(1, "evt_aa"), kind: "reset", resets: 1, reset: { by: "claude-code", reason: "replay after the parser fix" } });
		expect((await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: at(2, "evt_bb") })).body).toMatchObject({ ok: true, deduplicated: false });
		expect(ledger.byAction(CONSUMER_RESET_ACTION)[0]).toMatchObject({ surface: "claude-code", session_id: "consumer-checkpoint:omp:indexer" });
	});

	test("a reset to null is the start", async () => {
		const { substrate } = await world();
		await substrate.checkpointConsumer(OMP, { name: "indexer", cursor: at(4, "evt_dd") });
		await substrate.resetConsumer(OPERATOR, { surface: "omp", name: "indexer", to_cursor: null, reason: "rebuild the whole index" });
		expect((await substrate.resumeConsumer(OMP, { name: "indexer" })).body).toMatchObject({ cursor: null, kind: "reset", resume_with: { after: null } });
	});
});
