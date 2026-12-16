import { describe, expect, test } from "bun:test";
import { EmbeddingDriftDetector } from "./embedding-drift.ts";

const around = (x: number, y: number, n: number) => Array.from({ length: n }, (_, i) => [x + 0.001 * i, y]);

describe("EmbeddingDriftDetector (NF24)", () => {
	test("warm-up reports warming with no drift, never ok", () => {
		const d = new EmbeddingDriftDetector({ warmup: 10 });
		expect(d.observe("decision", around(1, 0, 4))).toMatchObject({ phase: "warming", drift: null, alert: false, observed: 4 });
		expect(d.observe("decision", around(1, 0, 4))).toMatchObject({ phase: "warming", drift: null });
	});
	test("a stable stream stays ok and never alerts", () => {
		const d = new EmbeddingDriftDetector({ warmup: 8 });
		d.observe("fact", around(1, 0, 8));
		for (let i = 0; i < 20; i++) expect(d.observe("fact", around(1, 0.01, 4))).toMatchObject({ phase: "ok", alert: false });
	});
	test("a shifted stream alerts exactly once, stays drifting, and re-arms only below the clear line", () => {
		const d = new EmbeddingDriftDetector({ warmup: 8, threshold: 0.1, smoothing: 0.5 });
		d.observe("fact", around(1, 0, 8));
		const alerts: boolean[] = [];
		let last = d.observe("fact", around(0, 1, 4));
		alerts.push(last.alert);
		for (let i = 0; i < 6; i++) {
			last = d.observe("fact", around(0, 1, 4));
			alerts.push(last.alert);
		}
		expect(alerts.filter(Boolean)).toHaveLength(1);
		expect(last.phase).toBe("drifting");
		for (let i = 0; i < 12; i++) last = d.observe("fact", around(1, 0, 4));
		expect(last.phase).toBe("ok");
		const again = d.observe("fact", around(0, 1, 40));
		expect(again.alert || d.observe("fact", around(0, 1, 40)).alert).toBe(true);
	});
	test("a different vector size is drift outright, and banks are independent and listed in order", () => {
		const d = new EmbeddingDriftDetector({ warmup: 2 });
		d.observe("b", around(1, 0, 2));
		d.observe("a", around(1, 0, 2));
		expect(d.observe("b", [[1, 0, 0]])).toMatchObject({ phase: "drifting", drift: 1, alert: true });
		expect(d.states().map((s) => [s.bank, s.phase])).toEqual([["a", "ok"], ["b", "drifting"]]);
		expect(d.observe("a", [])).toMatchObject({ phase: "ok", alert: false });
	});
});
