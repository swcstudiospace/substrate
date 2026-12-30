import { describe, expect, test } from "bun:test";
import { Glob } from "bun";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SERVED_TOOL_NAMES } from "./tool-names.ts";

const read = (file: string): string => readFileSync(join(import.meta.dir, file), "utf8");

/** Every name a registrar in this package hands `registerTool`; a non-literal first argument is a name this cannot pin. */
function registeredTools(): { names: string[]; unpinned: string[] } {
	const names: string[] = [];
	const unpinned: string[] = [];
	for (const file of new Glob("**/*.ts").scanSync(import.meta.dir)) {
		if (file.endsWith(".test.ts")) continue;
		for (const [, name, other] of read(file).matchAll(/\.registerTool\(\s*(?:"([^"]+)"|([^\s")][^,\n]*),)/g)) {
			if (name !== undefined) names.push(name);
			else unpinned.push(`${file}: ${other}`);
		}
	}
	return { names, unpinned };
}

/** The names REST routes are audited under: `server.ts`'s gate, and the live reads `service.ts` runs over REST. */
function auditedRestNames(): string[] {
	const gated = [...read("server.ts").matchAll(/auditedRest\(\s*res,\s*observability,\s*surface,\s*([^{]*?),\s*[{\w]/g)].flatMap(([, expression = ""]) => [...expression.matchAll(/"([a-z_]+)"/g)].map(([, name = ""]) => name));
	const live = [...read("service.ts").matchAll(/executeLiveCall\(\{[^\n]*?tool: "([a-z_]+)"[^\n]*transport: "rest"/g)].map(([, name = ""]) => name);
	return [...gated, ...live];
}

describe("SERVED_TOOL_NAMES (DM-167-03)", () => {
	test("is exactly what the registrars register and the REST routes audit", () => {
		const { names, unpinned } = registeredTools();
		expect(unpinned).toEqual([]);
		const derived = new Set([...names, ...auditedRestNames()]);
		const served = new Set(SERVED_TOOL_NAMES);
		expect([...derived].filter((name) => !served.has(name)).sort()).toEqual([]);
		expect([...served].filter((name) => !derived.has(name)).sort()).toEqual([]);
		expect(SERVED_TOOL_NAMES).toHaveLength(served.size);
	});
});
