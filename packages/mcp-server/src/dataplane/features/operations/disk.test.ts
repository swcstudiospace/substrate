import { expect, test } from "bun:test";
import { executeReclaim } from "../../../../../cli/src/operations-host.ts";
import type { OrderData } from "./disk.ts";
import { commit, operator, setup } from "./testkit.ts";

const RELEASE = commit("c");
const shortage = { host: "vps", freeBytes: 1_000, floorBytes: 5_000, steps: [{ category: "release", target: `/opt/agent-substrate/releases/${RELEASE}`, estimatedBytes: 9_000 }] };

async function orders(world: ReturnType<typeof setup>) {
	return world.harness.features.list<OrderData>("CF-OPERATIONS-16");
}

test("Given a release tree that became a process working directory after approval, when execution runs, then it is skipped and reported.", async () => {
	const world = setup();
	await world.deliver("operations.disk.measured", shortage);
	const [order] = await orders(world);
	const key = order?.key ?? "";
	await world.harness.act(operator, "CF-OPERATIONS-16", key, "approve", {});
	const removed: string[] = [];
	const run = await executeReclaim(world.plane, key, order?.data.steps ?? [], {
		releasesInUse: () => new Set([RELEASE]),
		remove: async (step) => {
			removed.push(step.target);
		},
	});
	expect(removed).toEqual([]);
	expect(run.reported).toBe(true);
	expect(await world.record("CF-OPERATIONS-16", key)).toMatchObject({ state: "executed", data: { results: [{ outcome: "skipped" }] } });
});

test("Given two doctor reports of the same shortage, when both are observed, then one order is open.", async () => {
	const world = setup();
	await world.deliver("operations.disk.measured", shortage);
	world.advance(60);
	await world.deliver("operations.disk.measured", shortage);
	const found = await orders(world);
	expect(found).toHaveLength(1);
	expect(found[0]?.state).toBe("proposed");
});
