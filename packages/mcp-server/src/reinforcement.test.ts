import { describe, expect, test } from "bun:test";
import { decayFactor } from "./recall-decay.ts";
import { dueReinforcements } from "./reinforcement.ts";

const DAY = 86_400_000;
const NOW = Date.parse("2026-12-16T00:00:00Z");
const classes = new Map([["decision", { halfLifeS: 30 * 86400, utility: 0.9 }], ["fact", { halfLifeS: 30 * 86400, utility: 0.3 }]]);
const at = (days: number) => NOW - days * DAY;

describe("dueReinforcements (NF20)", () => {
	test("only high-utility memories that have started to slip but are not lost are due, closest to the floor first", () => {
		const f = (d: number) => decayFactor(d * DAY, 30 * 86400, 0.9);
		expect(f(0)).toBeGreaterThan(0.9);
		const due = dueReinforcements(
			[{ id: "fresh", kind: "decision", createdMs: at(0) }, { id: "slipping", kind: "decision", createdMs: at(100) }, { id: "slipping2", kind: "decision", createdMs: at(140) }, { id: "ancient", kind: "decision", createdMs: at(5000) }, { id: "lowutil", kind: "fact", createdMs: at(100) }, { id: "nokind", kind: "todo", createdMs: at(100) }],
			{ nowMs: NOW, classes, dueBelow: f(60), floor: f(200) },
		);
		expect(due.map((d) => d.id)).toEqual(["slipping2", "slipping"]);
		expect(due[0]?.factor).toBeLessThan(due[1]?.factor ?? 0);
	});
	test("a cooldown skips a recently scheduled entry; the limit bounds a round; the order is total", () => {
		const f = (d: number) => decayFactor(d * DAY, 30 * 86400, 0.9);
		const cands = ["b", "a", "c"].map((id) => ({ id, kind: "decision", createdMs: at(100) }));
		const base = { nowMs: NOW, classes, dueBelow: f(60), floor: f(200) };
		expect(dueReinforcements(cands, base).map((d) => d.id)).toEqual(["a", "b", "c"]);
		expect(dueReinforcements(cands, { ...base, lastScheduledMs: new Map([["a", NOW - DAY]]) }).map((d) => d.id)).toEqual(["b", "c"]);
		expect(dueReinforcements(cands, { ...base, lastScheduledMs: new Map([["a", NOW - 8 * DAY]]) }).map((d) => d.id)).toEqual(["a", "b", "c"]);
		expect(dueReinforcements(cands, { ...base, limit: 1 })).toHaveLength(1);
		expect(dueReinforcements(cands, { ...base, limit: 0 })).toEqual([]);
	});
	test("no class state means nothing is due", () => {
		expect(dueReinforcements([{ id: "a", kind: "decision", createdMs: at(100) }], { nowMs: NOW, classes: new Map() })).toEqual([]);
	});
});
