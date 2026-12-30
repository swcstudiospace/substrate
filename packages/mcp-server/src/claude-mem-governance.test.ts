/**
 * W4.4: the claude-mem governance-equivalence subset — per-scope grants
 * over provider projects and the withheld-id mapping, decided before an
 * item is served. Pure decisions against hand-built items; the recall
 * integration is covered in `memory-recall-claude-mem.test.ts`.
 */
import { describe, expect, test } from "bun:test";
import { claudeMemProjectScope, filterClaudeMemItemsForServing, parseClaudeMemWithheldIds, type ClaudeMemGovernance } from "./claude-mem-governance.ts";
import { MEMORY_SCOPE_EMPTY, type MemoryScopeConfig } from "./memory-scope.ts";
import type { ClaudeMemItem } from "./planes/claude-mem.ts";

function item(id: string, project: string | null): ClaudeMemItem {
	return { provenance: { plane: "claude-mem", kind: "observation", id }, text: `text of ${id}`, project, createdAt: null };
}

function governance(partial: Partial<ClaudeMemGovernance> = {}): ClaudeMemGovernance {
	return { scope: MEMORY_SCOPE_EMPTY, withheldIds: new Set(), withholdingBroken: false, ...partial };
}

/** A registry where `agent:omp` is omp's registered scope, with no grants. */
const OMP_REGISTERED: MemoryScopeConfig = {
	registry: new Map([["agent:omp", { scope: "agent:omp", kind: "agent", owner: "omp", bank: null }]]),
	grants: [],
};

/** The same registry, plus a read grant for muse on `agent:omp`. */
const OMP_GRANTED_TO_MUSE: MemoryScopeConfig = {
	registry: OMP_REGISTERED.registry,
	grants: [{ scope: "agent:omp", grantee: "muse", access: "read", granted_by: "test", granted_at: "2026-12-30T00:00:00Z" }],
};

describe("parseClaudeMemWithheldIds", () => {
	test("unset and blank are an empty mapping", () => {
		expect(parseClaudeMemWithheldIds(undefined)).toEqual({ ok: true, value: new Set() });
		expect(parseClaudeMemWithheldIds("  ")).toEqual({ ok: true, value: new Set() });
	});

	test("a JSON array of ids parses to the set", () => {
		const parsed = parseClaudeMemWithheldIds('["obs-1", "obs-2", "obs-1"]');
		expect(parsed.ok).toBe(true);
		if (parsed.ok) expect([...parsed.value].sort()).toEqual(["obs-1", "obs-2"]);
	});

	test("entries are stored trimmed, so a padded entry still withholds its id (F-1)", () => {
		const parsed = parseClaudeMemWithheldIds('[" obs-1 ", "obs-2"]');
		expect(parsed.ok).toBe(true);
		if (parsed.ok) expect([...parsed.value].sort()).toEqual(["obs-1", "obs-2"]);
	});

	test("malformed values are problems, never partial sets", () => {
		expect(parseClaudeMemWithheldIds("not json").ok).toBe(false);
		expect(parseClaudeMemWithheldIds('{"obs-1": true}').ok).toBe(false);
		expect(parseClaudeMemWithheldIds('["obs-1", 42]').ok).toBe(false);
		expect(parseClaudeMemWithheldIds('[""]').ok).toBe(false);
		expect(parseClaudeMemWithheldIds('["   "]').ok).toBe(false);
	});
});

describe("claudeMemProjectScope", () => {
	test("a project naming a surface maps to that surface's agent scope", () => {
		expect(claudeMemProjectScope("omp")).toBe("agent:omp");
		expect(claudeMemProjectScope("claude-code")).toBe("agent:claude-code");
	});

	test("padded and case-variant surface spellings map to the same scope (F-2)", () => {
		expect(claudeMemProjectScope("OMP")).toBe("agent:omp");
		expect(claudeMemProjectScope(" omp ")).toBe("agent:omp");
	});

	test("a project that itself parses as a scope keeps that scope", () => {
		expect(claudeMemProjectScope("repo:agent-substrate")).toBe("repo:agent-substrate");
		expect(claudeMemProjectScope("agent:muse")).toBe("agent:muse");
	});

	test("a free-form project maps to no scope", () => {
		expect(claudeMemProjectScope("demo")).toBeNull();
	});
});

