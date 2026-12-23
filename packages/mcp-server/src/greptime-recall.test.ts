import { describe, expect, test } from "bun:test";
import {
	GREPTIME_RECALL_MAX_HITS,
	assertGreptimeEnforceAllowed,
	greptimeAdditions,
	greptimeEvidenceRow,
	greptimeEventsFor,
	parseGreptimeRecallMode,
	queryTerms,
	resolveGreptimeRecallMode,
} from "./greptime-recall.ts";

function row(id: string, surface: string, summary: string, kind = "note"): Record<string, unknown> {
	return { id, ts: "2026-12-16T10:00:00Z", kind, surface, node_id: null, summary };
}

describe("XFD-76 greptime promotion gate", () => {
	const evidence = `MF7-SOAK-2026-12-22-${"a".repeat(64)}`;
	test("mode parsing: enforce and on survive, anything else is off (MF7 behaviour preserved)", () => {
		expect(parseGreptimeRecallMode("enforce")).toBe("enforce");
		expect(parseGreptimeRecallMode(" ON ")).toBe("on");
		expect(parseGreptimeRecallMode("shadow")).toBe("off");
		expect(parseGreptimeRecallMode("promote")).toBe("off");
		expect(parseGreptimeRecallMode("unknown")).toBe("off");
		expect(parseGreptimeRecallMode(undefined)).toBe("off");
	});
	test("resolve refuses enforce without a recorded row; a recorded row promotes it", () => {
		expect(() => resolveGreptimeRecallMode("enforce", undefined)).toThrow("SUBSTRATE_RECALL_GREPTIME");
		expect(() => resolveGreptimeRecallMode("enforce", evidence)).toThrow("SUBSTRATE_RECALL_GREPTIME_EVIDENCE");
		expect(resolveGreptimeRecallMode("enforce", evidence, [evidence])).toBe("enforce");
		expect(resolveGreptimeRecallMode("on", undefined)).toBe("on");
		expect(resolveGreptimeRecallMode("shadow", undefined)).toBe("off");
		expect(resolveGreptimeRecallMode(undefined, undefined)).toBe("off");
	});
	test("enforce without a recorded evidence row refuses, naming SUBSTRATE_RECALL_GREPTIME", () => {
		expect(() => assertGreptimeEnforceAllowed("enforce", undefined)).toThrow("SUBSTRATE_RECALL_GREPTIME");
		expect(() => assertGreptimeEnforceAllowed("enforce", "not-a-row")).toThrow("SUBSTRATE_RECALL_GREPTIME_EVIDENCE");
	});
	test("a well-formed but unrecorded evidence row still refuses; only a recorded row boots", () => {
		expect(() => assertGreptimeEnforceAllowed("enforce", evidence)).toThrow("SUBSTRATE_RECALL_GREPTIME_EVIDENCE");
		expect(() => assertGreptimeEnforceAllowed("enforce", evidence, [evidence])).not.toThrow();
		expect(() => assertGreptimeEnforceAllowed("on", undefined)).not.toThrow();
		expect(() => assertGreptimeEnforceAllowed("off", undefined)).not.toThrow();
		expect(greptimeEvidenceRow(evidence)).toBe(evidence);
		const upper = `MF7-SOAK-2026-12-22-${"A".repeat(64)}`;
		expect(greptimeEvidenceRow(upper)).toBe(evidence);
		expect(() => assertGreptimeEnforceAllowed("enforce", upper, [evidence])).not.toThrow();
		expect(() => assertGreptimeEnforceAllowed("enforce", evidence, [upper])).not.toThrow();
		expect(greptimeEvidenceRow("MF7-SOAK-2026-12-22-short")).toBeNull();
	});
});

describe("queryTerms (MF7)", () => {
	test("lowercases, keeps terms of three or more characters, and drops repeats", () => {
		expect(queryTerms("Deploy the DEPLOY window, ok")).toEqual(["deploy", "the", "window"]);
		expect(queryTerms("a bb ccc")).toEqual(["ccc"]);
	});
});

describe("greptimeEventsFor (MF7)", () => {
	test("offers only the caller's own surface, whose reduced summary names a query term, in the order read", () => {
		const rows = [row("e1", "omp", "Deploy window moved to Friday"), row("e2", "claude", "Deploy window moved to Monday"), row("e3", "omp", "unrelated chatter"), row("e4", "omp", "rollback of the deploy", "decision")];
		expect(greptimeEventsFor(rows, "deploy plan", "omp", 5).map((event) => event.id)).toEqual(["e1", "e4"]);
	});

	test("matches on the reduced summary, so a term past the ledger's summary cap does not match", () => {
		expect(greptimeEventsFor([row("e1", "omp", `${"x".repeat(250)} deploy`)], "deploy", "omp", 5)).toEqual([]);
	});

	test("skips a row with no id and stops at the cap; a cap of zero offers nothing", () => {
		const rows = [row("", "omp", "deploy without an id"), row("e1", "omp", "deploy a"), row("e2", "omp", "deploy b"), row("e3", "omp", "deploy c")];
		expect(greptimeEventsFor(rows, "deploy", "omp", 2).map((event) => event.id)).toEqual(["e1", "e2"]);
		expect(greptimeEventsFor(rows, "deploy", "omp", 0)).toEqual([]);
	});

	test("a query with no usable term offers nothing", () => {
		expect(greptimeEventsFor([row("e1", "omp", "deploy")], "an", "omp", 5)).toEqual([]);
	});
});

describe("greptimeAdditions (MF7)", () => {
	test("adds nothing already served, by id or by normalised text, and never more than the cap", () => {
		const served = {
			entries: [{ id: "m1", text: "Deploy window is Friday" }] as never[],
			derived: [{ id: "d1", text: "hindsight note" }] as never[],
		};
		const events = [
			{ id: "m1", ts: "", kind: "", surface: "omp", node_id: null, summary: "other wording" },
			{ id: "e9", ts: "", kind: "", surface: "omp", node_id: null, summary: "deploy window is   friday" },
			{ id: "e10", ts: "", kind: "", surface: "omp", node_id: null, summary: "hindsight note" },
			...Array.from({ length: GREPTIME_RECALL_MAX_HITS + 2 }, (_, i) => ({ id: `g${i}`, ts: "", kind: "note", surface: "omp", node_id: null, summary: `fresh event ${i}` })),
		];
		const added = greptimeAdditions(served, events);
		expect(added.map((hit) => hit.id)).toEqual(["g0", "g1", "g2", "g3", "g4"]);
		expect(added[0]).toEqual({ bank: "greptime", id: "g0", text: "fresh event 0", derived: true, tags: ["greptime:agent_events", "kind:note"] });
	});
});
