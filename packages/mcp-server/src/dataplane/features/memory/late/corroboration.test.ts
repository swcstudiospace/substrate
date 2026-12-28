import { describe, expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { corroborationModule } from "./corroboration.ts";
import { codex, entry, muse, omp, World } from "./testkit.ts";

const claim = { scope: "global", kind: "fact", subject: "db.port" };

function setup() {
	const world = new World();
	const harness = testHarness([corroborationModule], { substrate: world.substrate() });
	const assert = (id: string, writer: "omp" | "muse" | "codex", text: string, sourceEvent: string) => {
		world.entries.push(entry({ id, writer, text, subject: claim.subject, source_event: sourceEvent }));
		return harness.create(writer === "omp" ? omp : writer === "muse" ? muse : codex, "CF-MEMORY-16", { ...claim, entryId: id });
	};
	const recall = () => harness.query(omp, "CF-MEMORY-16", "recall", claim);
	const supersede = (id: string) => {
		const found = world.entries.find((held) => held.id === id);
		if (found) found.superseded_by = "newer";
	};
	return { assert, recall, supersede };
}

describe("CF-MEMORY-16", () => {
	test("Given two surfaces with separate source events, when recalled, then the hit shows two sources", async () => {
		const { assert, recall } = setup();
		await assert("a", "omp", "port is 5432", "ev-a");
		await assert("b", "muse", "port is 5432", "ev-b");
		expect(await recall()).toMatchObject({ result: { state: "CORROBORATED", sources: ["omp", "muse"] } });
	});

	test("Given one surface copying another surface memory, when counted, then it adds no source", async () => {
		const { assert, recall } = setup();
		await assert("a", "omp", "port is 5432", "ev-a");
		await assert("b", "muse", "port is 5432", "a");
		expect(await recall()).toMatchObject({ result: { state: "SINGLE", sources: ["omp"] } });
	});

	test("a copy asserted before its original adds no source", async () => {
		const { assert, recall } = setup();
		// The copy's entry id sorts first, so it is taken first even when both land in one millisecond.
		await assert("b", "muse", "port is 5432", "z-original");
		await assert("z-original", "omp", "port is 5432", "ev-a");
		expect(await recall()).toMatchObject({ result: { state: "SINGLE", sources: ["omp"] } });
	});

	test("a source's later dissent is counted once its first assertion is superseded", async () => {
		const { assert, recall, supersede } = setup();
		await assert("a", "omp", "port is 5432", "ev-a");
		await assert("b", "muse", "port is 5432", "ev-b");
		supersede("b");
		await assert("c", "muse", "port is 6432", "ev-c");
		expect(await recall()).toMatchObject({ result: { state: "CONTESTED", sources: ["omp"], contradicting: ["muse"] } });
	});

	test("Given simultaneous assert and dissent, when both commit, then the claim is CONTESTED", async () => {
		const { assert, recall } = setup();
		await assert("a", "omp", "port is 5432", "ev-a");
		await Promise.all([assert("b", "muse", "port is 5432", "ev-b"), assert("c", "codex", "port is 6432", "ev-c")]);
		expect(await recall()).toMatchObject({ result: { state: "CONTESTED" } });
	});
});
