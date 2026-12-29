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

	test("another surface cannot read, write or claim a window; anonymous and claimed surfaces are refused", async () => {
		const service = new ContextWindow(true, new MemoryContextStore());
		// Using the session id first does not take it from its owner.
		await service.append("cursor", { session_id: "s-1", kind: "pinned", text: "theirs" });
		expect(await service.append("omp", { session_id: "s-1", text: "mine" })).toMatchObject({ ok: true, stored: true });
		expect(texts(await windowOf(service))).toEqual(["mine"]);
		expect(texts(await windowOf(service, "cursor"))).toEqual(["theirs"]);
		expect(await service.window("cursor", { session_id: "s-1", surface: "omp" })).toMatchObject({ ok: false, reason: "context-window.foreign-surface" });
		expect(await service.window(null, { session_id: "s-1" })).toMatchObject({ ok: false, reason: "context-window.unauthenticated" });
	});

	test("ids are the caller's, and a default id follows the stored text", async () => {
		const service = new ContextWindow(true, new MemoryContextStore());
		const append = (text: string, id?: string) => service.append("omp", { session_id: "s-1", text, ...(id === undefined ? {} : { id }) });
		const token = (fill: string) => `ghp_${fill.repeat(36)}`;
		expect(await append("a", token("a"))).toMatchObject({ stored: true });
		const second = await append("b", token("b"));
		expect(second).toMatchObject({ stored: true });
		expect(JSON.stringify(second)).not.toContain(token("b"));
		expect(await append("c", "1700000000:abc")).toMatchObject({ id: "1700000000:abc" });
		const long = "y ".repeat(MAX_ITEM_CHARS);
		expect(await append(`${long}one`)).toMatchObject({ stored: true });
		expect(await append(`${long}two`)).toMatchObject({ duplicate: true });
	});

	test("the Dragonfly store maps script replies and skips a malformed entry", async () => {
		const stored = { id: "a", kind: "output", text: "old", at: 1, truncated: false } as const;
		const newer = { ...stored, id: "b", text: "new", at: 2 };
		const entry = (value: unknown) => ["1-0", ["i", JSON.stringify(value)]];
		const scope = { surface: "omp", sessionId: "s-1" } as const;
		const answering = (reply: unknown) => new DragonflyContextStore({ eval: () => Promise.resolve(reply) });
		expect(await answering(0).append(scope, stored)).toBe("stored");
		expect(await answering(1).append(scope, stored)).toBe("duplicate");
		await expect(answering(null).append(scope, stored)).rejects.toThrow("unexpected reply");
		// Streams arrive in kind order, each newest first.
		expect(await answering([[], [], [], [entry(newer), entry({ id: 1 }), entry(stored)]]).read(scope)).toEqual([stored, newer]);
		await expect(answering(0).read(scope)).rejects.toThrow("unexpected reply");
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

	test("a window plane takes pinned appends and decides what a read serves", async () => {
		const service = new ContextWindow(true, new MemoryContextStore());
		await service.append("omp", { session_id: "s-1", id: "a", text: "rolled back" });
		await service.append("omp", { session_id: "s-1", id: "b", text: "kept" });
		const pinned: string[] = [];
		service.plane = {
			filter: async (_surface, _session, items) => ({ items: items.filter((item) => item.id !== "a"), degraded: true }),
			pin: async (_surface, input) => {
				pinned.push(input.slot);
				return { ok: false, reason: "dataplane.refused", error: "32 slots are pinned; unpin one first" };
			},
		};
		expect(await service.append("omp", { session_id: "s-1", kind: "pinned", id: "goal", text: "ship it" })).toMatchObject({ ok: false, reason: "dataplane.refused" });
		expect(pinned).toEqual(["goal"]);
		expect(await service.window("omp", { session_id: "s-1" })).toMatchObject({ degraded: true, items: [{ id: "b" }] });
	});

	test("a removed item leaves the window and can be appended again", async () => {
		const store = new MemoryContextStore();
		const service = new ContextWindow(true, store);
		await service.append("omp", { session_id: "s-1", id: "a", text: "one" });
		expect(await store.remove({ surface: "omp", sessionId: "s-1" }, ["a", "missing"])).toBe(1);
		expect(await service.append("omp", { session_id: "s-1", id: "a", text: "one" })).toMatchObject({ stored: true });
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
		const other = await cursor.callTool({ name: "context_window", arguments: { session_id: "s-1" } });
		expect(JSON.stringify(other.content)).not.toContain("pinned fact");
		const foreign = await cursor.callTool({ name: "context_window", arguments: { session_id: "s-1", surface: "omp" } });
		expect(foreign.isError).toBe(true);
		expect(JSON.stringify(foreign.content)).not.toContain("pinned fact");
	});
});
