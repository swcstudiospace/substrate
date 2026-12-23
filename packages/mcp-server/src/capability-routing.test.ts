import { describe, expect, test } from "bun:test";
import { claimVerdict, parseCapabilityMode, parseCapabilityRegistry, requirementsOf, routeFor } from "./capability-routing.ts";

const REG = JSON.stringify({ omp: { capabilities: ["shell", "browser", "git"], limits: { context: 200000 } }, muse: { capabilities: ["shell", "git"] }, hermes: { capabilities: ["chat"] } });
const registry = () => {
	const parsed = parseCapabilityRegistry(REG);
	if (!parsed.ok) throw new Error(parsed.problem);
	return parsed.value;
};

describe("mode and registry", () => {
	test("the mode is off unless advisory or enforce", () => {
		expect(["", "on", "ADVISORY ", "enforce", "x"].map(parseCapabilityMode)).toEqual(["off", "off", "advisory", "enforce", "off"]);
	});
	test("unset is empty; a good registry parses sorted and deduped; every malformed shape is refused", () => {
		expect(parseCapabilityRegistry(undefined)).toMatchObject({ ok: true });
		expect(registry().get("omp")?.capabilities).toEqual(["browser", "git", "shell"]);
		for (const bad of ["{", "[]", '{"nobody":{"capabilities":[]}}', '{"omp":[]}', '{"omp":{"capabilities":["Bad Token"]}}', '{"omp":{"capabilities":[],"extra":1}}', '{"omp":{"capabilities":[],"limits":{"a":[]}}}', '{"omp":{}}']) {
			expect(parseCapabilityRegistry(bad).ok).toBe(false);
		}
	});
});

describe("requirementsOf", () => {
	test("absent is none; tokens are sorted and deduped; a non-token or oversize list is refused", () => {
		expect(requirementsOf(undefined)).toEqual({ ok: true, value: [] });
		expect(requirementsOf({ requires: ["git", "shell", "git"] })).toEqual({ ok: true, value: ["git", "shell"] });
		expect(requirementsOf({ requires: "shell" }).ok).toBe(false);
		expect(requirementsOf({ requires: ["Shell"] }).ok).toBe(false);
		expect(requirementsOf({ requires: Array.from({ length: 21 }, (_, i) => `c${i}`) }).ok).toBe(false);
	});
});

describe("routing", () => {
	test("eligible holds every requirement; partial is ranked by fewest missing; surfaces with no profile are undeclared, not ranked", () => {
		const route = routeFor(registry(), ["browser", "git"]);
		expect(route.eligible).toEqual(["omp"]);
		expect(route.partial).toEqual([{ surface: "muse", missing: ["browser"] }, { surface: "hermes", missing: ["browser", "git"] }]);
		expect(route.undeclared).toContain("cursor");
		expect(route.undeclared).not.toContain("omp");
	});
	test("no requirements: every declared surface is eligible", () => {
		expect(routeFor(registry(), []).eligible).toEqual(expect.arrayContaining(["omp", "muse", "hermes"]));
	});
});

describe("claim verdict", () => {
	test("no requirements always passes; a declared profile must hold them all; an undeclared or anonymous claimant lacks them all", () => {
		const reg = registry();
		expect(claimVerdict(reg, "hermes", [])).toEqual({ ok: true, missing: [] });
		expect(claimVerdict(reg, "omp", ["shell", "browser"])).toEqual({ ok: true, missing: [] });
		expect(claimVerdict(reg, "muse", ["shell", "browser"])).toEqual({ ok: false, missing: ["browser"] });
		expect(claimVerdict(reg, "cursor", ["shell"])).toEqual({ ok: false, missing: ["shell"] });
		expect(claimVerdict(reg, null, ["shell"])).toEqual({ ok: false, missing: ["shell"] });
	});
});
