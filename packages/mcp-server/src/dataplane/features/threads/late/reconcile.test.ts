import { expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { DIVERGENCE, reconcileModules } from "./reconcile.ts";
import { config, NOW, omp, recordsOf } from "./testkit.ts";

const columns = ["binding_id", "source", "external_id", "thread_id", "state", "bound_at"];

async function setup() {
	const binding = { threadId: "other-thread", boundAt: 1 };
	const send = async () => Response.json([{ schema: { elements: columns.map((name) => ({ name: { some: name } })) }, rows: [["b1", "substrate", "room:g", binding.threadId, "bound", binding.boundAt]] }]);
	const harness = testHarness([recordsOf("CF-THREADS-01", "bound"), ...reconcileModules(send)], { now: () => NOW, config: config({ spacetime: { mode: "on", database: "db", token: "t" } }) });
	await harness.create(omp, "CF-THREADS-01", { key: "substrate|room:g", source: "substrate", externalId: "room:g", room: "room-1", inbox: "inbox-1" });
	return { binding, harness };
}

test("Given a mismatched thread id, then one finding is raised and re-sweeps add none.", async () => {
	const { harness } = await setup();
	await harness.sweep();
	await harness.sweep();
	const findings = await harness.features.list(DIVERGENCE);
	expect(findings).toHaveLength(1);
	expect(findings[0]).toMatchObject({ state: "detected", data: { kind: "mismatch", connectorThreadId: "other-thread" } });
});

test("Given a rebind during the sweep, then the finding is closed rather than applied to the new binding.", async () => {
	const { harness, binding } = await setup();
	await harness.sweep();
	binding.boundAt = 2;
	binding.threadId = "room-1";
	await harness.sweep();
	const findings = await harness.features.list(DIVERGENCE);
	expect(findings).toHaveLength(1);
	expect(findings[0]).toMatchObject({ state: "repaired", data: { closedBecause: "rebound", connectorThreadId: "other-thread" } });
});
