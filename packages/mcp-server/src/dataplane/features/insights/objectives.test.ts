import { expect, test } from "bun:test";
import { loadConfig } from "../../../config.ts";
import type { ServerContext } from "../../engine/types.ts";
import { ownedBreachLines, SLOT_MS } from "./objectives.ts";
import { DAY } from "./shared.ts";
import { codex, event, kit, type Kit, omp, operator } from "./testkit.ts";

async function objective(h: Kit): Promise<void> {
	h.ports.objectives = async () => [{ objective: "latency", status: "met", observed: 1, target: 2 }];
	await h.create(omp, "CF-INSIGHTS-11", { objective: "latency" });
}
const reviewBy = "2027-01-01T00:00:00.000Z";

test("Given an owned objective, when its breach transition is on the ledger, then the owner's next brief names it.", async () => {
	const h = kit();
	await objective(h);
	await h.act(codex, "CF-INSIGHTS-11", "latency", "propose", { owner: "omp", reviewBy });
	await h.act(omp, "CF-INSIGHTS-11", "latency", "accept");
	h.ledger.push(event(h.clock, { surface: "substrate", payload: { action: "slo.transition", objective: "latency", state: "breached", substrate_writer: "server" } }));
	const context = { features: h.features, lock: h.lock, deps: { now: () => new Date(h.clock), config: loadConfig({}), ledger: async () => [...h.ledger] } as unknown as ServerContext["deps"] };
	expect((await ownedBreachLines(context, "omp"))[0]).toContain("latency");
	expect(await ownedBreachLines(context, "codex")).toEqual([]);
});

test("Given two proposals accepted at once, when both commit, then one owner is recorded and the other is refused.", async () => {
	const h = kit();
	await objective(h);
	const [first, second] = await Promise.all([
		h.act(codex, "CF-INSIGHTS-11", "latency", "propose", { owner: "omp", reviewBy }),
		h.act(operator, "CF-INSIGHTS-11", "latency", "propose", { owner: "codex", reviewBy }),
	]);
	expect([first.ok, second.ok].filter(Boolean)).toHaveLength(1);
	const accepts = await Promise.all([h.act(omp, "CF-INSIGHTS-11", "latency", "accept"), h.act(codex, "CF-INSIGHTS-11", "latency", "accept")]);
	expect(accepts.filter((outcome) => outcome.ok)).toHaveLength(1);
});

async function day(h: Kit, slots: number, breached: number): Promise<void> {
	for (let slot = 0; slot < slots; slot += 1) {
		h.ports.objectives = async () => [{ objective: "latency", status: slot < breached ? "breached" : "met", observed: 1, target: 2 }];
		await h.sweep();
		h.advance(SLOT_MS);
	}
	h.ports.objectives = async () => null;
	h.advance(DAY);
	await h.sweep();
}

test("Given a day with breaches in one tenth of samples, when sealed, then attainment reads 90 percent with its sample count.", async () => {
	const h = kit();
	await day(h, 80, 8);
	const read = await h.query(omp, "CF-INSIGHTS-16", "attainment", { objective: "latency" });
	expect(read.ok && read.result).toMatchObject({ attained: 0.9, samples: 80, daysCovered: 1 });
});

test("Given the server was down for most of a day, when sealed, then the day is gapped and excluded from the monthly figure.", async () => {
	const h = kit();
	await day(h, 10, 0);
	expect((await h.features.get("CF-INSIGHTS-16", "day|latency|2026-03-02"))?.state).toBe("gapped");
	const read = await h.query(omp, "CF-INSIGHTS-16", "attainment", { objective: "latency" });
	expect(read.ok && read.result).toMatchObject({ attained: null, daysCovered: 0 });
});
