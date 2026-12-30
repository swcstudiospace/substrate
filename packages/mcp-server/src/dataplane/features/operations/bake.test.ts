import { expect, test } from "bun:test";
import { freezeCheck } from "../../../../../cli/src/operations-host.ts";
import { loadConfig } from "../../../config.ts";
import type { BudgetReading } from "./bake.ts";
import { commit, operator, setup } from "./testkit.ts";

const NEW = commit("b");
const config = { sloNotify: { ...loadConfig({}).sloNotify, enabled: true, sustainS: 300 } };
const watch = (startedAt: string) => ({ attemptId: "1", host: "vps", commit: NEW, startedAt });

test("Given a breaker that opens after deploy and stays open, when two samples see it, then the watch is regressed and a warning names the commit.", async () => {
	let open = false;
	const health = async () => ({ index: true, eventsWritable: true, planes: { greptime: { breaker: { state: open ? "open" : "closed" } } } });
	const world = setup({ config, substrate: { health } });
	await world.harness.features.create("CF-OPERATIONS-04", watch(world.at()));
	open = true;
	for (let sample = 0; sample < 2; sample += 1) {
		world.advance(60);
		await world.harness.sweep();
	}
	expect((await world.record("CF-OPERATIONS-04", "1")).state).toBe("regressed");
	expect(world.warnings.some((summary) => summary.includes(NEW))).toBe(true);
});

test("Given an objective already breached before the swap, when it stays breached, then it does not by itself mark the release regressed.", async () => {
	const world = setup({ config });
	world.event("slo.transition", { objective: "emit.success", state: "breached" }, "server");
	world.event("operations.host.units", { host: "vps", restarts: 2 });
	world.advance(10);
	await world.harness.features.create("CF-OPERATIONS-04", watch(world.at()));
	for (let sample = 0; sample < 31; sample += 1) {
		world.advance(60);
		world.event("operations.host.units", { host: "vps", restarts: 2 });
		await world.harness.sweep();
	}
	expect((await world.record("CF-OPERATIONS-04", "1")).state).toBe("passed");
});

test("a watch passes on restart counts read live, with no doctor report on the ledger", async () => {
	const world = setup({ config, ports: { hostRestarts: async () => 0 } });
	await world.harness.features.create("CF-OPERATIONS-04", watch(world.at()));
	for (let sample = 0; sample < 31; sample += 1) {
		world.advance(60);
		await world.harness.sweep();
	}
	expect((await world.record("CF-OPERATIONS-04", "1")).state).toBe("passed");
});

test("a breaker the new release opened before it was published is not part of the baseline", async () => {
	const health = async () => ({ index: true, eventsWritable: true, planes: { greptime: { breaker: { state: "open" } } } });
	const world = setup({ config, substrate: { health } });
	await world.harness.features.create("CF-OPERATIONS-04", watch(world.at()));
	for (let sample = 0; sample < 2; sample += 1) {
		world.advance(60);
		await world.harness.sweep();
	}
	expect((await world.record("CF-OPERATIONS-04", "1")).state).toBe("regressed");
});

const reading: BudgetReading = { objective: "emit.success", window: "1h", total: 1000, bad: 20, remaining: -15, sufficient: true };

test("Given an exhausted emit budget and enforce mode, when an unexempted tag is deployed, then it is refused before current changes.", async () => {
	const world = setup({ substrate: { sloBudgets: () => [reading] } });
	await world.harness.sweep();
	expect(await freezeCheck(world.plane, "v2", "enforce")).toMatchObject({ allow: false, status: "frozen" });
	expect((await freezeCheck(world.plane, "v2", "report")).allow).toBe(true);
});

test("Given an exemption for one tag, when a different tag is deployed, then the freeze still refuses it.", async () => {
	const world = setup({ substrate: { sloBudgets: () => [reading] } });
	await world.harness.sweep();
	await world.harness.act(operator, "CF-OPERATIONS-05", "emit.success|1h", "exempt", { tag: "v2", reason: "the fix" });
	expect((await freezeCheck(world.plane, "v2", "enforce")).allow).toBe(true);
	expect((await freezeCheck(world.plane, "v3", "enforce")).allow).toBe(false);
});

test("Given too few samples to judge the objective, when the sweep runs, then no freeze is raised or lifted.", async () => {
	let current: BudgetReading = { ...reading, sufficient: false };
	const world = setup({ config, substrate: { sloBudgets: () => [current] } });
	await world.harness.sweep();
	expect(await world.harness.features.list("CF-OPERATIONS-05")).toHaveLength(0);
	current = reading;
	await world.harness.sweep();
	current = { ...reading, remaining: 3, sufficient: false };
	for (let tick = 0; tick < 3; tick += 1) {
		world.advance(600);
		await world.harness.sweep();
	}
	expect((await world.record("CF-OPERATIONS-05", "emit.success|1h")).state).toBe("active");
});
