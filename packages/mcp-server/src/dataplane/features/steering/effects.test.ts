import { describe, expect, test } from "bun:test";
import type { EffectData } from "./effects.ts";
import { ok, operator, sid, world } from "./testkit.ts";

const A = sid("a");

describe("CF-STEERING-08", () => {
	test("Given a redirect acknowledged applied and unchanged behaviour, then the verdict is contradicted.", async () => {
		const w = world();
		w.session(A);
		await w.queue("r1", A, "redirect");
		w.ledger.push(w.receipt(A, "edit", { path: "src/a.ts" }, "edit src/a.ts"));
		w.advance(1000);
		await w.answer("r1", A);
		w.advance(1000);
		w.ledger.push(w.receipt(A, "edit", { path: "src/a.ts" }, "edit src/a.ts"));
		ok(await w.harness.create(operator, "CF-STEERING-08", { directive_id: "r1" }));
		await w.harness.sweep();
		expect((await w.harness.features.get("CF-STEERING-08", "r1:3600"))?.state).toBe("contradicted");
	});

	test("another surface's edit under the session id changes no verdict", async () => {
		const w = world();
		w.session(A);
		await w.queue("p1", A, "pause");
		await w.answer("p1", A);
		w.advance(1000);
		w.ledger.push(w.receipt(A, "edit", { path: "src/a.ts" }, "edit src/a.ts", 0, "cursor"));
		ok(await w.harness.create(operator, "CF-STEERING-08", { directive_id: "p1" }));
		await w.harness.sweep();
		expect((await w.harness.features.get("CF-STEERING-08", "p1:3600"))?.state).toBe("claimed");
	});

	test("Given late receipts, then the verdict is revised and both versions are kept.", async () => {
		const w = world();
		w.session(A);
		await w.queue("p1", A, "pause");
		await w.answer("p1", A);
		ok(await w.harness.create(operator, "CF-STEERING-08", { directive_id: "p1" }));
		w.sessions.delete(A);
		await w.harness.sweep();
		expect((await w.harness.features.get("CF-STEERING-08", "p1:3600"))?.state).toBe("unverifiable");
		await w.harness.observe(w.receipt(A, "read", { path: "src/a.ts" }, "read src/a.ts", 500));
		const record = await w.harness.features.get<EffectData>("CF-STEERING-08", "p1:3600");
		expect(record?.state).toBe("corroborated");
		expect(record?.data.versions.map((version) => version.verdict)).toEqual(["unverifiable", "corroborated"]);
	});
});
