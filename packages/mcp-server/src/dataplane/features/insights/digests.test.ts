import { expect, test } from "bun:test";
import { DAY, HOUR } from "./shared.ts";
import { answer, kit, omp } from "./testkit.ts";

const A = { graph_id: "g1", node_id: "a", age_s: 1 };
const B = { graph_id: "g1", node_id: "b", age_s: 1 };
const C = { graph_id: "g1", node_id: "c", age_s: 1 };

async function scheduled() {
	const h = kit();
	await h.create(omp, "CF-INSIGHTS-01", { insightId: "stale-leases", everySeconds: 3600 });
	const made = await h.create(omp, "CF-INSIGHTS-04", { insightIds: ["stale-leases", "loop-cost"], everySeconds: DAY / 1000 });
	if (!made.ok) throw new Error(made.error);
	h.ports.run = async () => answer([A, B]);
	h.advance(HOUR);
	await h.sweep();
	h.ports.run = async () => answer([B, C]);
	h.advance(HOUR);
	await h.sweep();
	h.advance(DAY);
	return { h, key: made.record.key };
}

test("Given two snapshots in a period, when the digest composes, then each section reports rows added and removed between them.", async () => {
	const { h, key } = await scheduled();
	await h.sweep();
	const read = await h.act(omp, "CF-INSIGHTS-04", key, "fetch");
	expect(read.ok && read.record.data).toMatchObject({ edition: { sections: [{ insightId: "stale-leases", added: 1, removed: 1 }], missing: ["loop-cost"] } });
});

test("Given two server processes reach the period end together, when both compose, then one edition exists.", async () => {
	const { h, key } = await scheduled();
	await Promise.all([h.features.act("CF-INSIGHTS-04", key, "compose"), h.features.act("CF-INSIGHTS-04", key, "compose")]);
	expect(h.emitted.filter((entry) => entry.action === "insights.digest.ready")).toHaveLength(1);
});
