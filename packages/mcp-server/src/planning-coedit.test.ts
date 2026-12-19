import { describe, expect, test } from "bun:test";
import { parseSectionRef, parseSectionText, PLANNING_SECTION_MAX_CHARS, sectionOfSubject, sectionSubject } from "./planning-coedit.ts";

describe("section identity", () => {
	test("a doc and section build the planning-doc subject", () => {
		expect(parseSectionRef({ doc: "roadmap", section: "phase-4" })).toEqual({ ok: true, value: { doc: "roadmap", section: "phase-4", subject: "planning-doc:roadmap#phase-4" } });
		expect(sectionSubject("a", "b")).toBe("planning-doc:a#b");
	});
	test("an id with a separator, upper case, a leading dash, empty or over 64 characters is refused", () => {
		for (const bad of ["Road Map", "a#b", "-a", "", "a".repeat(65), 3, undefined]) {
			expect(parseSectionRef({ doc: bad, section: "s" }).ok).toBe(false);
			expect(parseSectionRef({ doc: "d", section: bad }).ok).toBe(false);
		}
	});
	test("a subject maps back to its section only for its own document", () => {
		expect(sectionOfSubject("roadmap", "planning-doc:roadmap#phase-4")).toBe("phase-4");
		expect(sectionOfSubject("roadmap", "planning-doc:other#phase-4")).toBeNull();
		expect(sectionOfSubject("roadmap", "teachable:roadmap#x")).toBeNull();
		expect(sectionOfSubject("roadmap", undefined)).toBeNull();
	});
});

describe("section text", () => {
	test("the cap is inclusive; over it is refused, never cut; blank is refused", () => {
		expect(parseSectionText("x".repeat(PLANNING_SECTION_MAX_CHARS)).ok).toBe(true);
		expect(parseSectionText("x".repeat(PLANNING_SECTION_MAX_CHARS + 1)).ok).toBe(false);
		expect(parseSectionText("  ").ok).toBe(false);
		expect(parseSectionText(5).ok).toBe(false);
	});
});
