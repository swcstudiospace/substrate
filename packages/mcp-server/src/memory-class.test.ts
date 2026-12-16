import { describe, expect, test } from "bun:test";
import { PlaneConfigError } from "./planes/plane-kit.ts";
import { ClassTally, classByKind, classByText, classTag, classifyMemory, parseRetainClassMode } from "./memory-class.ts";

describe("classifyMemory (NF16)", () => {
	test("a kind that names a class wins over the words", () => {
		expect(classifyMemory({ kind: "decision", text: "never use force push" }).class).toBe("decision");
		expect(classifyMemory({ kind: "warning", text: "we decided to ship" }).class).toBe("gotcha");
	});
	test("a plain kind is refined by the text: decision, preference, gotcha, in that order", () => {
		expect(classifyMemory({ kind: "fact", text: "Owner decision: Muse is the gate" }).class).toBe("decision");
		expect(classifyMemory({ kind: "fact", text: "I prefer tabs over spaces" }).class).toBe("preference");
		expect(classifyMemory({ kind: "fact", text: "Beware: the cache silently serves stale rows" }).class).toBe("gotcha");
		expect(classifyMemory({ kind: "fact", text: "decided to prefer tabs, never use spaces" }).class).toBe("decision");
	});
	test("no signal keeps the kind's class; a preference subject counts", () => {
		expect(classifyMemory({ kind: "todo", text: "write the doc" })).toEqual({ class: "fact", byKind: "fact", byText: null, disagrees: false });
		expect(classifyMemory({ kind: "fact", text: "tabs", subject: "preference:indent" }).class).toBe("preference");
	});
	test("disagreement is reported when the words imply another class than the kind", () => {
		const v = classifyMemory({ kind: "fact", text: "careful: this breaks on Windows" });
		expect(v).toMatchObject({ class: "gotcha", byKind: "fact", byText: "gotcha", disagrees: true });
		expect(classByText("plain text")).toBeNull();
		expect(classByKind("handoff")).toBe("fact");
	});
	test("tag, tally and mode parsing", () => {
		expect(classTag("gotcha")).toBe("class:gotcha");
		const t = new ClassTally();
		t.note(classifyMemory({ kind: "fact", text: "careful" }));
		t.note(classifyMemory({ kind: "fact", text: "plain" }));
		expect(t).toMatchObject({ total: 2, disagreements: 1, counts: { gotcha: 1, fact: 1 } });
		expect(parseRetainClassMode(undefined)).toBe("off");
		expect(() => parseRetainClassMode("on")).toThrow(PlaneConfigError);
	});
});
