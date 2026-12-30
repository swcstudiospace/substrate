/** Shared-file contracts of the data plane: the gate switches and what an elevation has to name. */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { elevationOperation } from "./mcp-http.ts";

describe("data plane wiring", () => {
	test("every gate is off unless its own flag says shadow or enforce", () => {
		const off = loadConfig({ SUBSTRATE_DATAPLANE: "on" });
		expect([off.loopRetryHold, off.loopBudgetHold, off.planningWriteGate, off.planningLandingGate]).toEqual(["off", "off", "off", "off"]);
		const on = loadConfig({ SUBSTRATE_LOOP_RETRY_HOLD: "shadow", SUBSTRATE_LOOP_BUDGET_HOLD: "Enforce", SUBSTRATE_PLANNING_WRITE_GATE: "enforce", SUBSTRATE_PLANNING_LANDING_GATE: "yes" });
		expect([on.loopRetryHold, on.loopBudgetHold, on.planningWriteGate, on.planningLandingGate]).toEqual(["shadow", "enforce", "enforce", "off"]);
	});

	test("an elevation for a data plane call names the feature and action, never the generic tool", () => {
		expect(elevationOperation({ id: 1, tool: "dataplane_act", args: { feature: "CF-IDENTITY-07", action: "approve" } })).toBe("CF-IDENTITY-07.approve");
		expect(elevationOperation({ id: 1, tool: "dataplane_query", args: { feature: "CF-CORE-01", query: "list" } })).toBe("CF-CORE-01.list");
		expect(elevationOperation({ id: 1, tool: "memory_forget_commit", args: {} })).toBe("memory_forget_commit");
	});
});
