import { describe, expect, test } from "bun:test";
import { ledgerEvent, OMP, read, record, world } from "./fixtures.testkit.ts";
import { TRIGGER, triggerModule } from "./triggers.ts";

const requested = ledgerEvent("requested", 1_000, { payload: { action: "review.requested" } });
const approved = ledgerEvent("approved", 60_000, { payload: { action: "review.approved" } });

async function armed(ledger: readonly (typeof requested)[]) {
	const w = world(() => [triggerModule()], ledger);
	const created = record(await w.h.create(OMP, TRIGGER, { patternId: "review", correlationId: "g1", steps: [{ subject: "review.requested" }, { subject: "review.approved" }], withinSeconds: 600 }));
	w.advance(2_000);
	await w.h.observe(requested);
	expect((await read(w.h, TRIGGER, created.key)).state).toBe("matching");
	const wakes = () => w.emitted.filter((input) => input.payload?.["action"] === "events.trigger.wake");
	return { ...w, key: created.key, wakes };
}

describe("CF-EVENTS-10 triggers", () => {
	test("Given a request with no approval, when the window closes, then the owner is woken once.", async () => {
		const w = await armed([requested]);
		w.advance(700_000);
		await w.h.sweep();
		await w.h.sweep();
		expect((await read(w.h, TRIGGER, w.key)).state).toBe("timed_out");
		expect(w.wakes().map((input) => input.payload?.["target"])).toEqual(["omp"]);
		expect(w.posts).toEqual([{ to: "omp" }]);
	});

	test("a pattern on a busy graph completes when more than a page of other events sits between its steps", async () => {
		const noise = Array.from({ length: 1_200 }, (_, i) => ledgerEvent(`noise-${i}`, 2_000 + i));
		const w = await armed([requested, ...noise, approved]);
		w.advance(120_000);
		await w.h.sweep();
		expect((await read(w.h, TRIGGER, w.key)).state).toBe("fired");
	});

	test("Given the service restarts mid window, when the last step arrives, then the trigger still fires once.", async () => {
		const w = await armed([requested, approved]);
		// The last step is stored while nothing observes; the sweep after the restart reads it from the ledger.
		w.advance(120_000);
		await w.h.sweep();
		await w.h.observe(approved);
		expect((await read(w.h, TRIGGER, w.key)).state).toBe("fired");
		expect(w.wakes()).toHaveLength(1);
	});
});
