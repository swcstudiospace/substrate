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
	});

	test("another surface's report and another call id cancel nothing", async () => {
		const { store, emitted } = receipts();
		store.offer(call("toolu_1"));
		store.reported("codex", harness("toolu_1"));
		store.reported("omp", harness("toolu_9"));
		await store.flush();
		expect(emitted.map((event) => event.payload?.["call_id"])).toEqual(["toolu_1"]);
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
