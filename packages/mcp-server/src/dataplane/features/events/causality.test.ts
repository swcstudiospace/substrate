import { describe, expect, test } from "bun:test";
import { CAUSALITY, causalityModule, causalKey } from "./causality.ts";
import { OMP, read, record, START, world } from "./fixtures.testkit.ts";

const make = () => world(() => [causalityModule()]);
const at = (offsetMs: number) => new Date(START + offsetMs).toISOString();

describe("CF-EVENTS-06 causal envelope", () => {
	test("Given an effect arrives before its cause, when the cause lands, then the chain orders correctly.", async () => {
		const w = make();
		record(await w.h.create(OMP, CAUSALITY, { eventId: "effect", correlationId: "c1", causationId: "cause", sequence: 2 }));
		w.advance(120_000);
		await w.h.sweep();
		expect((await read(w.h, CAUSALITY, causalKey("c1", "effect"))).state).toBe("orphaned");
		record(await w.h.create(OMP, CAUSALITY, { eventId: "cause", correlationId: "c1", sequence: 1 }));
		expect((await read(w.h, CAUSALITY, causalKey("c1", "effect"))).state).toBe("resolved");
		expect(await w.h.query(OMP, CAUSALITY, "chain", { correlationId: "c1" })).toEqual({ ok: true, result: { correlationId: "c1", events: ["cause", "effect"], orphans: [] } });
	});

	test("Given two hosts with skewed clocks, when a chain is read, then causal order wins over timestamps.", async () => {
		const w = make();
		record(await w.h.create(OMP, CAUSALITY, { eventId: "request", correlationId: "c1", sequence: 1, ts: at(60_000) }));
		record(await w.h.create({ ...OMP, surface: "cursor" }, CAUSALITY, { eventId: "reply", correlationId: "c1", causationId: "request", sequence: 1, ts: at(0) }));
		expect(await w.h.query(OMP, CAUSALITY, "chain", { correlationId: "c1" })).toEqual({ ok: true, result: { correlationId: "c1", events: ["request", "reply"], orphans: [] } });
	});

	test("a chain is complete however many records of other correlations are newer", async () => {
		const w = make();
		record(await w.h.create(OMP, CAUSALITY, { eventId: "first", correlationId: "c1", sequence: 1 }));
		record(await w.h.create(OMP, CAUSALITY, { eventId: "second", correlationId: "c1", causationId: "first", sequence: 2 }));
		w.advance(1_000);
		for (let i = 0; i < 501; i++) await w.h.features.create(CAUSALITY, { eventId: `other-${i}`, correlationId: "c2", sequence: i });
		expect(await w.h.query(OMP, CAUSALITY, "chain", { correlationId: "c1" })).toEqual({ ok: true, result: { correlationId: "c1", events: ["first", "second"], orphans: [] } });
	});
});
