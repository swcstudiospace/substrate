import { expect, test } from "bun:test";
import { loadConfig } from "../../../config.ts";
import { maintenanceHolds, type AlertData } from "./alerts.ts";
import { operator, setup } from "./testkit.ts";

const config = { sloNotify: { ...loadConfig({}).sloNotify, enabled: true, webhookUrl: "http://receiver.invalid/hook" } };
const breach = { objective: "emit.success", state: "breached" };

function receiver(statuses: number[] = []) {
	const calls: string[] = [];
	const fetch = async (url: string): Promise<Response> => {
		calls.push(url);
		return new Response(null, { status: statuses.shift() ?? 200 });
	};
	return { calls, fetch };
}

async function alerts(world: ReturnType<typeof setup>) {
	return world.harness.features.list<AlertData>("CF-OPERATIONS-07");
}

async function openWindow(world: ReturnType<typeof setup>): Promise<string> {
	const made = await world.harness.create(operator, "CF-OPERATIONS-06", { host: "vps", reason: "drill", objectives: ["emit.success"], startsAt: world.at(), endsAt: world.at(600) });
	if (!made.ok) throw new Error(made.error);
	await world.harness.sweep();
	return made.record.key;
}

test("Given an open window listing an objective, when it breaches, then the transition is held on the window and no webhook is sent.", async () => {
	const hook = receiver();
	const world = setup({ config, ports: { fetch: hook.fetch } });
	const key = await openWindow(world);
	world.advance(10);
	await world.deliver("slo.transition", breach, "server");
	expect(hook.calls).toHaveLength(0);
	expect(maintenanceHolds("emit.success", world.now())).toBe(true);
	expect(maintenanceHolds("recall.latency", world.now())).toBe(false);
	expect(await alerts(world)).toHaveLength(0);
	expect(await world.harness.query(operator, "CF-OPERATIONS-06", "held", { key })).toMatchObject({ ok: true, result: { state: "open", held: [{ objective: "emit.success" }] } });
});

test("Given a condition still breached when the window closes, when the sweep runs, then exactly one alert is raised for it.", async () => {
	const hook = receiver();
	const world = setup({ config, ports: { fetch: hook.fetch } });
	const key = await openWindow(world);
	world.advance(10);
	await world.deliver("slo.transition", breach, "server");
	world.advance(700);
	await world.harness.sweep();
	await world.harness.sweep();
	expect((await world.record("CF-OPERATIONS-06", key)).state).toBe("closed");
	expect(await alerts(world)).toHaveLength(1);
	expect(hook.calls).toHaveLength(1);
});

test("Given an unacknowledged breach, when the escalation time passes, then one further delivery is attempted and the level rises by one.", async () => {
	const hook = receiver();
	const world = setup({ config, ports: { fetch: hook.fetch } });
	await world.deliver("slo.transition", breach, "server");
	world.advance(901);
	await world.harness.sweep();
	await world.harness.sweep();
	const [alert] = await alerts(world);
	expect(alert).toMatchObject({ state: "escalated", data: { escalationLevel: 1 } });
	expect(hook.calls).toHaveLength(1);
});

test("a breach no window held is left to the notifier until it escalates", async () => {
	const hook = receiver();
	const world = setup({ config, ports: { fetch: hook.fetch } });
	await world.deliver("slo.transition", breach, "server");
	expect(await alerts(world)).toHaveLength(1);
	expect(hook.calls).toHaveLength(0);
});

test("Given a receiver that fails twice then answers 200, when retries run, then the alert holds three delivery records ending in sent.", async () => {
	const world = setup({ config, ports: { fetch: receiver([500, 503, 200]).fetch } });
	await world.deliver("slo.transition", breach, "server");
	world.advance(901);
	await world.harness.sweep();
	const [alert] = await alerts(world);
	expect(alert?.data.deliveries.map((delivery) => delivery.outcome)).toEqual(["failed", "failed", "sent"]);
});

test("Given an acknowledgement racing the escalation sweep, when both act, then one wins the compare-and-swap and no delivery follows the acknowledgement.", async () => {
	const hook = receiver();
	const world = setup({ config, ports: { fetch: hook.fetch } });
	await world.deliver("slo.transition", breach, "server");
	const [alert] = await alerts(world);
	const key = alert?.key ?? "";
	world.advance(901);
	const [acknowledged, escalated] = await Promise.all([world.harness.act(operator, "CF-OPERATIONS-07", key, "acknowledge", {}), world.harness.features.act("CF-OPERATIONS-07", key, "escalate", {})]);
	expect([acknowledged.ok, escalated.ok]).toEqual([true, false]);
	await world.harness.sweep();
	expect(hook.calls).toHaveLength(0);
});

const failed = { unit: "substrate-index-archive.service", result: "exit-code" };

test("Given a nightly backup unit that exits non-zero, when its alert event arrives, then one open incident names the unit and result.", async () => {
	const world = setup();
	await world.deliver("alert", failed);
	const incidents = await world.harness.features.list("CF-OPERATIONS-08");
	expect(incidents).toHaveLength(1);
	expect(incidents[0]).toMatchObject({ state: "open", data: failed });
});

test("Given the same failure repeating, when the alerts arrive, then occurrences rises and no second incident is created.", async () => {
	const world = setup();
	await world.deliver("alert", failed);
	world.advance(60);
	await world.deliver("alert", failed);
	expect(await world.harness.features.list("CF-OPERATIONS-08")).toHaveLength(1);
	expect(await world.harness.query(operator, "CF-OPERATIONS-08", "incident", { host: "local", unit: failed.unit })).toMatchObject({ ok: true, result: { state: "open", occurrences: 2 } });
});
