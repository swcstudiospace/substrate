import { describe, expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { omp, World } from "./testkit.ts";
import { warningModule } from "./warnings.ts";

const BANK = "sub-topic-ct2-warnings";
const call = { sessionId: "s1", tool: "bash", args: "git push --force origin main" };

async function setup() {
	const world = new World();
	world.document(BANK, "w1", "never run bash git push --force origin main: it rewrote history");
	const harness = testHarness([warningModule(world.ports)]);
	const run = async () => {
		const made = await harness.create(omp, "CF-MEMORY-28", call);
		const key = made.ok ? made.record.key : "";
		const presented = await harness.act(omp, "CF-MEMORY-28", key, "present");
		return { made, presented, record: await harness.features.get<{ warningEntryIds: string[]; deliveredBeforeCall: boolean }>("CF-MEMORY-28", key) };
	};
	return { world, harness, run };
}

describe("CF-MEMORY-28", () => {
	test("Given a recorded warning about a command, when that command is about to run, then the warning precedes it", async () => {
		const { run } = await setup();
		expect((await run()).record).toMatchObject({ state: "WARNED", data: { warningEntryIds: ["w1"], deliveredBeforeCall: true } });
	});

	test("Given Hindsight slow, when the deadline passes, then the call is not blocked", async () => {
		const { world, run } = await setup();
		world.hindsight.recallDelayMs[BANK] = 5_000;
		const started = performance.now();
		expect((await run()).record?.state).toBe("SKIPPED");
		expect(performance.now() - started).toBeLessThan(3_000);
	});

	test("Given the same call retried, when matched again, then the warning is not repeated", async () => {
		const { harness, run } = await setup();
		await run();
		const again = await run();
		expect(again.made).toMatchObject({ replayed: true });
		expect(harness.emitted.filter((emitted) => JSON.stringify(emitted).includes("memory.warning.delivered"))).toHaveLength(1);
	});
});
