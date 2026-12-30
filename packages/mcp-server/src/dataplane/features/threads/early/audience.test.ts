import { describe, expect, test } from "bun:test";
import type { Substrate } from "../../../../service.ts";
import { testHarness } from "../../../engine/testing.ts";
import type { FeatureApi, FeatureDeps } from "../../../engine/types.ts";
import { audienceModule } from "./audience.ts";
import { bindingModule } from "./bindings.ts";
import { GRAPH, omp, operator, testClock, testConfig } from "./fixtures.ts";
import { outboxModule } from "./outbox.ts";
import { threadsRunner } from "./runner.ts";

function setup() {
	const config = testConfig();
	const posts: string[] = [];
	const substrate = {
		roomPost: async (_surface, input) => {
			posts.push(String(input.text));
			return { status: 200, body: { message_id: `m-${posts.length}` } };
		},
	} satisfies Partial<Substrate>;
	const harness = testHarness([audienceModule, outboxModule, bindingModule], { now: testClock().now, config, substrate });
	const narrow = () => config.memoryScope.registry.set(`graph:${GRAPH}`, { scope: `graph:${GRAPH}`, kind: "programme", owner: "omp", bank: null });
	return { harness, posts, narrow };
}

describe("CF-THREADS-12", () => {
	test("Given a surface loses its grant, then posts stop and an exposure is raised before the next send.", async () => {
		const { harness, posts, narrow } = setup();
		await harness.create(omp, "CF-THREADS-02", { graph_id: GRAPH, text: "before", sequence: 1 });
		expect(posts).toHaveLength(1);
		narrow();
		await harness.create(omp, "CF-THREADS-02", { graph_id: GRAPH, text: "after", sequence: 2 });
		expect(posts).toHaveLength(1);
		expect((await harness.features.get("CF-THREADS-12", `${GRAPH}|2`))?.state).toBe("exposed");
		expect(harness.emitted.some((event) => JSON.stringify(event).includes("room.audience.exposed"))).toBe(true);
	});

	test("a send is not made when the thread registry cannot say whose thread it is", async () => {
		const sent: string[][] = [];
		const features = {
			list: async () => {
				throw new Error("store down");
			},
		} as unknown as FeatureApi;
		const context = { deps: { config: testConfig(), now: testClock().now } as unknown as FeatureDeps, features, lock: <T>(_name: string, fn: () => Promise<T>) => fn() };
		const run = threadsRunner(async (args) => {
			sent.push([...args]);
			return { code: 0, stdout: "{}", stderr: "" };
		}, context);
		const reply = await run(["thread", "send", "th-old", "--from", "th-mine"], {});
		expect(reply.code).not.toBe(0);
		expect(sent).toHaveLength(0);
	});

	test("Given two scope edits in flight, then only the newest version is applied.", async () => {
		const { harness, narrow } = setup();
		await harness.create(operator, "CF-THREADS-12", { graph_id: GRAPH, scope_version: 1 });
		narrow();
		await harness.create(operator, "CF-THREADS-12", { graph_id: GRAPH, scope_version: 3 });
		const older = await harness.create(operator, "CF-THREADS-12", { graph_id: GRAPH, scope_version: 2 });
		expect(older.ok).toBe(false);
		const stale = await harness.act(operator, "CF-THREADS-12", `${GRAPH}|1`, "expose");
		expect(!stale.ok && stale.error).toContain("superseded");
	});
});
