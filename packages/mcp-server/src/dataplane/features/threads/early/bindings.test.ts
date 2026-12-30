import { describe, expect, test } from "bun:test";
import { DeltaRooms } from "../../../../delta-rooms.ts";
import type { Substrate } from "../../../../service.ts";
import { testHarness } from "../../../engine/testing.ts";
import type { FeatureDeps, ServerContext } from "../../../engine/types.ts";
import { audienceModule } from "./audience.ts";
import { bindingModule, openRoom } from "./bindings.ts";
import { fakeDelta, GRAPH, testClock, testConfig } from "./fixtures.ts";
import { membershipModule } from "./membership.ts";
import { threadsRunner } from "./runner.ts";

function setup() {
	const delta = fakeDelta();
	const clock = testClock();
	const config = testConfig();
	let rooms = new DeltaRooms(delta.run, "org", config.deltaRooms.surfaces);
	const substrate = {
		roomOpen: async (surface, input) => ({ status: 200, body: { graph_id: input.graph_id, ...(await rooms.open(String(input.graph_id), surface ?? "omp")) } }),
		getGraph: (async () => null) as unknown as Substrate["getGraph"],
	} satisfies Partial<Substrate>;
	const harness = testHarness([bindingModule, audienceModule, membershipModule], { now: clock.now, config, substrate });
	const context: ServerContext = { deps: { config, now: clock.now, substrate } as unknown as FeatureDeps, features: harness.features, lock: harness.lock };
	/** A restarted server: an empty in-memory thread map over the same registry. */
	const restart = () => {
		rooms = new DeltaRooms(threadsRunner(delta.run, context), "org", config.deltaRooms.surfaces);
		return rooms;
	};
	return { delta, harness, restart };
}

describe("CF-THREADS-01", () => {
	test("Given a bound room, when the server restarts and room_read runs, then no thread create call is made.", async () => {
		const { delta, restart } = setup();
		await restart().read(GRAPH, "omp", "inbox", 5);
		const before = delta.count("create");
		expect(before).toBeGreaterThan(0);
		await restart().read(GRAPH, "omp", "inbox", 5);
		expect(delta.count("create")).toBe(before);
	});

	test("Given two concurrent room_open calls for one graph, then one row exists and both get the same thread id.", async () => {
		const { harness } = setup();
		const [first, second] = await Promise.all([openRoom(harness.features, "omp", GRAPH), openRoom(harness.features, "codex", GRAPH)]);
		if (!first.ok || !second.ok) throw new Error("room_open was refused");
		expect(first.record.data.room).not.toBe("");
		expect(second.record.data.room).toBe(first.record.data.room);
		expect(await harness.features.list("CF-THREADS-01")).toHaveLength(1);
	});
});
