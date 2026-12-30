import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { MCP_TOOL_POLICY, REST_ROUTE_POLICY, toolDeclaration } from "./route-policy.ts";

/**
 * FR-22.2 declaration completeness: Phase 72's default-deny refuses any tool
 * that MCP_TOOL_POLICY does not declare, for every caller, once repo scoping
 * is enforced. The 2026-12-27 FR-22 enable was reverted in-window because 60+
 * post-Phase-72 tools were undeclared. This test derives the registered tool
 * set from the registrars themselves, so a tool added without a declaration
 * fails here instead of in production.
 */
function registeredToolNames(): Set<string> {
	const names = new Set<string>();
	for (const file of ["mcp.ts", "mcp-fabric-grants.ts"]) {
		const source = readFileSync(join(import.meta.dir, file), "utf8");
		for (const match of source.matchAll(/registerTool\(\s*"([a-z0-9_]+)"/g)) names.add(match[1] as string);
	}
	return names;
}

/** Declared in MCP_TOOL_POLICY but registered on a surface this test does not parse: the dataplane tools are registered by the dataplane registrar and the context tools are REST routes audited under tool names (server.ts), and the operator_token_* tools are registered by the FR-20.2 branch, which this branch stacks on at merge time. */
const DECLARED_ELSEWHERE = new Set(["dataplane_act", "dataplane_describe", "dataplane_get", "dataplane_query", "context_append", "context_window", "operator_token_revoke", "operator_token_revocations"]);

describe("route policy declaration completeness (FR-22.2)", () => {
	test("every registered MCP tool is declared", () => {
		const missing = [...registeredToolNames()].filter((name) => toolDeclaration(name) === undefined);
		expect(missing).toEqual([]);
	});

	test("every declared MCP tool is registered somewhere", () => {
		const registered = registeredToolNames();
		const stray = Object.keys(MCP_TOOL_POLICY).filter((name) => !registered.has(name) && !DECLARED_ELSEWHERE.has(name));
		expect(stray).toEqual([]);
	});

	test("every declaration carries its gate check or its reason", () => {
		for (const [name, declaration] of Object.entries(MCP_TOOL_POLICY)) {
			if (declaration.kind === "repo-gated") expect(declaration.by.length, name).toBeGreaterThan(10);
			else expect(declaration.reason.length, name).toBeGreaterThan(10);
		}
		for (const [path, declaration] of Object.entries(REST_ROUTE_POLICY)) {
			if (declaration.kind === "repo-gated") expect(declaration.by.length, path).toBeGreaterThan(10);
			else expect(declaration.reason.length, path).toBeGreaterThan(10);
		}
	});
});
