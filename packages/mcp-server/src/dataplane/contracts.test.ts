import { describe, expect, test } from "bun:test";
import { argsKeys, CAPTURE_LIMITS, memberForTool, mutatingTool, normalizeToolName, parseToolCallCapture } from "./contracts.ts";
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
		["mcp__gsdx_state", null],
		["mcp__swarm_run", "swarm"],
		["mcp__agent_swarm_spawn", "swarm"],
		["mcp__agent_realm_run", "realm"],
		["mcp__substrate_memory_search", "substrate"],
		["mcp__ultrathink_plane_plane_board", "ultrathink"],
		["mcp__ultrathink_answer", "ultrathink"],
		["mcp__ultrathinker__plan", null],
		["mcp__substratex__search", null],
		["mcp__agent-swarmz__spawn", null],
		["bash", null],
	] as const)("%s", (tool, member) => {
		expect(memberForTool(tool)).toBe(member);
	});
});

describe("mutatingTool", () => {
	test("judges an Omp-named member tool by its own name", () => {
		expect(mutatingTool("mcp__substrate_memory_search")).toBe(false);
		expect(mutatingTool("mcp__substrate_memory_write")).toBe(true);
		expect(mutatingTool("mcp__linear_search")).toBe(true);
	});
});

describe("normalizeToolName", () => {
	test("names a grouped substrate command by its served tool", () => {
		const name = (command: string) => normalizeToolName("bash", { command });
		expect(name("mcp-substrate memory write --x 1")).toBe("mcp__substrate__memory_write");
		expect(mutatingTool(name("mcp-substrate memory recall"))).toBe(false);
		expect(name("mcp-substrate memory_search foo")).toBe("mcp__substrate__memory_search");
		expect(name("mcp-swarm run job")).toBe("mcp__swarm__run");
	});
	test("names a grouped member shell command by its tool", () => {
		const name = (command: string) => normalizeToolName("bash", { command });
		expect(name("mcp-ultrathink-plane plane board")).toBe("mcp__ultrathink-plane__plane_board");
		expect(name("mcp-agent-realm checkpoint create --force")).toBe("mcp__agent-realm__checkpoint_create");
		expect(name("mcp-realm skills list")).toBe("mcp__realm__skills_list");
		expect(name("mcp-swarm swarm plan")).toBe("mcp__swarm__swarm_plan");
		expect(name("mcp-swarm swarm")).toBe("mcp__swarm__swarm");
		expect(name("mcp-realm skills --json")).toBe("mcp__realm__skills");
	});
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
