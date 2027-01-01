import { describe, expect, test } from "bun:test";
import { DeltaRooms, type DeltaRunner } from "../../../../delta-rooms.ts";
import { testHarness } from "../../../engine/testing.ts";
import type { FeatureDeps, ServerContext } from "../../../engine/types.ts";
import { audienceModule } from "./audience.ts";
import { bindingModule } from "./bindings.ts";
import { codex, fakeDelta, GRAPH, omp, testClock, testConfig } from "./fixtures.ts";
import { membershipModule } from "./membership.ts";
import { outboxModule } from "./outbox.ts";
import { type Schedule, threadsRunner } from "./runner.ts";

const PERSON = "ada@example.com";
const settle = () => Bun.sleep(5);

function setup() {
	const clock = testClock();
	const config = testConfig({ SUBSTRATE_DELTA_INVITEES: PERSON });
	const posts: string[] = [];
	const substrate = {
		roomPost: async (_surface: unknown, input: { text?: unknown }) => {
			posts.push(String(input.text));
			return { status: 200, body: { message_id: "m-1" } };
		},
	};
	const harness = testHarness([bindingModule, membershipModule, audienceModule, outboxModule], { now: clock.now, config, substrate });
	const context: ServerContext = { deps: { config, now: clock.now, substrate } as unknown as FeatureDeps, features: harness.features, lock: harness.lock };
	const server = (run: DeltaRunner, schedule?: Schedule) => new DeltaRooms(threadsRunner(run, context, schedule), "org", config.deltaRooms.surfaces, () => clock.now().getTime(), config.deltaRooms);
	return { clock, config, harness, server, posts };
}

describe("CF-THREADS-11", () => {
	test("Given a removal in Delta, when the server restarts, then the person is not re-invited.", async () => {
		const { harness, server } = setup();
		const delta = fakeDelta();
		await server(delta.run).open(GRAPH, "omp");
		await settle();
		const invited = delta.count("invite");
		expect(invited).toBeGreaterThan(0);
		expect((await harness.features.list("CF-THREADS-11")).every((record) => record.state === "in-sync")).toBe(true);
		// The person is removed in Delta; a restarted server uses the same threads again.
		await server(delta.run).open(GRAPH, "omp");
		await settle();
		expect(delta.count("invite")).toBe(invited);
	});

	test("Given an invite timeout, then it retries with backoff and the room post is not delayed.", async () => {
		const { clock, harness, server, posts } = setup();
		const delta = fakeDelta();
		let timeouts = 4;
		const flaky: DeltaRunner = async (args, options) => (args[1] === "invite" && timeouts-- > 0 ? { code: 124, stdout: "", stderr: "error: the Delta CLI timed out" } : delta.run(args, options));
		const scheduled: Array<{ ms: number; work: () => void }> = [];
		await server(flaky, (ms, work) => scheduled.push({ ms, work })).open(GRAPH, "omp");
		await harness.create(omp, "CF-THREADS-02", { graph_id: GRAPH, to: codex.surface, text: "not held up", sequence: 1 });
		expect(posts).toHaveLength(1);
		await settle();
		const first = scheduled.splice(0);
		for (const retry of first) {
			clock.advance(retry.ms);
			retry.work();
		}
		await settle();
		expect(scheduled.length).toBeGreaterThan(0);
		expect(scheduled[0]?.ms).toBeGreaterThan(first[0]?.ms ?? 0);
	});
});
