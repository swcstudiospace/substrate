import { describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { DragonflyContextStore } from "./dragonfly-store.ts";
import { KIND_MAXLEN, MAX_ITEM_CHARS, MemoryContextStore, WINDOW_TTL_S } from "./store.ts";
import { CONTEXT_WINDOW_DISABLED, ContextWindow, registerContextWindowTools, type Window } from "./tool.ts";

async function windowOf(service: ContextWindow, surface: "omp" | "cursor" = "omp", session_id = "s-1"): Promise<Window> {
	const out = await service.window(surface, { session_id, budget_tokens: 1_000_000 });
	if (!out.ok) throw new Error(out.error);
	return out;
}
const texts = (out: Window) => out.items.map((entry) => entry.text);

describe("context window", () => {
	test("off: both calls are refused as disabled and nothing is stored", async () => {
		const store = new MemoryContextStore();
		const off = new ContextWindow(false, store);
		expect(await off.append("omp", { session_id: "s-1", text: "hello" })).toMatchObject({ ok: false, reason: CONTEXT_WINDOW_DISABLED });
		expect(await off.window("omp", { session_id: "s-1" })).toMatchObject({ ok: false, reason: CONTEXT_WINDOW_DISABLED });
		expect(await store.read({ surface: "omp", sessionId: "s-1" })).toEqual([]);
	});

	test("a repeated chunk id is stored once, and only within its session", async () => {
		const service = new ContextWindow(true, new MemoryContextStore());
		expect(await service.append("omp", { session_id: "s-1", id: "c1", text: "first" })).toMatchObject({ stored: true, duplicate: false });
		expect(await service.append("omp", { session_id: "s-1", id: "c1", text: "second" })).toMatchObject({ stored: false, duplicate: true, degraded: false });
		expect(await service.append("omp", { session_id: "s-2", id: "c1", text: "other" })).toMatchObject({ stored: true });
		expect(texts(await windowOf(service))).toEqual(["first"]);
	});

	test("another surface, an anonymous caller and a claimed surface are refused", async () => {
		const service = new ContextWindow(true, new MemoryContextStore());
		await service.append("omp", { session_id: "s-1", text: "mine" });
		expect(await service.window("cursor", { session_id: "s-1" })).toMatchObject({ ok: false, reason: "context-window.foreign-session" });
		expect(await service.append("cursor", { session_id: "s-1", text: "theirs" })).toMatchObject({ ok: false, reason: "context-window.foreign-session" });
		expect(await service.window("cursor", { session_id: "s-1", surface: "omp" })).toMatchObject({ ok: false, reason: "context-window.foreign-surface" });
		expect(await service.window(null, { session_id: "s-1" })).toMatchObject({ ok: false, reason: "context-window.unauthenticated" });
		expect(texts(await windowOf(service))).toEqual(["mine"]);
	});

	test("secrets are redacted before storage and an oversize chunk is cut and marked", async () => {
		const service = new ContextWindow(true, new MemoryContextStore());
		const secret = `ghp_${"a1B2".repeat(9)}`;
		await service.append("omp", { session_id: "s-1", text: `token ${secret}` });
		expect(await service.append("omp", { session_id: "s-1", text: "y ".repeat(MAX_ITEM_CHARS) })).toMatchObject({ stored: true, truncated: true });
		const [redacted, long] = (await windowOf(service)).items;
		expect(redacted?.text).not.toContain(secret);
		expect(long).toMatchObject({ truncated: true });
		expect(long?.text.length).toBe(MAX_ITEM_CHARS);
	});

	test("output is bounded without evicting pinned, and the window expires", async () => {
		let now = 1_000;
		const service = new ContextWindow(true, new MemoryContextStore(() => now), () => now);
		await service.append("omp", { session_id: "s-1", kind: "pinned", text: "keep" });
		for (let i = 0; i <= KIND_MAXLEN.output; i++) await service.append("omp", { session_id: "s-1", text: `out ${i}` });
		const kept = texts(await windowOf(service));
		expect(kept.length).toBe(KIND_MAXLEN.output + 1);
		expect(kept.slice(0, 2)).toEqual(["keep", "out 1"]);
		now += WINDOW_TTL_S * 1000 + 1;
		expect(texts(await windowOf(service))).toEqual([]);
	});

	test("a store that cannot answer, or none at all, degrades without refusing", async () => {
		const down = new DragonflyContextStore({ eval: () => Promise.reject(new Error("connection refused")) });
		for (const service of [new ContextWindow(true, down), new ContextWindow(true, null)]) {
			expect(await service.append("omp", { session_id: "s-1", text: "hi" })).toMatchObject({ ok: true, stored: false, degraded: true });
			expect(await service.window("omp", { session_id: "s-1" })).toMatchObject({ ok: true, degraded: true, items: [] });
		}
	});

	test("the MCP tools act as the caller's surface and mark a refusal as an error", async () => {
		const service = new ContextWindow(true, new MemoryContextStore());
		const connect = async (surface: "omp" | "cursor") => {
			const server = new McpServer({ name: "t", version: "0" });
			registerContextWindowTools(server, service, surface);
			const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
			const client = new Client({ name: "t", version: "0" });
			await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
			return client;
		};
		const omp = await connect("omp");
		await omp.callTool({ name: "context_append", arguments: { session_id: "s-1", text: "pinned fact", kind: "pinned" } });
		const own = await omp.callTool({ name: "context_window", arguments: { session_id: "s-1" } });
		expect(JSON.stringify(own.content)).toContain("pinned fact");
		const cursor = await connect("cursor");
		const foreign = await cursor.callTool({ name: "context_window", arguments: { session_id: "s-1" } });
		expect(foreign.isError).toBe(true);
		expect(JSON.stringify(foreign.content)).not.toContain("pinned fact");
	});
});
