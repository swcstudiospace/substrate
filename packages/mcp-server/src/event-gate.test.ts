import { describe, expect, test } from "bun:test";
import { defectPayload, EVENT_GATE_ACTION, gateFinding, gateRefuses, gateRefusalText, gateScan, gateScanText, parseEventGateMode } from "./event-gate.ts";
import type { EventInput } from "./types.ts";

const clean: EventInput = { surface: "omp", kind: "note", summary: "built the thing", session_id: "s-one-0001", payload: { files: 3 } };
const SECRET = `ghp_${"a1B2c3D4e5F6g7H8i9J0".repeat(2)}`;

describe("mode", () => {
	test("shadow and enforce in any case; everything else is off", () => {
		expect(parseEventGateMode("Enforce")).toBe("enforce");
		expect(parseEventGateMode(" shadow ")).toBe("shadow");
		for (const other of [undefined, "", "on", "true", "refuse"]) expect(parseEventGateMode(other)).toBe("off");
	});
});

describe("the scan", () => {
	test("reads every text field the sender wrote, including the payload", () => {
		const text = gateScanText({ ...clean, branch: "feat/x", repo: "acme/app", payload: { note: "hello" } });
		for (const part of ["built the thing", "feat/x", "acme/app", "s-one-0001", "hello"]) expect(text).toContain(part);
	});

	test("a clean event has no finding; a token in the summary or deep in the payload does", () => {
		expect(gateScan(clean)).toEqual({ rules: [], failed: false });
		expect(gateFinding(gateScan({ ...clean, summary: `pushed with ${SECRET}` }))).toBe(true);
		expect(gateFinding(gateScan({ ...clean, payload: { nested: { deeper: [`token=${SECRET}`] } } }))).toBe(true);
	});

	test("a throwing scanner is a failed verdict, and an unserialisable payload is too", () => {
		expect(gateScan(clean, () => { throw new Error("boom"); })).toEqual({ rules: [], failed: true });
		const cyclic: Record<string, unknown> = {};
		cyclic["self"] = cyclic;
		expect(gateScan({ ...clean, payload: cyclic }).failed).toBe(true);
	});

	test("rules are deduplicated and sorted", () => {
		expect(gateScan(clean, () => ["b-rule", "a-rule", "b-rule"]).rules).toEqual(["a-rule", "b-rule"]);
	});
});

describe("the verdict", () => {
	test("only enforce refuses, and a failed scan refuses under enforce like a finding", () => {
		const found = { rules: ["github-token"], failed: false };
		const failed = { rules: [], failed: true };
		expect(gateRefuses("enforce", found)).toBe(true);
		expect(gateRefuses("enforce", failed)).toBe(true);
		expect(gateRefuses("enforce", { rules: [], failed: false })).toBe(false);
		expect(gateRefuses("shadow", found)).toBe(false);
		expect(gateRefuses("off", found)).toBe(false);
	});

	test("the refusal text and the defect payload carry rule names and coordinates, never the text", () => {
		const verdict = gateScan({ ...clean, summary: `pushed with ${SECRET}` });
		expect(verdict.rules.length).toBeGreaterThan(0);
		const text = gateRefusalText(verdict);
		const payload = defectPayload("enforce", verdict, { ...clean, summary: `pushed with ${SECRET}` });
		for (const rendered of [text, JSON.stringify(payload)]) expect(rendered).not.toContain(SECRET);
		expect(payload).toMatchObject({ action: EVENT_GATE_ACTION, mode: "enforce", outcome: "refused", event_surface: "omp", event_kind: "note", event_session_id: "s-one-0001", scan_failed: false });
		expect(defectPayload("shadow", verdict, clean)).toMatchObject({ outcome: "stored" });
	});
});
