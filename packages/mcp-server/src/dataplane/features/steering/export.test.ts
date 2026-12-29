import { describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { IndexStore } from "../../../index-store.ts";
import { testHarness } from "../../engine/testing.ts";
import { EXPORT_CLAIM_TIMEOUT_MS, EXPORT_MAX_ATTEMPTS, EXPORT_MODULES } from "./export.ts";
import { ok, operator, world } from "./testkit.ts";

const HASH = "a".repeat(64);
const KEY = `7:${HASH}`;
const row = { request_id: 7, payload_hash: HASH, kind: "directive" };

describe("CF-STEERING-05", () => {
	test("Given an exporter crash after commit, when replayed, then no duplicate row appears.", async () => {
		const w = world();
		ok(await w.harness.create(operator, "CF-STEERING-05", row));
		ok(await w.harness.act(operator, "CF-STEERING-05", KEY, "claim", { claim_id: "c1" }));
		ok(await w.harness.act(operator, "CF-STEERING-05", KEY, "commit", { payload_hash: HASH }));
		const again = await w.harness.create(operator, "CF-STEERING-05", row);
		const commit = await w.harness.act(operator, "CF-STEERING-05", KEY, "commit", { payload_hash: HASH });
		expect(again).toMatchObject({ ok: true, replayed: true });
		expect(commit).toMatchObject({ ok: true, replayed: true });
		expect(await w.harness.features.list("CF-STEERING-05")).toHaveLength(1);
	});

	test("Given five failures, then the row is failed and listed, never discarded.", async () => {
		const w = world();
		ok(await w.harness.create(operator, "CF-STEERING-05", row));
		for (let attempt = 1; attempt <= EXPORT_MAX_ATTEMPTS; attempt += 1) {
			ok(await w.harness.act(operator, "CF-STEERING-05", KEY, "claim", { claim_id: `c${attempt}` }));
			w.advance(EXPORT_CLAIM_TIMEOUT_MS);
			await w.harness.sweep();
		}
		const failed = await w.harness.query(operator, "CF-STEERING-05", "failed");
		expect(failed).toMatchObject({ ok: true, result: [{ requestId: 7, state: "failed", attempts: 5 }] });
	});
});

describe("CDP-163-03 live_facts", () => {
	test("a fact that cannot be written leaves the row claimed, not done", async () => {
		const down = (() => Promise.reject(new Error("the database is down"))) as unknown as SQL;
		const harness = testHarness(EXPORT_MODULES, { sql: down });
		ok(await harness.create(operator, "CF-STEERING-05", row));
		ok(await harness.act(operator, "CF-STEERING-05", KEY, "claim", { claim_id: "c1" }));
		expect(await harness.act(operator, "CF-STEERING-05", KEY, "commit", { payload_hash: HASH })).toMatchObject({ ok: false, code: "dataplane.unavailable" });
		expect((await harness.features.get("CF-STEERING-05", KEY))?.state).toBe("dispatched");
	});

	const url = process.env.SUBSTRATE_TEST_PG_URL;
	test.skipIf(!url)("Given an exporter crash after insert, when it retries, then no duplicate row exists.", async () => {
		const index = new IndexStore(url as string, { migrationOptIns: { dataplane: true } });
		const sql = new SQL(url as string);
		const requestId = Date.now() * 100 + (process.pid % 100);
		const input = { request_id: requestId, payload_hash: HASH, kind: "dispatch", dispatch: { dispatchId: "d1", sessionId: "s1", surface: "omp", state: "completed", outcomeRef: "ledger://events/e1", outcomeHash: `sha256:${HASH}` } };
		const key = `${requestId}:${HASH}`;
		const at = new Date("2026-12-01T00:00:00.000Z");
		/** One attempt over its own store: the second stands for the retry of a move that was lost after the insert. */
		const attempt = async () => {
			const harness = testHarness(EXPORT_MODULES, { sql, now: () => at });
			ok(await harness.create(operator, "CF-STEERING-05", input));
			ok(await harness.act(operator, "CF-STEERING-05", key, "claim", { claim_id: "c1" }));
			ok(await harness.act(operator, "CF-STEERING-05", key, "commit", { payload_hash: HASH }));
		};
		try {
			await index.migrate();
			await attempt();
			await attempt();
			const rows = (await sql`select kind, at, payload->>'dispatchId' as dispatch from live_facts where request_id = ${requestId}`) as { kind: string; at: Date; dispatch: string }[];
			expect(rows.map((found) => [found.kind, new Date(found.at).toISOString(), found.dispatch])).toEqual([["dispatch", at.toISOString(), "d1"]]);
		} finally {
			await sql`delete from live_facts where request_id = ${requestId}`.catch(() => undefined);
			await sql.close();
			await index.close();
		}
	});
});
