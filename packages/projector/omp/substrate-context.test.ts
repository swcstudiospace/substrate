import { describe, expect, test } from "bun:test";
import { createContextHandler, MAX_IN_FLIGHT } from "./substrate-context.ts";

const ctx = { sessionManager: { getSessionId: () => "s-1" } };
const assistant = (text: string, timestamp = 1) => ({ message: { role: "assistant", timestamp, content: [{ type: "text", text }, { type: "toolCall" }] } });

describe("substrate-context extension", () => {
	test("sends a finished assistant message's text, and nothing for other messages", () => {
		const sent: unknown[] = [];
		const handler = createContextHandler({
			url: "http://127.0.0.1:1/",
			timeoutMs: 1_000,
			bearer: "t",
			fetchImpl: async (url, init) => {
				sent.push([url, JSON.parse(String(init.body))]);
				return new Response("{}");
			},
		});
		handler({ message: { role: "user", content: "hi" } }, ctx);
		handler(assistant("  "), ctx);
		handler(assistant("done"), ctx);
		expect(sent).toEqual([["http://127.0.0.1:1/context/append", { session_id: "s-1", kind: "output", id: expect.any(String), text: "done" }]]);
	});

	test("keeps the append inside the server's bounds", () => {
		const sent: { id: string }[] = [];
		const handler = createContextHandler({
			url: "http://127.0.0.1:1",
			timeoutMs: 1_000,
			bearer: "t",
			fetchImpl: async (_url, init) => {
				sent.push(JSON.parse(String(init.body)));
				return new Response("{}");
			},
		});
		handler({ message: { role: "assistant", timestamp: "9".repeat(300), content: "done" } }, ctx);
		handler(assistant("done"), { sessionManager: { getSessionId: () => "not a session id" } });
		expect(sent).toHaveLength(1);
		expect(sent[0]?.id).toHaveLength(200);
	});

	test("returns at once and stops sending while the server does not answer", () => {
		let calls = 0;
		const handler = createContextHandler({
			url: "http://127.0.0.1:1",
			timeoutMs: 1_000,
			bearer: "t",
			fetchImpl: () => {
				calls++;
				return new Promise<Response>(() => {});
			},
		});
		for (let i = 0; i <= MAX_IN_FLIGHT; i++) expect(handler(assistant(`m${i}`, i), ctx)).toBeUndefined();
		expect(calls).toBe(MAX_IN_FLIGHT);
	});
});
