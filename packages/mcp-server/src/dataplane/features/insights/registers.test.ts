import { expect, test } from "bun:test";
import { HOUR, MINUTE } from "./shared.ts";
import { event, kit, type Kit, stateOf } from "./testkit.ts";

test("Given a closed hour with ledger events, when the refresh runs, then the freshness row and row count for that hour exist.", async () => {
	const h = kit({ start: "2026-03-02T05:10:00.000Z" });
	h.ledger.push(event(Date.parse("2026-03-02T04:30:00.000Z")), event(Date.parse("2026-03-02T04:40:00.000Z")));
	const rows = new Map<string, number>();
	h.ports.writeRollup = async (_deps, layer, bucket, count) => {
		rows.set(`${layer}|${bucket}`, count);
		return true;
	};
	await h.sweep();
	expect(rows.get("ledger|2026-03-02T04:00:00.000Z")).toBe(2);
});

test("Given two processes start the same bucket, when both commit, then one row exists and one run is refused.", async () => {
	const h = kit({ start: "2026-03-02T05:10:00.000Z" });
	let writes = 0;
	h.ports.writeRollup = async () => {
		writes += 1;
		return true;
	};
	await h.features.create("CF-INSIGHTS-12", { layer: "ledger" });
	const both = await Promise.all([h.features.act("CF-INSIGHTS-12", "ledger", "start"), h.features.act("CF-INSIGHTS-12", "ledger", "start")]);
	expect(both.filter((outcome) => outcome.ok)).toHaveLength(1);
	expect(writes).toBe(1);
});

const suggestion = { id: "cache-hit-rate", resource: "dragonfly", evidence: "low", severity: "info" };

async function evaluate(h: Kit, produced: boolean, unreadable: string[] = []): Promise<void> {
	h.ports.fabric = async () => ({ suggestions: produced ? [suggestion] : [], unreadable });
	h.advance(15 * MINUTE);
	await h.sweep();
}

test("Given the same suggestion across three evaluations, when listed, then one record shows its first-seen time.", async () => {
	const h = kit();
	await evaluate(h, true);
	const first = new Date(h.clock).toISOString();
	await evaluate(h, true);
	await evaluate(h, true);
	const records = await h.features.list<{ firstSeenAt: string }>("CF-INSIGHTS-13", { keyPrefix: "s|" });
	expect(records.map((record) => record.data.firstSeenAt)).toEqual([first]);
});

test("Given the fact behind a suggestion is unreadable, when evaluated, then the record stays open.", async () => {
	const h = kit();
	await evaluate(h, true);
	await evaluate(h, false, ["dragonfly"]);
	await evaluate(h, false, ["dragonfly"]);
	expect(await stateOf(h, "CF-INSIGHTS-13", "s|cache-hit-rate|dragonfly")).toBe("open");
});

const unknown = (at: number, action: string) => event(at, { payload: { action } });

test("Given an unregistered action and a restart, when the register is listed, then it is still there with its first-seen time.", async () => {
	const h = kit({ registered: () => false });
	await h.observe(unknown(h.clock, "custom.thing"));
	const first = new Date(h.clock).toISOString();
	h.advance(HOUR);
	await h.observe(unknown(h.clock, "custom.thing"));
	await h.sweep();
	const records = await h.features.list<{ firstSeenAt: string }>("CF-INSIGHTS-15");
	expect(records.map((record) => record.data.firstSeenAt)).toEqual([first]);
});

test("Given the insights discovery events themselves, when emitted, then they are not recorded as unregistered and do not loop.", async () => {
	const h = kit({ registered: () => false });
	await h.observe(unknown(h.clock, "custom.thing"));
	expect(h.emitted.map((entry) => entry.action)).toEqual(["insights.action.discovered"]);
	expect(await h.features.list("CF-INSIGHTS-15")).toHaveLength(1);
});
