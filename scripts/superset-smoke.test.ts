/** XFD-50: the query smoke as `bun run verify` runs it, with no twin and with one. The last test is the live one; it skips without a twin. */
import { afterAll, describe, expect, test } from "bun:test";
import { createSupersetPort } from "../packages/mcp-server/src/planes/superset.ts";
import { fakeSuperset, type FakeSupersetData, READ_ONLY_DATABASE } from "../packages/mcp-server/src/superset/fake-superset.test-support.ts";
import { main, runSmoke, smokeSettings } from "./superset-smoke.ts";
import { GATE_STEPS, SKIP_GATE_ENV_VARS, skipNote } from "./verify.ts";

const closing: (() => void)[] = [];
afterAll(() => {
	for (const close of closing) close();
});
async function smoke(data: FakeSupersetData) {
	const superset = fakeSuperset(data);
	closing.push(superset.stop);
	return runSmoke(createSupersetPort(superset.settings));
}
const ON = { SUBSTRATE_SUPERSET: "on", SUBSTRATE_SUPERSET_URL: "http://127.0.0.1:1", SUBSTRATE_SUPERSET_USER: "u", SUBSTRATE_SUPERSET_PASSWORD: "p" };

describe("verify with no twin", () => {
	test("the smoke skips clean, and verify names the variable that explains the skip", async () => {
		expect(smokeSettings({})).toBeNull();
		expect(await runSmoke(null)).toMatchObject({ outcome: "skipped" });
		expect(GATE_STEPS.find((step) => step.id === "tests")?.argv).toEqual(["bun", "test"]);
		expect(SKIP_GATE_ENV_VARS).toContain("SUBSTRATE_TEST_SUPERSET");
		expect(skipNote({ pass: 1, skip: 1, fail: 0 }, {})).toContain("SUBSTRATE_TEST_SUPERSET");
	});

	test("a deployment's own settings never start it: the test flag is needed too", () => {
		expect(smokeSettings(ON)).toBeNull();
		expect(smokeSettings({ ...ON, SUBSTRATE_TEST_SUPERSET: "on" })).toMatchObject({ username: "u" });
	});
});

describe("verify with a twin", () => {
	test("passes when the query returns rows", async () => {
		expect(await smoke({})).toEqual({ outcome: "passed", rows: 23 });
	});

	test("fails on no rows, a down Superset, a writable or non-derived database, and a dataset outside the role", async () => {
		expect(await smoke({ rows: 0 })).toEqual({ outcome: "failed", problems: ["query: wh_v_sync_lag returned no rows"] });
		const down = await smoke({ down: true });
		expect(down).toMatchObject({ outcome: "failed", problems: expect.arrayContaining(["health: superset 500"]) });
		expect(JSON.stringify(down)).not.toContain("wh_events");
		expect(await smoke({ databases: [{ ...READ_ONLY_DATABASE, allow_dml: true }, { ...READ_ONLY_DATABASE, database_name: "index", backend: "postgresql" }], datasets: ["wh_v_sync_lag", "wh_memory"] })).toEqual({
			outcome: "failed",
			problems: ["database substrate_warehouse: is not read-only", "database index: postgresql is not a derived store", "dataset wh_memory: is outside the service role"],
		});
		expect(await smoke({ databases: [{ database_name: "w", backend: "databend" }] })).toMatchObject({ outcome: "failed", problems: ["database w: is not read-only"] });
		expect(await smoke({ databases: [] })).toMatchObject({ outcome: "failed", problems: ["databases: none is registered"] });
	});
});

test("invalid twin settings throw from smokeSettings and the CLI fails", async () => {
	const bad = { SUBSTRATE_TEST_SUPERSET: "on", SUBSTRATE_SUPERSET: "on" };
	expect(() => smokeSettings(bad)).toThrow("SUBSTRATE_SUPERSET_USER");
	expect(await main(bad)).toBe(1);
});

test("a writable database past the first page is still found", async () => {
	const databases = Array.from({ length: 101 }, (_, i) => ({ ...READ_ONLY_DATABASE, database_name: `db-${i}`, ...(i === 100 ? { allow_dml: true } : {}) }));
	expect(await smoke({ databases })).toMatchObject({ outcome: "failed", problems: ["database db-100: is not read-only"] });
});

let live: ReturnType<typeof smokeSettings> = null;
let liveError: unknown = null;
try {
	live = smokeSettings(process.env);
} catch (cause) {
	liveError = cause;
}
test.skipIf(liveError === null)("both live flags on but settings unloadable fails, not skips", () => {
	throw liveError;
});
test.skipIf(live === null)("the live twin answers read-only and one dataset query returns rows", async () => {
	expect(await runSmoke(live === null ? null : createSupersetPort(live))).toMatchObject({ outcome: "passed" });
}, 60_000);
