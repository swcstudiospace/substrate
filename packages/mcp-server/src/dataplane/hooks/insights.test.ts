import { expect, test } from "bun:test";
import { DigestBoard } from "../../memory-digest.ts";
import type { FeatureEngine } from "../engine/engine.ts";
import { kit, omp } from "../features/insights/testkit.ts";
import { loadSubscriptions } from "./insights.ts";

test("a cancelled subscription the boot seed restored is taken off the board", async () => {
	const h = kit();
	const made = await h.create(omp, "CF-INSIGHTS-09", { scope: "global" });
	if (!made.ok) throw new Error(made.error);
	await h.act(omp, "CF-INSIGHTS-09", made.record.key, "cancel");
	const board = new DigestBoard(new Map([["omp", [{ scope: "global", kinds: [], subject_prefix: null, since: new Date(h.clock).toISOString() }]]]));
	const engine = { serverContext: () => ({ features: h.features, lock: h.lock, deps: { now: () => new Date(h.clock) } }) } as unknown as FeatureEngine;
	await loadSubscriptions(engine, board, "omp");
	expect(board.list("omp")).toEqual([]);
});