describe("filterClaudeMemItemsForServing", () => {
	test("a withheld id is never served, whatever its project", () => {
		const gov = governance({ withheldIds: new Set(["obs-1"]) });
		const served = filterClaudeMemItemsForServing([item("obs-1", "muse"), item("obs-2", "muse"), item("obs-3", null)], "muse", gov);
		expect(served.map((entry) => entry.provenance.id)).toEqual(["obs-2", "obs-3"]);
	});

	test("a broken withholding mapping serves nothing (fail closed)", () => {
		const gov = governance({ withholdingBroken: true });
		expect(filterClaudeMemItemsForServing([item("obs-1", "muse"), item("obs-2", null)], "muse", gov)).toEqual([]);
	});

	test("an unregistered project keeps the W3 per-surface rule", () => {
		const served = filterClaudeMemItemsForServing([item("a", "muse"), item("b", "omp"), item("c", "demo"), item("d", null)], "muse", governance());
		expect(served.map((entry) => entry.provenance.id)).toEqual(["a", "c", "d"]);
	});

	test("case-variant and padded surface spellings are the surface's memory, not everyone's (F-2)", () => {
		const served = filterClaudeMemItemsForServing([item("a", "OMP"), item("b", " omp "), item("c", "demo")], "muse", governance());
		expect(served.map((entry) => entry.provenance.id)).toEqual(["c"]);
		const own = filterClaudeMemItemsForServing([item("a", "OMP")], "omp", governance());
		expect(own.map((entry) => entry.provenance.id)).toEqual(["a"]);
	});

	test("the scoped spelling of a surface's scope is that surface's memory, registered or not (F-4)", () => {
		const served = filterClaudeMemItemsForServing([item("a", "agent:omp"), item("b", "agent:muse")], "muse", governance());
		expect(served.map((entry) => entry.provenance.id)).toEqual(["b"]);
		expect(filterClaudeMemItemsForServing([item("a", "agent:omp")], null, governance())).toEqual([]);
	});

	test("a padded or case-variant caller spelling still claims its own surface (F-5)", () => {
		const scoped = filterClaudeMemItemsForServing([item("a", "agent:omp"), item("b", "agent:muse")], " OMP ", governance());
		expect(scoped.map((entry) => entry.provenance.id)).toEqual(["a"]);
		const bare = filterClaudeMemItemsForServing([item("a", "omp"), item("b", "muse")], "OMP", governance());
		expect(bare.map((entry) => entry.provenance.id)).toEqual(["a"]);
	});

	test("a registered scope is served to its owner without a grant", () => {
		const gov = governance({ scope: OMP_REGISTERED });
		const served = filterClaudeMemItemsForServing([item("a", "omp")], "omp", gov);
		expect(served.map((entry) => entry.provenance.id)).toEqual(["a"]);
	});

	test("a registered scope without a grant is refused to another surface", () => {
		const gov = governance({ scope: OMP_REGISTERED });
		expect(filterClaudeMemItemsForServing([item("a", "omp")], "muse", gov)).toEqual([]);
	});

	test("a read grant serves a registered scope cross-surface (what a grant is for)", () => {
		const gov = governance({ scope: OMP_GRANTED_TO_MUSE });
		const served = filterClaudeMemItemsForServing([item("a", "omp")], "muse", gov);
		expect(served.map((entry) => entry.provenance.id)).toEqual(["a"]);
	});

	test("a write-only grant does not cover a read", () => {
		const scope: MemoryScopeConfig = {
			registry: OMP_REGISTERED.registry,
			grants: [{ scope: "agent:omp", grantee: "muse", access: "write", granted_by: "test", granted_at: "2026-12-30T00:00:00Z" }],
		};
		expect(filterClaudeMemItemsForServing([item("a", "omp")], "muse", governance({ scope }))).toEqual([]);
	});

	test("an anonymous caller holds no grants: registered scopes are refused, unregistered keep the W3 rule", () => {
		const gov = governance({ scope: OMP_GRANTED_TO_MUSE });
		const served = filterClaudeMemItemsForServing([item("a", "omp"), item("b", "demo")], null, gov);
		expect(served.map((entry) => entry.provenance.id)).toEqual(["b"]);
	});
});
