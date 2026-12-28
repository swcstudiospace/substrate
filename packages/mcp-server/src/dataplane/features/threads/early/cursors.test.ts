import { describe, expect, test } from "bun:test";
import type { Substrate } from "../../../../service.ts";
import { testHarness } from "../../../engine/testing.ts";
import { bindingKey, bindingModule, externalIdOf } from "./bindings.ts";
import { cursorModule } from "./cursors.ts";
import { delivered, GRAPH, omp, testClock, testConfig } from "./fixtures.ts";

const THREAD = "th-1";
const KEY = `${THREAD}|omp`;

function setup(count: number) {
	const ledger = Array.from({ length: count }, (_, index) => delivered(THREAD, `m-${index}`)).reverse();
	const substrate = { roomRead: async () => ({ status: 200, body: { messages: [] } }) } satisfies Partial<Substrate>;
	const harness = testHarness([cursorModule, bindingModule], { now: testClock().now, config: testConfig(), ledger, substrate });
	const open = async () => {
		await harness.features.create("CF-THREADS-01", { graph_id: GRAPH, inbox: true, surface: "omp", defer: true });
		await harness.features.act("CF-THREADS-01", bindingKey(externalIdOf(GRAPH, "omp")), "bind", { thread_id: THREAD });
		return harness.create(omp, "CF-THREADS-03", { graph_id: GRAPH, thread_id: THREAD, source: "inbox" });
	};
	return { harness, open };
}

describe("CF-THREADS-03", () => {
	test("Given 60 unread messages and a page of 20, when the agent pages, then each is returned once.", async () => {
		const { harness, open } = setup(60);
		await open();
		expect((await harness.features.get("CF-THREADS-03", KEY))?.state).toBe("overflowed");
		const seen: string[] = [];
		let after: string | undefined;
		for (let page = 0; page < 3; page += 1) {
			const reply = await harness.query(omp, "CF-THREADS-03", "page", { graph_id: GRAPH, thread_id: THREAD, source: "inbox", limit: 20, ...(after === undefined ? {} : { after }) });
			if (!reply.ok) throw new Error(reply.error);
			const result = reply.result as { items: Array<{ message_id: string }>; next_after: string };
			seen.push(...result.items.map((item) => item.message_id));
			after = result.next_after;
		}
		expect(seen).toEqual(Array.from({ length: 60 }, (_, index) => `m-${index}`));
		const acked = await harness.act(omp, "CF-THREADS-03", KEY, "ack", { last_item_id: after });
		expect(acked.ok && acked.record.state).toBe("current");
	});

	test("a thread that is not this task's inbox is not paged", async () => {
		const { harness, open } = setup(3);
		await open();
		const foreign = { graph_id: GRAPH, thread_id: "th-other", source: "inbox" };
		expect((await harness.create(omp, "CF-THREADS-03", foreign)).ok).toBe(false);
		expect(await harness.query(omp, "CF-THREADS-03", "page", foreign)).toMatchObject({ result: { refused: expect.any(String) } });
	});

	test("Given an older acknowledgement arriving late, then the cursor does not move backwards.", async () => {
		const { harness, open } = setup(5);
		await open();
		await harness.act(omp, "CF-THREADS-03", KEY, "ack", { last_item_id: "m-4" });
		const late = await harness.act(omp, "CF-THREADS-03", KEY, "ack", { last_item_id: "m-1" });
		expect(late.ok).toBe(false);
		expect((await harness.features.get<{ lastItemId: string }>("CF-THREADS-03", KEY))?.data.lastItemId).toBe("m-4");
	});
});
