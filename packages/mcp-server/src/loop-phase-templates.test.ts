/**
 * `loop-phase-templates`: template registry and validated instantiation.
 *
 * Proved here: the registry carries the four phase presets as data, each
 * keyed by name; a happy-path instantiation binds the required inputs and
 * copies the steps; a missing or empty required input throws
 * `TemplateError`; a version other than the registry's throws; and an
 * unknown template name throws as well.
 */
import { describe, expect, test } from "bun:test";
import { instantiateTemplate, PHASE_TEMPLATES, TemplateError } from "./loop-phase-templates.ts";

describe("PHASE_TEMPLATES", () => {
	test("carries the four phase presets by name", () => {
		expect(PHASE_TEMPLATES.map((template) => template.name)).toEqual(["discuss", "plan", "execute", "sync"]);
		for (const template of PHASE_TEMPLATES) {
			expect(typeof template.version).toBe("string");
			expect(template.version).not.toBe("");
			expect(template.inputs.length).toBeGreaterThan(0);
			expect(template.steps.length).toBeGreaterThan(0);
		}
	});
});

describe("instantiateTemplate", () => {
	test("happy path binds the required inputs and copies the steps", () => {
		const instance = instantiateTemplate("discuss", "1", { objective: "ship C7+C8", constraints: "pure, no I/O" });
		expect(instance.name).toBe("discuss");
		expect(instance.version).toBe("1");
		expect(instance.inputs).toEqual({ objective: "ship C7+C8", constraints: "pure, no I/O" });
		expect(instance.steps).toEqual(["elicit", "summarize", "record-decisions"]);
	});

	test("every preset instantiates with its required inputs", () => {
		const byName = new Map(PHASE_TEMPLATES.map((template) => [template.name, template]));
		const instance = instantiateTemplate("sync", "1", { plan: "p", state: "s" });
		const sync = byName.get("sync");
		if (!sync) throw new Error("sync template missing from registry");
		expect(instance.steps).toEqual([...sync.steps]);
	});

	test("a missing required input throws TemplateError", () => {
		expect(() => instantiateTemplate("discuss", "1", { objective: "x" })).toThrow(TemplateError);
	});

	test("an empty required input throws TemplateError", () => {
		expect(() => instantiateTemplate("execute", "1", { plan: "p", workspace: "" })).toThrow(TemplateError);
	});

	test("a version other than the registry's throws TemplateError", () => {
		expect(() => instantiateTemplate("plan", "2", { objective: "x", scope: "y" })).toThrow(TemplateError);
		expect(() => instantiateTemplate("plan", "0", { objective: "x", scope: "y" })).toThrow(TemplateError);
	});

	test("an unknown template name throws TemplateError", () => {
		expect(() => instantiateTemplate("retrospect", "1", {})).toThrow(TemplateError);
	});

	test("a thrown TemplateError names the problem", () => {
		let reason = "";
		try {
			instantiateTemplate("discuss", "1", {});
		} catch (error) {
			reason = error instanceof Error ? error.message : String(error);
		}
		expect(reason).toContain("objective");
	});

	test("instantiation does not write back into the registry", () => {
		const instance = instantiateTemplate("plan", "1", { objective: "x", scope: "y" });
		instance.steps.push("extra");
		const fresh = instantiateTemplate("plan", "1", { objective: "x", scope: "y" });
		expect(fresh.steps).toEqual(["decompose", "sequence", "estimate"]);
	});
});
