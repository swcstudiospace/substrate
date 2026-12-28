import { describe, expect, test } from "bun:test";
import { EXPORT_CLAIM_TIMEOUT_MS, EXPORT_MAX_ATTEMPTS } from "./export.ts";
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
