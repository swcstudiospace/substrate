import { describe, expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { COMPLETENESS_MODULE, composeWithCompleteness } from "./completeness.ts";
import { named } from "./testkit.ts";

const ID = "CF-SUBSTRATE-12";

describe(ID, () => {
	test("Given a plane down, when a brief is composed, then it is named with a reason", async () => {
		const h = testHarness([COMPLETENESS_MODULE]);
		const composed = await composeWithCompleteness(
			h.features,
			"request-1",
			[
				{ plane: "index", read: async () => ["row"] },
				{
					plane: "hindsight",
					read: async () => {
						throw new Error("connect failed to a private address");
					},
				},
				{ plane: "docs" },
			],
			1000,
		);
		expect(composed.state).toBe("PARTIAL");
		expect(composed.missingPlanes).toEqual([
			{ plane: "hindsight", reason: "down" },
			{ plane: "docs", reason: "skipped" },
		]);
		expect(named(h.emitted, "substrate.response.partial")).toHaveLength(1);
		expect(JSON.stringify(h.emitted)).not.toContain("private address");
	});

	test("Given a plane up with no rows, when composed, then the answer is COMPLETE", async () => {
		const h = testHarness([COMPLETENESS_MODULE]);
		const composed = await composeWithCompleteness(h.features, "request-2", [{ plane: "index", read: async () => [] }], 1000);
		expect(composed.state).toBe("COMPLETE");
		expect((await h.features.get(ID, "request-2"))?.state).toBe("COMPLETE");
	});

	test("Given a plane answering after its deadline, when the response is sent, then it is PARTIAL", async () => {
		const h = testHarness([COMPLETENESS_MODULE]);
		const late = Promise.withResolvers<string[]>();
		const composed = await composeWithCompleteness(h.features, "request-3", [{ plane: "ledger", read: () => late.promise }], 5);
		late.resolve([]);
		expect(composed).toMatchObject({ state: "PARTIAL", missingPlanes: [{ plane: "ledger", reason: "timeout" }] });
	});
});
