import { expect, test } from "bun:test";
import { loadConfig } from "../../../config.ts";
import { HtilBus, InMemoryHtilBusDriver } from "../../../loop-htil-bus.ts";
import { commit, digest, host, operator, setup } from "./testkit.ts";

const DAY = 86_400;
const offbox = { host: "vps", timer: "substrate-offbox-backup.timer", periodSeconds: DAY, graceSeconds: 3600 };
const JOB = `vps|${offbox.timer}`;

test("Given an enabled offbox backup timer that has not succeeded for two days, when the sweep runs, then its contract is overdue.", async () => {
	const world = setup();
	await world.harness.create(host, "CF-OPERATIONS-09", offbox);
	await world.deliver("operations.unit.run", { host: "vps", unit: "substrate-offbox-backup.service", timer: offbox.timer, result: "success", finishedAt: world.at() });
	expect((await world.record("CF-OPERATIONS-09", JOB)).state).toBe("fresh");
	world.advance(2 * DAY);
	await world.harness.sweep();
	expect((await world.record("CF-OPERATIONS-09", JOB)).state).toBe("overdue");
});

test("Given a timer in the repository that is not installed, when the doctor reports, then it stays unobserved and is listed, not counted fresh.", async () => {
	const world = setup();
	await world.harness.create(host, "CF-OPERATIONS-09", offbox);
	await world.harness.sweep();
	expect(await world.harness.query(operator, "CF-OPERATIONS-09", "summary", { host: "vps" })).toMatchObject({ ok: true, result: { unobserved: [offbox.timer], fresh: [] } });
});

const anchor = { host: "vps", unit: "substrate-anchor.service", commit: commit("b") };
const UNIT = "vps|substrate-anchor.service";
const file = (path: string, releaseSha256: string | null, installedSha256: string | null) => ({ path, releaseSha256, installedSha256 });

test("Given a release that changes the anchor service while the installed copy is older, when digests are reported after deploy, then that unit is drifted.", async () => {
	const world = setup();
	await world.deliver("operations.unit.digests", { ...anchor, files: [file(anchor.unit, digest("b"), digest("a"))] });
	expect((await world.record("CF-OPERATIONS-10", UNIT)).state).toBe("drifted");
});

test("Given an accepted local drop-in, when the release's unit changes, then the acceptance lapses and the unit is drifted again.", async () => {
	const world = setup();
	const dropIn = file(`${anchor.unit}.d/local.conf`, null, digest("c"));
	await world.deliver("operations.unit.digests", { ...anchor, files: [file(anchor.unit, digest("a"), digest("a")), dropIn] });
	await world.harness.act(operator, "CF-OPERATIONS-10", UNIT, "accept", { reason: "host paths" });
	await world.harness.sweep();
	expect((await world.record("CF-OPERATIONS-10", UNIT)).state).toBe("accepted");
	world.advance(60);
	await world.deliver("operations.unit.digests", { ...anchor, files: [file(anchor.unit, digest("b"), digest("a")), dropIn] });
	expect((await world.record("CF-OPERATIONS-10", UNIT)).state).toBe("drifted");
});

async function overdueQuestion() {
	const driver = new InMemoryHtilBusDriver();
	let world: ReturnType<typeof setup> | null = null;
	const htilBus = (options: ConstructorParameters<typeof HtilBus>[1]) => new HtilBus(driver, { ...options, ...(world === null ? {} : { now: world.now }) });
	world = setup({ config: { htil: { ...loadConfig({}).htil, escalation: true } }, substrate: { index: { htilBus } } });
	const { item } = await htilBus({}).ask({ project: "acme", graph_id: "g1", header: "Deploy", question: "Proceed?", blocking: true });
	world.advance(5 * DAY);
	return { world, level: async () => (await driver.getQuestion(item.question_id))?.askers[0]?.route?.level };
}

test("Given a blocking question past its due time and nobody calling htil_sweep, when the interval passes, then it is escalated one step.", async () => {
	const { world, level } = await overdueQuestion();
	await world.harness.sweep();
	expect(await level()).toBe(1);
});

test("Given a manual sweep racing a scheduled one, when both run in one window, then each question is escalated once.", async () => {
	const { world, level } = await overdueQuestion();
	const windowStart = new Date(Math.floor(world.now().getTime() / 900_000) * 900_000).toISOString();
	await Promise.all([world.harness.create(operator, "CF-OPERATIONS-11", { windowStart }), world.harness.sweep()]);
	expect(await level()).toBe(1);
	expect((await world.record("CF-OPERATIONS-11", windowStart)).state).toBe("completed");
});
