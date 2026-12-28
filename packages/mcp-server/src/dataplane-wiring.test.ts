/**
 * The data plane's server-side wiring: consumer-lag admission reaches the optional producers, the control-plane steering
 * layer is built only when opted into, dropped bank retains have a replay target, and a promoted flag keeps being
 * compared so its promotion can still be reverted.
 */
import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { EVENTS_ADMISSION } from "./dataplane/features/events/index.ts";
import { storeEndpointsOf } from "./fabric/governance.ts";
import { Substrate } from "./service.ts";
import { SUPERSET_ALERT_SUBJECT } from "./superset/alert-bridge.ts";

const opened: Substrate[] = [];
afterEach(async () => {
	EVENTS_ADMISSION.shedding([]);
	for (const substrate of opened.splice(0)) await substrate.drainPendingEvents(0, { abandon: true });
});

function substrateWith(env: Record<string, string>): Substrate {
	const substrate = new Substrate(loadConfig(env), { index: null, greptime: null });
	opened.push(substrate);
	return substrate;
}

const CONTROL = { SUBSTRATE_SPACETIME_CONTROL: "write", SUBSTRATE_SPACETIME_CONTROL_DB: "control", SUBSTRATE_SPACETIME_CONTROL_TOKEN: "test-token" };

describe("data plane server wiring", () => {
	test("a lagging consumer defers optional outbox publishes and leaves ledger events alone", () => {
		const substrate = substrateWith({});
		EVENTS_ADMISSION.shedding([{ consumer: "slow", filterSubjects: [], sampleEvery: 1_000_000 }]);
		// The first message of a sample is the one that passes.
		substrate.outboxShedGate.admits(SUPERSET_ALERT_SUBJECT);
		expect(substrate.outboxShedGate.admits(SUPERSET_ALERT_SUBJECT)).toBe(false);
		EVENTS_ADMISSION.shedding([]);
		expect(substrate.outboxShedGate.admits(SUPERSET_ALERT_SUBJECT)).toBe(true);
	});

	test("the control-plane steering layer exists only when opted into, and its store is reported", () => {
		expect(substrateWith({}).spacetimeControl).toBeNull();
		const substrate = substrateWith(CONTROL);
		expect(substrate.spacetimeControl).not.toBeNull();
		expect(Object.keys(storeEndpointsOf(substrate.config, null))).toContain("spacetimedb-cloud");
		expect(() => loadConfig({ SUBSTRATE_SPACETIME_CONTROL: "write" })).toThrow("SUBSTRATE_SPACETIME_CONTROL_DB");
	});

	test("dropped bank retains have a replay target only while the bank tree is on", () => {
		expect(substrateWith({}).bankReplayTarget()).toBeNull();
		expect(substrateWith({ SUBSTRATE_BANK_TREE: "shadow" }).bankReplayTarget()).not.toBeNull();
	});

	test("a promoted flag is still compared while it is enforced", async () => {
		const substrate = substrateWith({ SUBSTRATE_LEASE_FENCE: "shadow" });
		const promoted = { runs: () => true, features: () => ({ list: async () => [{ state: "ENFORCING" }] }) };
		Object.defineProperty(substrate, "dataplane", { value: promoted });
		const note = spyOn(substrate["shadowComparisons"], "note").mockImplementation(() => undefined);
		const outcome = await substrate.emitFenceCheck("omp", { graph_id: "g", node_id: "n", session_id: "s", fence: { epoch: 1 } });
		expect(outcome.refusal?.["error"]).toBe("fence.unavailable");
		expect(note.mock.calls[0]?.[0]).toBe("SUBSTRATE_LEASE_FENCE");
		Object.defineProperty(substrate, "dataplane", { value: null });
	});
});
