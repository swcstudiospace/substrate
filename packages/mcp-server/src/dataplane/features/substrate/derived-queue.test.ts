import { describe, expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { derivedQueueModule, drainDerivedWrites, enqueueDerivedWrite } from "./derived-queue.ts";
import { named, OPERATOR } from "./testkit.ts";

const ID = "CF-SUBSTRATE-08";
const HASH = "a".repeat(64);

describe(ID, () => {
	test("Given one target down, when others are healthy, then they keep draining", async () => {
		const h = testHarness([derivedQueueModule()]);
		for (const target of ["hindsight", "greptime"]) {
			for (const sourceRef of ["memory:1", "memory:2"]) await enqueueDerivedWrite(h.features, { target, sourceRef, contentHash: HASH });
		}
		const sent: string[] = [];
		const senders = {
			hindsight: async () => {
				throw new Error("down");
			},
			greptime: async (sourceRef: string) => {
				sent.push(sourceRef);
			},
		};
		await drainDerivedWrites(h.features, senders, 5);
		expect(sent.sort()).toEqual(["memory:1", "memory:2"]);
		expect(await h.features.list(ID, { keyPrefix: "hindsight|", state: "QUEUED" })).toHaveLength(2);
	});

	test("Given overflow, when items drop, then the count per target equals the loss", async () => {
		const h = testHarness([derivedQueueModule({ bound: 2 })]);
		for (let n = 1; n <= 5; n++) await enqueueDerivedWrite(h.features, { target: "hindsight", sourceRef: `memory:${n}`, contentHash: HASH });
		await enqueueDerivedWrite(h.features, { target: "greptime", sourceRef: "memory:1", contentHash: HASH });
		expect(await h.query(OPERATOR, ID, "losses", { target: "hindsight" })).toMatchObject({ ok: true, result: { dropped: 3 } });
		expect(await h.query(OPERATOR, ID, "losses", { target: "greptime" })).toMatchObject({ ok: true, result: { dropped: 0 } });
		expect(named(h.emitted, "substrate.derived.dropped")).toHaveLength(3);
	});

	test("Given two workers, when they race, then an item is sent once per attempt", async () => {
		const h = testHarness([derivedQueueModule()]);
		for (let n = 1; n <= 5; n++) await enqueueDerivedWrite(h.features, { target: "greptime", sourceRef: `memory:${n}`, contentHash: HASH });
		const sent: string[] = [];
		const senders = {
			greptime: async (sourceRef: string) => {
				sent.push(sourceRef);
			},
		};
		await Promise.all([drainDerivedWrites(h.features, senders, 5), drainDerivedWrites(h.features, senders, 5)]);
		expect(sent.sort()).toEqual(["memory:1", "memory:2", "memory:3", "memory:4", "memory:5"]);
		expect(await h.features.list(ID, { state: "DELIVERED" })).toHaveLength(5);
	});

	test("an item whose attempts run out is dropped and reported", async () => {
		const h = testHarness([derivedQueueModule()]);
		await enqueueDerivedWrite(h.features, { target: "greptime", sourceRef: "memory:1", contentHash: HASH });
		const senders = {
			greptime: async () => {
				throw new Error("down");
			},
		};
		await drainDerivedWrites(h.features, senders, 5);
		for (let run = 0; run < 4; run++) await drainDerivedWrites(h.features, senders, 5);
		expect(await h.features.list(ID, { state: "DROPPED" })).toHaveLength(1);
		expect(named(h.emitted, "substrate.derived.dropped")).toHaveLength(1);
	});
});
