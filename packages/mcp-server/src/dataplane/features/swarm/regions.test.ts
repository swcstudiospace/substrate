import { describe, expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { regionLease } from "./regions.ts";
import { agent, clock } from "./testkit.ts";

const ID = "CF-SWARM-20";
const request = (taskId: string, pathPrefix: string) => ({
	taskId,
	sessionId: `s-${taskId}`,
	host: `host-${taskId}`,
	repo: "acme/app",
	regions: [{ pathPrefix, mode: "write" }],
	ttlSeconds: 60,
});

async function setup() {
	const time = clock();
	const h = testHarness([regionLease], { now: time.now });
	const [a, b] = await Promise.all([h.create(agent("omp"), ID, request("a", "src/")), h.create(agent("codex"), ID, request("b", "src/api"))]);
	if (!a.ok || !b.ok) throw new Error("create refused");
	const records = async () => (await h.features.list<{ lease: { holder: string; epoch: number } }>(ID)).sort((x, y) => x.key.localeCompare(y.key));
	return { h, time, records };
}

describe(ID, () => {
	test("Given two hosts request overlapping write prefixes, when both commit, then one is contended.", async () => {
		const { records } = await setup();
		expect((await records()).map((record) => record.state).sort()).toEqual(["contended", "held"]);
	});

	test("Given a holder dies, when its lease expires, then the next waiter is granted with a higher epoch.", async () => {
		const { h, time, records } = await setup();
		const held = (await records()).find((record) => record.state === "held");
		time.advance(61_000);
		await h.sweep();
		const after = await records();
		expect(after.find((record) => record.key === held?.key)?.state).toBe("expired");
		const successor = after.find((record) => record.key !== held?.key);
		expect(successor?.state).toBe("held");
		expect(successor?.data.lease.epoch).toBeGreaterThan(held?.data.lease.epoch ?? 0);
	});
});
