import { describe, expect, test } from "bun:test";
import type { EventInput } from "../types.ts";
import { argsDigest, type ToolCallCapture } from "./contracts.ts";
import { restReport, ServerReceipts, type ServerCall } from "./server-receipts.ts";

const ARGS = { text: "a fact", scope: "repo:acme/app" };

const call = (callId?: string): ServerCall => ({ surface: "omp", call: { id: 1, tool: "memory_write", args: ARGS, ...(callId === undefined ? {} : { callId }) }, outcome: "ok", startedAt: 0, durationMs: 3 });

const harness = (callId: string): ToolCallCapture => ({ call_id: callId, tool: "mcp__plugin_substrate_substrate__memory_write", outcome: "ok", started_at: new Date(0).toISOString(), duration_ms: 3, args_digest: argsDigest(ARGS), args_keys: ["scope", "text"] });

function receipts(capacity?: number): { store: ServerReceipts; emitted: EventInput[] } {
	const emitted: EventInput[] = [];
	const store = new ServerReceipts(
		async (event) => {
			emitted.push(event);
			return { stored: true };
		},
		60_000,
		capacity,
	);
	return { store, emitted };
}

describe("server receipts", () => {
	test("a harness report cancels the held receipt of the same call, in either order", async () => {
		const { store, emitted } = receipts();
		store.offer(call("toolu_1"));
		store.reported("omp", harness("toolu_1"));
		store.reported("omp", harness("toolu_2"));
		store.offer(call("toolu_2"));
		await store.flush();
		expect(emitted).toEqual([]);
	});

	test("without a call id one harness report cancels one receipt of the same tool and arguments", async () => {
		const { store, emitted } = receipts();
		store.offer(call());
		store.offer(call());
		store.reported("omp", harness("h-1"));
		await store.flush();
		expect(emitted).toHaveLength(1);
	});

	test("Cursor's and Grok's tool names cancel the receipt of the same substrate tool", async () => {
		const { store, emitted } = receipts();
		for (const tool of ["MCP:memory_write", "substrate__memory_write"]) {
			store.offer(call());
			store.reported("omp", { ...harness("h-1"), tool });
		}
		await store.flush();
		expect(emitted).toEqual([]);
	});

	test("a REST post that reports is not a call to capture", () => {
		expect(restReport("events", { kind: "note", payload: { action: "tool.receipt" } })).toBe(true);
		expect(restReport("events", { kind: "tool.call", summary: "cursor tool call" })).toBe(true);
		expect(restReport("events", { kind: "note", payload: { action: "ledger.spool.manifest" } })).toBe(true);
		expect(restReport("events", { kind: "note", summary: "noted" })).toBe(false);
		expect(restReport("memory_write", { kind: "tool.call" })).toBe(false);
		// The hooks post these on their own; the agent made no call.
		expect(restReport("presence_publish", { session_id: "s1" })).toBe(true);
		expect(restReport("next_action", { session_id: "s1" })).toBe(true);
	});

	test("a report on another surface never cancels a server receipt, even with the same call id", async () => {
		const { store, emitted } = receipts();
		store.offer(call("toolu_1"));
		store.reported("claude-code", harness("toolu_1"));
		store.reported("codex", harness("toolu_2"));
		store.offer(call("toolu_2"));
		await store.flush();
		expect(emitted).toHaveLength(2);
		expect(emitted.map((event) => event.surface)).toEqual(["omp", "omp"]);
	});

	test("another call id or a digest-only report on another surface cancels nothing", async () => {
		const { store, emitted } = receipts();
		store.offer(call("toolu_1"));
		store.reported("codex", harness("toolu_9"));
		store.offer(call());
		store.reported("claude-code", harness("toolu_3"));
		await store.flush();
		expect(emitted).toHaveLength(2);

		const early = receipts();
		early.store.reported("claude-code", harness("toolu_3"));
		early.store.offer(call());
		await early.store.flush();
		expect(early.emitted).toHaveLength(1);
	});

	const member = (tool: string, callId = "own-1", sessionId = "ultrathink:p-1"): EventInput => ({
		surface: "omp",
		kind: "tool.call",
		session_id: sessionId,
		summary: `${tool} ok`,
		payload: { action: "tool.receipt", ...harness(callId), tool },
	});

	test("a member's receipt gives way to the harness's of the same call, in either order", async () => {
		const { store, emitted } = receipts();
		expect(store.hold(member("ultrathink_plan"))).toBe("held");
		store.reported("omp", { ...harness("toolu_1"), tool: "mcp__ultrathink__ultrathink_plan" });
		store.reported("omp", { ...harness("toolu_2"), tool: "mcp__swarm__run" });
		expect(store.hold(member("swarm_run"))).toBe("reported");
		await store.flush();
		expect(emitted).toEqual([]);
	});

	test("a member's receipt is appended once when no harness reports that call", async () => {
		const { store, emitted } = receipts();
		store.hold(member("ultrathink_plan"));
		store.hold(member("ultrathink_plan"));
		store.reported("codex", { ...harness("toolu_1"), tool: "mcp__swarm__run" });
		store.reported("omp", { ...harness("toolu_2"), tool: "mcp__ultrathink__ultrathink_status" });
		store.reported("omp", { ...harness("toolu_3"), tool: "mcp__swarm__plan" });
		await store.flush();
		expect(emitted).toEqual([member("ultrathink_plan")]);
	});

	test("a harness's receipt, a substrate one and one over capacity are not held", () => {
		const { store } = receipts(1);
		expect(store.hold(member("mcp__ultrathink__ultrathink_plan", "own-1", "s-1"))).toBeNull();
		expect(store.hold(member("substrate_memory_write"))).toBeNull();
		expect(store.hold(member("bash"))).toBeNull();
		expect(store.hold(member("swarm_run", "a"))).toBe("held");
		expect(store.hold(member("swarm_run", "b"))).toBeNull();
	});

	test("a member's receipt the ledger would refuse is not held", async () => {
		const { store, emitted } = receipts();
		expect(store.hold({ ...member("swarm_run"), summary: "" })).toBeNull();
		expect(store.hold({ ...member("swarm_run"), surface: "nobody" as EventInput["surface"] })).toBeNull();
		await store.flush();
		expect(emitted).toEqual([]);
	});

	test("a member's report gives way to a harness report of the same call on another surface (ULTRA-1)", async () => {
		const held = receipts();
		expect(held.store.hold(member("ultrathink_plan", "toolu_1"))).toBe("held");
		held.store.reported("claude-code", { ...harness("toolu_1"), tool: "mcp__ultrathink__ultrathink_plan" });
		await held.store.flush();
		expect(held.emitted).toEqual([]);

		const early = receipts();
		early.store.reported("codex", { ...harness("toolu_1"), tool: "mcp__ultrathink__ultrathink_plan" });
		expect(early.store.hold(member("ultrathink_plan", "toolu_1"))).toBe("reported");
		await early.store.flush();
		expect(early.emitted).toEqual([]);
	});

	test("a reused default member call id own-1 does not cancel across surfaces for a different tool or digest", async () => {
		const otherTool = receipts();
		expect(otherTool.store.hold(member("ultrathink_plan"))).toBe("held");
		otherTool.store.reported("claude-code", { ...harness("own-1"), tool: "mcp__ultrathink__ultrathink_status" });
		await otherTool.store.flush();
		expect(otherTool.emitted).toEqual([member("ultrathink_plan")]);

		const otherDigest = receipts();
		expect(otherDigest.store.hold(member("ultrathink_plan"))).toBe("held");
		otherDigest.store.reported("codex", { ...harness("own-1"), tool: "mcp__ultrathink__ultrathink_plan", args_digest: argsDigest({ text: "another fact" }) });
		await otherDigest.store.flush();
		expect(otherDigest.emitted).toEqual([member("ultrathink_plan")]);

		const early = receipts();
		early.store.reported("claude-code", { ...harness("own-1"), tool: "mcp__ultrathink__ultrathink_status" });
		expect(early.store.hold(member("ultrathink_plan"))).toBe("held");
		await early.store.flush();
		expect(early.emitted).toEqual([member("ultrathink_plan")]);
	});

	test("a report on another surface with the same member, tool and digest but a different call id does not cancel the held member receipt (F-17)", async () => {
		const held = receipts();
		expect(held.store.hold(member("ultrathink_plan", "toolu_1"))).toBe("held");
		held.store.reported("claude-code", { ...harness("toolu_forged"), tool: "mcp__ultrathink__ultrathink_plan" });
		await held.store.flush();
		expect(held.emitted).toEqual([member("ultrathink_plan", "toolu_1")]);

		const early = receipts();
		early.store.reported("codex", { ...harness("toolu_forged"), tool: "mcp__ultrathink__ultrathink_plan" });
		expect(early.store.hold(member("ultrathink_plan", "toolu_1"))).toBe("held");
		await early.store.flush();
		expect(early.emitted).toEqual([member("ultrathink_plan", "toolu_1")]);
	});

	test("Ultrathink's mount-named Plane report gives way to Omp's report of the same call", async () => {
		const { store, emitted } = receipts();
		expect(store.hold(member("mcp__ultrathink-plane__plane_board"))).toBe("held");
		store.reported("omp", { ...harness("toolu_1"), tool: "mcp__ultrathink_plane_plane_board" });
		await store.flush();
		expect(emitted).toEqual([]);
	});

	test("Omp's single-underscore names match the member's and the server's receipts, one call each", async () => {
		const { store, emitted } = receipts();
		store.offer(call());
		store.reported("omp", { ...harness("toolu_1"), tool: "mcp__substrate_memory_write" });
		store.hold(member("swarm_run", "own-1", "swarm:p-1"));
		store.hold(member("swarm_status", "own-2", "swarm:p-1"));
		store.reported("omp", { ...harness("toolu_2"), tool: "mcp__swarm_run" });
		await store.flush();
		expect(emitted).toEqual([member("swarm_status", "own-2", "swarm:p-1")]);
	});

	test("a shell-mounted capture matches without the digest and answers for one call only", async () => {
		const { store, emitted } = receipts();
		const shell = { ...harness("toolu_1"), tool: "mcp__agent-realm__run", args_digest: argsDigest({ command: "mcp-agent-realm run" }), args_keys: ["command"] };
		store.hold(member("realm_run", "own-1", "realm:p-1"));
		store.hold(member("realm_run", "own-2", "realm:p-1"));
		store.reported("omp", shell);
		await store.flush();
		expect(emitted).toEqual([member("realm_run", "own-2", "realm:p-1")]);
	});

	test("a shell-mounted capture on another surface does not cancel a held member's receipt", async () => {
		const { store, emitted } = receipts();
		const shell = { ...harness("toolu_1"), tool: "mcp__agent-realm__run", args_digest: argsDigest({ command: "mcp-agent-realm run" }), args_keys: ["command"] };
		expect(store.hold(member("realm_run", "own-1", "realm:p-1"))).toBe("held");
		store.reported("claude-code", shell);
		await store.flush();
		expect(emitted).toEqual([member("realm_run", "own-1", "realm:p-1")]);
	});

	test("what does not fit is dropped and counted", async () => {
		const { store, emitted } = receipts(1);
		store.offer(call("a"));
		store.offer(call("b"));
		await store.flush();
		expect(emitted).toHaveLength(1);
		expect(store.dropped).toBe(1);
	});
});
