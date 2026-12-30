import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SubstrateEvent } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import { MetricRegistry } from "@substrate/observability";
import { cardinality } from "./cardinality.ts";
import { OMP, OPERATOR, at, clock, event } from "./fixtures.testkit.ts";
import { flightRecorderModule } from "./recorder.ts";

const dir = await mkdtemp(join(tmpdir(), "recorder-test-"));
afterAll(() => rm(dir, { recursive: true, force: true }));

const alert = (id: string, offset: number) => event(id, { kind: "warning", ts: at(offset), payload: { alert: "ledger.divergence" } });

function recorder(ledger: SubstrateEvent[]) {
	const artefacts = new Map<string, string>();
	return testHarness([flightRecorderModule({ dir })], {
		ledger,
		now: clock().now,
		substrate: {
			dataPlaneCounts: () => ({ bankTree: null, toolReceipts: null }),
			fabricOutboxLag: async () => ({ pending: 4, oldestCreatedAt: null, relayDrained: false }),
			artefactPut: async (_surface, input) => {
				artefacts.set("sha256:bundle", String(input.content_base64));
				return { status: 200, body: { ok: true, digest: "sha256:bundle" } };
			},
			artefactGet: async () => ({ status: 200, body: { content_base64: artefacts.get("sha256:bundle") } }),
		},
	});
}

describe("flight recorder", () => {
	test("Given a ledger alert, when frozen, then the preceding minutes are in the bundle.", async () => {
		const fired = alert("alert-1", 0);
		const h = recorder([fired, event("before", { ts: at(-300) }), event("long-ago", { ts: at(-7200) })]);
		await h.observe(fired);
		await h.sweep();
		const [record] = await h.features.list("CF-OBSERVABILITY-11");
		expect(record?.state).toBe("exported");
		const read = await h.query(OPERATOR, "CF-OBSERVABILITY-11", "bundle", { key: record?.key ?? "" });
		const bundle = read.ok ? String((read.result as { bundle: string }).bundle) : "";
		expect(bundle).toContain('"before"');
		expect(bundle).not.toContain('"long-ago"');
		expect((await h.query(OMP, "CF-OBSERVABILITY-11", "bundle", { key: record?.key ?? "" })).ok).toBe(false);
	});

	test("events written after the alert never push the preceding minutes out of the bundle", async () => {
		const fired = alert("alert-1", 0);
		const later = Array.from({ length: 600 }, (_, i) => event(`after-${i}`, { ts: at(1 + i) }));
		const h = recorder([...later, fired, event("before", { ts: at(-300) })]);
		await h.observe(fired);
		await h.sweep();
		const [record] = await h.features.list("CF-OBSERVABILITY-11");
		const read = await h.query(OPERATOR, "CF-OBSERVABILITY-11", "bundle", { key: record?.key ?? "" });
		expect(read.ok ? String((read.result as { bundle: string }).bundle) : "").toContain('"before"');
	});

	test("Given ten alerts for one cause, when capturing, then they share one bundle.", async () => {
		const ledger = Array.from({ length: 10 }, (_, i) => alert(`alert-${i}`, i));
		const h = recorder(ledger);
		for (const fired of ledger) await h.observe(fired);
		expect(await h.features.list("CF-OBSERVABILITY-11")).toHaveLength(1);
	});
});

describe("cardinality governor", () => {
	const KEY = "substrate.tokens:60";

	async function governed() {
		const time = clock();
		const budgets = cardinality();
		const h = testHarness([budgets.module], { now: time.now });
		await h.create(OPERATOR, "CF-OBSERVABILITY-12", { metric: "substrate.tokens", maxSeries: 2, guardedLabels: ["graph_id"], holdSeconds: 100, windowSeconds: 60 });
		const record = async (graph: string, value = 1) => {
			const reply = await h.query(OPERATOR, "CF-OBSERVABILITY-12", "record", { key: KEY, labels: { graph_id: graph }, value });
			return reply.ok ? (reply.result as { labels: Record<string, string> }).labels["graph_id"] : undefined;
		};
		return { h, time, record, guard: budgets.guard };
	}

	test("the server's own metrics are emitted through the budget", async () => {
		const { guard } = await governed();
		const registry = new MetricRegistry();
		registry.labelGuard = guard;
		const tokens = registry.counter("substrate.tokens");
		for (const graph of ["g1", "g2", "g3", "g4"]) tokens.add(1, { graph_id: graph });
		const [snapshot] = registry.snapshot();
		const points = snapshot?.kind === "counter" ? snapshot.points.map((point) => [point.attributes["graph_id"], point.value]) : [];
		expect(points).toEqual([["g1", 1], ["g2", 1], ["_other", 2]]);
	});

	test("a surface cannot spend the server's series budget", async () => {
		const { h } = await governed();
		expect((await h.query(OMP, "CF-OBSERVABILITY-12", "record", { key: KEY, labels: { graph_id: "g1" } })).ok).toBe(false);
	});

	test("Given a new graph id beyond the budget, when recorded, then it lands in an other series and totals stay correct.", async () => {
		const { h, record } = await governed();
		expect([await record("g1", 2), await record("g2", 3), await record("g3", 5)]).toEqual(["g1", "g2", "_other"]);
		const totals = await h.query(OMP, "CF-OBSERVABILITY-12", "totals", { key: KEY });
		const series = totals.ok ? (totals.result as { series: Array<{ value: number }> }).series : [];
		expect(series.reduce((sum, entry) => sum + entry.value, 0)).toBe(10);
	});

	test("Given series fall, when the hold passes, then full labels return.", async () => {
		const { h, time, record } = await governed();
		for (const graph of ["g1", "g2", "g3"]) await record(graph);
		await h.sweep();
		await h.sweep();
		expect((await h.features.get("CF-OBSERVABILITY-12", KEY))?.state).toBe("limiting");
		time.advance(120);
		await h.sweep();
		expect(await record("g4")).toBe("_other");
		time.advance(101);
		await h.sweep();
		expect(await record("g5")).toBe("g5");
	});
});
