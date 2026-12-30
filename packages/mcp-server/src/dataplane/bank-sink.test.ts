import { beforeEach, describe, expect, test } from "bun:test";
import { HindsightFake } from "../hindsight-fake.ts";
import { clearEnsuredBanks, type HindsightConfig } from "../planes/hindsight.ts";
import { BankSink, type BankSinkOptions } from "./bank-sink.ts";
import { event, memoryEntry, receiptEvent } from "./fixtures.testkit.ts";

const CONFIG: HindsightConfig = { url: "http://fake", apiKey: "test-bearer", bankPrefix: "sub-" };

function setup(over: Partial<BankSinkOptions> = {}): { fake: HindsightFake; sink: BankSink } {
	const fake = new HindsightFake();
	const sink = new BankSink({ mode: "enforce", config: () => CONFIG, prefix: "sub-", fetchImpl: fake.fetch, ...over });
	return { fake, sink };
}

beforeEach(clearEnsuredBanks);

describe("the bank sink", () => {
	test("enforce retains a receipt into its leaves with the ledger event as the source", async () => {
		const { fake, sink } = setup();
		sink.event(receiptEvent());
		await sink.idle();
		expect(fake.retains.map((retain) => retain.bank).sort()).toEqual(["sub-topic-ct2-substrate", "sub-topic-ct2-tools"]);
		expect(fake.retains[0]?.item.metadata).toMatchObject({ source_event: "evt_1", repo: "acme/app", scope: "repo:acme/app" });
		expect(sink.counts()).toEqual({ routed: 2, retained: 2, failed: 0, dropped: 0, refused: 0 });
	});

	test("a replayed capture of one call stays one document", async () => {
		const { fake, sink } = setup();
		sink.event(receiptEvent());
		await sink.idle();
		sink.event(receiptEvent({ id: "evt_2" }));
		await sink.idle();
		expect(fake.banks.get("sub-topic-ct2-tools")?.memories.length).toBe(1);
	});

	test("an accepted memory write reaches its leaf, its area and the top as one document", async () => {
		const { fake, sink } = setup();
		sink.memory(memoryEntry(), "omp");
		await sink.idle();
		expect(fake.retains.map((retain) => retain.bank).sort()).toEqual(["sub-topic-ct2-area-learning", "sub-topic-ct2-continuum", "sub-topic-ct2-decisions"]);
		for (const retain of fake.retains) {
			expect(retain.item).toMatchObject({ content: "leases are fenced before handoff", document_id: "ct2_mem_1" });
			expect(retain.item.metadata).toMatchObject({ source_event: "mem_1", scope: "repo:acme/app" });
		}
	});

	test("shadow counts and sends nothing", async () => {
		const { fake, sink } = setup({ mode: "shadow" });
		sink.event(receiptEvent());
		await sink.idle();
		expect(sink.counts().routed).toBe(2);
		expect(fake.requests).toEqual([]);
	});

	test("guest surfaces and guest instances never fan out", async () => {
		const guest = setup();
		guest.sink.event(receiptEvent({ surface: "guest-01" }));
		const vm = setup({ vmGuest: true });
		vm.sink.event(receiptEvent());
		await Promise.all([guest.sink.idle(), vm.sink.idle()]);
		expect([...guest.fake.requests, ...vm.fake.requests]).toEqual([]);
	});

	test("content the redactor would change is refused", async () => {
		const { fake, sink } = setup();
		sink.event(event({ summary: `token ghp_${"A1b2C3d4".repeat(5)}`, payload: { action: "steering.queued" } }));
		await sink.idle();
		expect(sink.counts().refused).toBe(1);
		expect(fake.requests).toEqual([]);
	});

	test("what only some surfaces may read is not copied into the shared tree", async () => {
		const { fake, sink } = setup({ restricted: (scope) => scope === "repo:acme/secret" });
		sink.memory(memoryEntry({ scope: "agent:omp", repo: "acme/app" }), "omp");
		sink.memory(memoryEntry({ id: "mem_2", scope: "repo:acme/secret" }), "omp");
		await sink.idle();
		expect(fake.requests).toEqual([]);
		expect(sink.counts().refused).toBe(2);
	});

	test("enforce without a configured plane counts what it loses", () => {
		const { sink } = setup({ config: () => null });
		sink.memory(memoryEntry(), "omp");
		expect(sink.counts()).toMatchObject({ routed: 3, dropped: 3 });
	});

	test("a full queue drops and counts", async () => {
		const { sink } = setup({ capacity: 1, concurrency: 1 });
		for (const id of ["mem_1", "mem_2", "mem_3"]) sink.memory(memoryEntry({ id }), "omp");
		await sink.idle();
		expect(sink.counts()).toMatchObject({ retained: 2, dropped: 7 });
	});

	test("a bank that refuses admission receives nothing", async () => {
		const { fake, sink } = setup({ admit: async (bank, kind) => !(bank === "sub-topic-ct2-tools" && kind === "tool.call") });
		sink.event(receiptEvent());
		await sink.idle();
		expect(fake.retains.map((retain) => retain.bank)).toEqual(["sub-topic-ct2-substrate"]);
		expect(await sink.missing([receiptEvent()])).toBe(0);
	});

	test("a replay retains what was never sent, and shadow replays nothing", async () => {
		const { fake, sink } = setup();
		expect(await sink.missing([receiptEvent()])).toBe(2);
		expect(await sink.replay([receiptEvent()])).toEqual({ retained: 2, failed: 0, shed: 0 });
		expect(await sink.missing([receiptEvent()])).toBe(0);
		expect(fake.banks.get("sub-topic-ct2-tools")?.memories.length).toBe(1);
		expect(await setup({ mode: "shadow" }).sink.replay([receiptEvent()])).toBeNull();
	});

	test("a failing plane is counted and never thrown", async () => {
		const { fake, sink } = setup();
		fake.failRetainWith = 500;
		sink.memory(memoryEntry(), "omp");
		await sink.idle();
		expect(sink.counts()).toMatchObject({ retained: 0, failed: 3 });
	});
});
