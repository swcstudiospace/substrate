/** The context window behind the server's real doors: `createMcpServer` and `createHttpServer`. */
import { afterAll, describe, expect, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { AddressInfo } from "node:net";
import { loadConfig } from "../config.ts";
import type { GreptimeClient } from "../greptime.ts";
import { HindsightFake } from "../hindsight-fake.ts";
import { createMcpServer } from "../mcp.ts";
import { createObservability } from "../observe.ts";
import { createHttpServer } from "../server.ts";
import { Substrate } from "../service.ts";
import { FakeLedger } from "../session-rollback.testkit.ts";
import type { Surface } from "../types.ts";

// Generated per run: a literal token value in a tracked file trips the secret lock (store-lock.test.ts).
const OMP_TOKEN = `tok-omp-${crypto.randomUUID()}`;
const GUEST_TOKEN = `tok-guest-${crypto.randomUUID()}`;

const config = loadConfig({
	SUBSTRATE_CONTEXT_WINDOW: "on",
	SUBSTRATE_GUEST_TENANTS: "friend:guest-01",
	SUBSTRATE_TOKEN_OMP: OMP_TOKEN,
	SUBSTRATE_TOKEN_GUEST_01: GUEST_TOKEN,
});
const substrate = new Substrate(config, {
	index: null,
	greptime: new FakeLedger() as unknown as GreptimeClient,
	steering: { history: null, liveSessions: null },
	hindsightFetch: new HindsightFake().fetch,
});

const closers: Array<() => Promise<unknown>> = [];
afterAll(async () => {
	for (const close of closers.splice(0)) await close();
});

async function toolNames(surface: Surface): Promise<string[]> {
	const [near, far] = InMemoryTransport.createLinkedPair();
	const server = createMcpServer(substrate, surface);
	await server.connect(far);
	const client = new Client({ name: "context-doors", version: "1" });
	await client.connect(near);
	closers.push(async () => {
		await client.close();
		await server.close();
	});
	return (await client.listTools()).tools.map((tool) => tool.name);
}

async function serve() {
	const observability = createObservability(config, {});
	await observability.start();
	const server = createHttpServer(substrate, config, observability);
	const listening = Promise.withResolvers<void>();
	server.listen(0, "127.0.0.1", listening.resolve);
	await listening.promise;
	closers.push(async () => {
		const closed = Promise.withResolvers<void>();
		server.close(() => closed.resolve());
		server.closeAllConnections();
		await closed.promise;
		observability.stop();
	});
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/context/append`;
	return (token: string, body: string) =>
		fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body, signal: AbortSignal.timeout(4_000) });
}

describe("the context window's doors", () => {
	test("a guest surface gets neither the tools nor the route", async () => {
		expect(await toolNames("omp")).toEqual(expect.arrayContaining(["context_append", "context_window"]));
		const guest = await toolNames("guest-01");
		expect(guest).not.toContain("context_append");
		expect(guest).not.toContain("context_window");
		const post = await serve();
		expect((await post(GUEST_TOKEN, JSON.stringify({ session_id: "s-1", text: "hi" }))).status).toBe(403);
	});

	test("the route answers 400 to malformed JSON and 403 to a claimed surface", async () => {
		const post = await serve();
		const malformed = await post(OMP_TOKEN, "{not json");
		expect(malformed.status).toBe(400);
		expect(await malformed.json()).toEqual({ error: "request body is not valid JSON" });
		const claimed = await post(OMP_TOKEN, JSON.stringify({ session_id: "s-1", text: "hi", surface: "cursor" }));
		expect(claimed.status).toBe(403);
		expect(await claimed.json()).toMatchObject({ reason: "context-window.foreign-surface" });
	});
});
