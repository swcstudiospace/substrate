import { describe, expect, test } from "bun:test";
import type { Substrate } from "../../../../service.ts";
import { testHarness } from "../../../engine/testing.ts";
import { audienceModule } from "./audience.ts";
import { bindingModule } from "./bindings.ts";
import { codex, GRAPH, omp, testClock, testConfig } from "./fixtures.ts";
import { outboxModule } from "./outbox.ts";

function setup(post: (attempt: number) => "ok" | "refused" | "ack-lost") {
	const clock = testClock();
	const thread: Array<{ from: string; text: string; message_id: string }> = [];
	let attempts = 0;
	const substrate = {
		roomPost: async (surface, input) => {
			attempts += 1;
			const result = post(attempts);
			if (result === "refused") return { status: 502, body: { ok: false, reason: "delta-unavailable" } };
			const message_id = `m-${thread.length + 1}`;
			thread.push({ from: surface ?? "", text: String(input.text), message_id });
			if (result === "ack-lost") throw new Error("connection lost after send");
			return { status: 200, body: { message_id } };
		},
		roomRead: async () => ({ status: 200, body: { messages: thread } }),
	} satisfies Partial<Substrate>;
	const harness = testHarness([outboxModule, audienceModule, bindingModule], { now: clock.now, config: testConfig(), substrate });
	const post_ = (sequence: number, text: string) => harness.create(omp, "CF-THREADS-02", { graph_id: GRAPH, to: "codex", text, sequence });
	return { harness, clock, thread, post: post_ };
}

describe("CF-THREADS-02", () => {
	test("Given Delta fails once, when the retry runs, then the message appears once and in its original order.", async () => {
		const { harness, clock, thread, post } = setup((attempt) => (attempt === 1 ? "refused" : "ok"));
		await post(1, "first");
		await post(2, "second");
		expect(thread).toHaveLength(0);
		clock.advance(2_000);
		await harness.sweep();
		expect(thread.map((message) => message.text.split("\n")[0])).toEqual(["first", "second"]);
		const records = await harness.features.list<{ text: string }>("CF-THREADS-02");
		expect(records.map((record) => record.state)).toEqual(["delivered", "delivered"]);
		expect(records.map((record) => record.data.text)).toEqual(["", ""]);
	});

	test("a queued post's words are read by its sender only, and an outage longer than the attempt bound loses nothing", async () => {
		const { harness, clock, thread, post } = setup((attempt) => (attempt <= 8 ? "refused" : "ok"));
		await post(1, "kept");
		const key = `${GRAPH}:omp|1`;
		for (let turn = 0; turn < 8; turn += 1) {
			clock.advance(5 * 60_000);
			await harness.sweep();
		}
		expect(thread.map((message) => message.text.split("\n")[0])).toEqual(["kept"]);
		expect((await harness.features.get("CF-THREADS-02", key))?.state).toBe("delivered");
		const read = await harness.create(codex, "CF-THREADS-02", { graph_id: GRAPH, to: "omp", text: "mine", sequence: 1 });
		expect(read.ok && read.record.owner).toBe("codex");
		expect((await harness.create(codex, "CF-THREADS-02", { requeue: key })).ok).toBe(false);
	});

	test("Given a crash after Delta accepted but before the ack, when redelivered, then the producer sequence dedupes it.", async () => {
		const { harness, clock, thread, post } = setup((attempt) => (attempt === 1 ? "ack-lost" : "ok"));
		await post(7, "only once");
		clock.advance(2_000);
		await harness.sweep();
		expect(thread).toHaveLength(1);
		const [record] = await harness.features.list<{ message_id: string }>("CF-THREADS-02");
		expect(record?.state).toBe("delivered");
		expect(record?.data.message_id).toBe("m-1");
	});
});
