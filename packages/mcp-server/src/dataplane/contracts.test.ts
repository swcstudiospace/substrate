import { describe, expect, test } from "bun:test";
import { argsKeys, CAPTURE_LIMITS, memberForTool, normalizeToolName, parseToolCallCapture } from "./contracts.ts";
import { receiptEvent } from "./fixtures.testkit.ts";

describe("memberForTool", () => {
	test.each([
		["mcp__substrate__search", "substrate"],
		["mcp__plugin_ultrathink_substrate__recall", "substrate"],
		["substrate_ultrathink_foo", "substrate"],
		["mcp__ultrathink_plan", "ultrathink"],
		["mcp__ultrathink-plane__plane_board", "ultrathink"],
		["mcp__plugin_ultrathink_ultrathink__ultrathink_plan", "ultrathink"],
		["mcp__agent-swarm__spawn", "swarm"],
		["mcp__agent-realm__run", "realm"],
		["mcp__gsd__state", "core"],
		["mcp__gsd-core__state", "core"],
		["gsd-planner", "core"],
		["MCP:memory_write", "substrate"],
		["MCP:ultrathink_plan", "ultrathink"],
		["MCP:plane_board", "ultrathink"],
		["MCP:browser_click", null],
		["substrate__memory_write", "substrate"],
		["agent-swarm__spawn", "swarm"],
		["gsd-core__state", "core"],
		["gsdx__state", null],
		["mcp__gsdx__state", null],
		["mcp__ultrathinker__plan", null],
		["mcp__substratex__search", null],
		["mcp__agent-swarmz__spawn", null],
		["bash", null],
	] as const)("%s", (tool, member) => {
		expect(memberForTool(tool)).toBe(member);
	});
});

describe("normalizeToolName", () => {
	test.each([
		["bash", "mcp-agent-swarm spawn --x 1", "mcp__agent-swarm__spawn"],
		["bash", "mcp-agent-realm run-cell", "mcp__agent-realm__run_cell"],
		["Bash", "mcp-claude_mem search", "mcp__claude_mem__search"],
		["_bash", "  mcp__ultrathink_plan -j '{}'", "mcp__ultrathink_plan"],
		["shell", "mcp-linear --help", "mcp__linear__"],
		["bash", "mcpx-linear list", "bash"],
		["bash", "ls mcp-linear", "bash"],
		["read", "mcp-linear list", "read"],
	])("%s: %s", (tool, command, name) => {
		expect(normalizeToolName(tool, { command })).toBe(name);
	});
});

describe("parseToolCallCapture", () => {
	test("accepts the key names argsKeys reports for an empty and an over-long argument name", () => {
		const keys = argsKeys({ "": 1, path: "a", ["k".repeat(CAPTURE_LIMITS.key + 1)]: 2 });
		expect(keys).toEqual(["k".repeat(CAPTURE_LIMITS.key), "path"]);
		expect(parseToolCallCapture({ ...receiptEvent().payload, args_keys: keys }).ok).toBe(true);
	});

	test("refuses a duration over the limit", () => {
		const payload = receiptEvent().payload;
		expect(parseToolCallCapture({ ...payload, duration_ms: CAPTURE_LIMITS.durationMs }).ok).toBe(true);
		expect(parseToolCallCapture({ ...payload, duration_ms: 1e308 })).toEqual({ ok: false, problem: "duration_ms" });
	});
});
