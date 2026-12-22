import { describe, expect, test } from "bun:test";
import { applySpacePlan, desiredSpaces, planSpaceProvisioning, planSpacesFromPort, type SpaceListPort } from "./space-plan.ts";

describe("XFD-73 space provisioning plan (dry-run)", () => {
	test("desired spaces are sub-<surface> per surface plus sub-shared, deduped", () => {
		expect(desiredSpaces(["omp", "muse", "shared", "Bad Surface", "omp"])).toEqual(["sub-omp", "sub-muse", "sub-shared"]);
		expect(desiredSpaces(["shared", "omp"])).toEqual(["sub-omp", "sub-shared"]);
	});

	test("plan diffs create vs exists against a fake Nexus port and provisions nothing", async () => {
		let createCalls = 0;
		const fakePort: SpaceListPort & { createSpace?: () => Promise<void> } = {
			listSpaces: async () => ["sub-omp", "sub-shared"],
			createSpace: async () => {
				createCalls += 1;
			},
		};
		const plan = await planSpacesFromPort(fakePort, ["omp", "muse"]);
		expect(plan.entries).toEqual([
			{ space: "sub-omp", action: "exists" },
			{ space: "sub-muse", action: "create" },
			{ space: "sub-shared", action: "exists" },
		]);
		expect(plan.creates).toBe(1);
		expect(createCalls).toBe(0);
	});

	test("invalid and non-substrate names are refused, never created", () => {
		const plan = planSpaceProvisioning(["sub-omp", "other-space", "sub-Bad_Name", "sub-"], []);
		expect(plan.entries.map((entry) => entry.action)).toEqual(["create", "refuse", "refuse", "refuse"]);
		expect(plan.refused).toBe(3);
	});

	test("the apply path is absent and refuses", () => {
		const outcome = applySpacePlan(planSpaceProvisioning(["sub-omp"], []));
		expect(outcome.ok).toBe(false);
		if (!outcome.ok) expect(outcome.reason).toContain("apply path absent");
	});
});
