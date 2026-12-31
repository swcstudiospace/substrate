import { describe, expect, test } from "bun:test";
import { MetricRegistry, type SloTarget } from "@substrate/observability";
import { SloNotifier } from "../../slo-notify.ts";
import { sloBudgetRows } from "./operations.ts";

const target: SloTarget = { kind: "ratio-floor", id: "emit.success", title: "Emit", statement: "", numerator: { metric: "emits", where: { stored: "true" } }, denominator: { metric: "emits", where: {} }, target: 0.9, minSamples: 10 };

describe("operations at the server", () => {
	test("an objective's budget is spent by its bad events and is not judged under the minimum sample count", () => {
		const registry = new MetricRegistry();
		const counter = registry.counter("emits");
		counter.add(7, { stored: "true" });
		counter.add(3, { stored: "false" });
		expect(sloBudgetRows(registry.snapshot(), [target])).toEqual([{ objective: "emit.success", window: "process-lifetime", total: 10, bad: 3, remaining: -2, sufficient: true }]);
		expect(sloBudgetRows(registry.snapshot(), [{ ...target, minSamples: 11 }])[0]?.sufficient).toBe(false);
	});

	test("while CF-OPERATIONS-07 owns delivery the notifier records the transition and posts no webhook", async () => {
		let posts = 0;
		const notifier = new SloNotifier({
			settings: { enabled: true, intervalS: 60, sustainS: 0, webhookUrl: "http://127.0.0.1:9/hook" },
			evaluate: () => ({ catalogue: [{ id: "emit.success", status: "breached", observed: 0.5, target: 0.9 }], planes: [], burn: [], capacity: [], breakers: {} }) as never,
			emit: async () => ({ stored: true }),
			records: {},
			fetchImpl: (async () => {
				posts += 1;
				return new Response();
			}) as unknown as typeof fetch,
			webhookOwned: () => true,
		});
		expect((await notifier.tick()).map((transition) => transition.webhook)).toEqual(["skipped"]);
		expect(posts).toBe(0);
	});
});
