import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type DeployReport, gateSatisfied, reportDeploy, flushDeployReports, type Plane } from "../../../../../cli/src/operations-host.ts";
import { rollbackBlockers, type RollbackData } from "./deploy.ts";
import { agent, commit, host, operator, setup } from "./testkit.ts";

const OLD = commit("a");
const NEW = commit("b");

test("a deploy a freeze refused is stored under the freeze stage", async () => {
	const world = setup();
	await world.harness.create(host, "CF-OPERATIONS-01", { host: "vps", commit: commit("b"), attemptId: "9", tag: "v2", previousCommit: null });
	const refused = await world.harness.act(host, "CF-OPERATIONS-01", `vps|${commit("b")}|9`, "refuse", { failedStage: "freeze" });
	expect(refused).toMatchObject({ ok: true, record: { state: "refused", data: { failedStage: "freeze" } } });
});

test("Given an enforced preflight refusal, when the attempt is reported, then it is refused with failedStage preflight and the previous release stays current.", async () => {
	const world = setup({ ports: { releaseCommit: () => OLD } });
	await world.harness.create(host, "CF-OPERATIONS-01", { host: "vps", commit: OLD, attemptId: "1", tag: "v1", previousCommit: null });
	await world.harness.act(host, "CF-OPERATIONS-01", `vps|${OLD}|1`, "publish", {});
	world.advance(60);
	await world.harness.create(host, "CF-OPERATIONS-01", { host: "vps", commit: NEW, attemptId: "2", tag: "v2", previousCommit: OLD });
	const refused = await world.harness.act(host, "CF-OPERATIONS-01", `vps|${NEW}|2`, "refuse", { failedStage: "preflight", preflightExit: 1 });
	expect(refused).toMatchObject({ ok: true, record: { state: "refused", data: { failedStage: "preflight" } } });
	expect(await world.harness.query(agent, "CF-OPERATIONS-01", "current", { host: "vps" })).toMatchObject({ ok: true, result: { commit: OLD } });
});

test("Given the server is restarting when the script reports, when it becomes healthy, then the queued report is stored once and a second send replays.", async () => {
	const world = setup({ ports: { releaseCommit: () => NEW } });
	const directory = mkdtempSync(join(tmpdir(), "ops-"));
	const spool = join(directory, "deploys");
	const report: DeployReport = { host: "vps", commit: NEW, attemptId: "7", tag: "v2", previousCommit: OLD, startedAt: world.at(), outcome: "publish" };
	const down: Plane = { act: async () => null, query: async () => null, report: async () => false };
	try {
		expect(await reportDeploy(spool, down, report)).toBe(1);
		expect(await flushDeployReports(spool, world.plane)).toBe(0);
		expect(await reportDeploy(spool, world.plane, report)).toBe(0);
		const stored = await world.harness.features.list("CF-OPERATIONS-01");
		expect(stored).toHaveLength(1);
		expect(stored[0]).toMatchObject({ state: "published", version: 2 });
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});

const passing = [{ id: "gate.boot", status: "pass", ms: 1 }];

test("Given a passing receipt for a commit, when deploy-release.sh deploys that commit inside the validity period, then the gate is satisfied without starting containers.", async () => {
	const world = setup();
	await world.harness.create(host, "CF-OPERATIONS-02", { commit: NEW, runName: "gate-1", checks: passing });
	world.advance(3600);
	expect(await gateSatisfied(world.plane, NEW)).toBe(true);
	world.advance(90_000);
	expect(await gateSatisfied(world.plane, NEW)).toBe(false);
});

test("Given a receipt whose checks contain one fail but claim a pass, when it is judged, then the state is failed.", async () => {
	const world = setup();
	await world.harness.create(host, "CF-OPERATIONS-02", { commit: NEW, runName: "gate-1", checks: [...passing, { id: "gate.health", status: "fail", ms: 2 }] });
	expect((await world.harness.features.act("CF-OPERATIONS-02", `${NEW}|gate-1`, "pass", {})).ok).toBe(false);
	expect((await world.record("CF-OPERATIONS-02", `${NEW}|gate-1`)).state).toBe("failed");
	expect(await gateSatisfied(world.plane, NEW)).toBe(false);
});

test("Given an all-pass receipt recorded by an agent surface, when that commit is deployed, then the gate still runs.", async () => {
	const world = setup();
	await world.harness.create(agent, "CF-OPERATIONS-02", { commit: NEW, runName: "gate-1", checks: passing });
	expect((await world.record("CF-OPERATIONS-02", `${NEW}|gate-1`)).state).toBe("passed");
	expect(await gateSatisfied(world.plane, NEW)).toBe(false);
});

const assessment = { host: "vps", fromCommit: NEW, toCommit: OLD, stepsOnlyInFrom: [{ step: 90, name: "drop_old_column", kind: "contract" }], installedUnitsNotInTarget: [] };
const ASSESSED = `vps|${NEW}|${OLD}`;

test("Given a contract migration applied by the current release, when rollback to an older release is assessed, then it is unsafe and names the step.", async () => {
	const world = setup();
	await world.harness.create(host, "CF-OPERATIONS-03", assessment);
	const record = await world.record<RollbackData>("CF-OPERATIONS-03", ASSESSED);
	expect(record.state).toBe("unsafe");
	expect(rollbackBlockers(record.data)).toEqual(["contract step 90 drop_old_column"]);
});

test("Given an unsafe verdict, when the requester tries to override it, then the action is refused.", async () => {
	const world = setup();
	await world.harness.create(host, "CF-OPERATIONS-03", assessment);
	const requester = { ...host, isOperator: true };
	expect((await world.harness.act(requester, "CF-OPERATIONS-03", ASSESSED, "override", { reason: "urgent" })).ok).toBe(false);
	expect((await world.record("CF-OPERATIONS-03", ASSESSED)).state).toBe("unsafe");
	expect(await world.harness.act(operator, "CF-OPERATIONS-03", ASSESSED, "override", { reason: "urgent" })).toMatchObject({ ok: true, record: { state: "overridden" } });
});

test("Given a rollback whose health answers 200 with index false, when execution is reported, then the assessment does not become executed.", async () => {
	const world = setup({ ports: { releaseCommit: () => OLD }, substrate: { health: async () => ({ index: false, eventsWritable: true, planes: {} }) } });
	await world.harness.create(host, "CF-OPERATIONS-03", { ...assessment, stepsOnlyInFrom: [] });
	world.advance(5);
	await world.harness.create(host, "CF-OPERATIONS-01", { host: "vps", commit: OLD, attemptId: "9", tag: "rollback", previousCommit: NEW });
	await world.harness.act(host, "CF-OPERATIONS-01", `vps|${OLD}|9`, "publish", {});
	await world.harness.sweep();
	expect((await world.record("CF-OPERATIONS-03", ASSESSED)).state).toBe("safe");
});
