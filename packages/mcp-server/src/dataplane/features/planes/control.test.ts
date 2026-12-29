import { describe, expect, test } from "bun:test";
import { CONSOLIDATION, consolidationModule, type EpisodeData } from "./consolidation.ts";
import { actions, HOUR, MINUTE, OPERATOR, read, record, world } from "./fixtures.testkit.ts";
import type { PlanesPort } from "./port.ts";
import { PlaneSuspensions, SUSPENSION, suspensionModule } from "./suspension.ts";

function broken() {
	const rounds: string[] = [];
	const port: PlanesPort = {
		consolidation: {
			banks: () => ["notes"],
			read: async () => ({ failedUnits: 2, failedOperations: 0 }),
			recover: async (bank) => {
				rounds.push(bank);
			},
		},
	};
	return { ...world([consolidationModule], { port }), rounds };
}

describe("CF-PLANES-01 consolidation episodes", () => {
	test("Given two recovery rounds then a restart, when the watch runs, then the stored count is two and the budget is not reset.", async () => {
		const w = broken();
		await w.h.sweep();
		await w.h.sweep();
		w.advance(11 * MINUTE);
		await w.h.sweep();
		// A restarted server holds nothing but the stored record.
		await w.h.sweep();
		const [episode] = await w.h.features.list<EpisodeData>(CONSOLIDATION);
		expect(episode?.data.attempts).toBe(2);
		expect(episode?.data.budget).toBe(3);
		expect(w.rounds).toHaveLength(2);
	});

	test("Given two server processes read one failing bank, when both try to recover, then one round runs.", async () => {
		const w = broken();
		const episode = record(await w.h.features.create<EpisodeData>(CONSOLIDATION, { bank: "notes", startedAt: new Date(w.now()).toISOString() }));
		const input = { failedUnits: 2, failedOperations: 0 };
		await Promise.all([w.h.features.act(CONSOLIDATION, episode.key, "recover", input), w.h.features.act(CONSOLIDATION, episode.key, "recover", input)]);
		expect(w.rounds).toEqual(["notes"]);
		expect((await read<EpisodeData>(w.h, CONSOLIDATION, episode.key)).data.attempts).toBe(1);
	});
});

function suspended(state: { up: boolean }) {
	const view = new PlaneSuspensions();
	const port: PlanesPort = {
		suspension: {
			classify: (plane) => (plane === "greptime" ? "derived" : "unconfigured"),
			probe: async () => state.up,
			lag: async () => ({ lagSeconds: 1, budgetSeconds: 60 }),
		},
	};
	return { ...world([suspensionModule(view)], { port }), view };
}

const request = { plane: "greptime", requestId: "r1", reason: "writes are corrupting rows" };

describe("CF-PLANES-02 plane suspension", () => {
	test("Given a suspended plane, when a caller would use it, then the call settles as skipped without touching the port.", async () => {
		const w = suspended({ up: true });
		record(await w.h.create(OPERATOR, SUSPENSION, request));
		let touched = 0;
		const result = await w.view.call("greptime", async () => {
			touched += 1;
		});
		expect(result).toEqual({ skipped: true });
		expect(touched).toBe(0);
	});

	test("Given a request naming the index, when submitted, then it is rejected and nothing changes.", async () => {
		const w = suspended({ up: true });
		const created = record(await w.h.create(OPERATOR, SUSPENSION, { ...request, plane: "index" }));
		expect((await read(w.h, SUSPENSION, created.key)).state).toBe("rejected");
		expect(w.view.suspended("index")).toBe(false);
		expect(actions(w.h)).not.toContain("planes.suspension.applied");
	});

	test("Given a resume while the plane is still down, when the probe fails, then the record returns to suspended and does not claim resumed.", async () => {
		const w = suspended({ up: false });
		const created = record(await w.h.create(OPERATOR, SUSPENSION, request));
		record(await w.h.act(OPERATOR, SUSPENSION, created.key, "resume"));
		w.advance(HOUR);
		await w.h.sweep();
		expect((await read(w.h, SUSPENSION, created.key)).state).toBe("suspended");
		expect(w.view.suspended("greptime")).toBe(true);
		expect(actions(w.h)).not.toContain("planes.suspension.resumed");
	});
});
