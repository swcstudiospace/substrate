/**
 * The claude-mem hosted-cloud client proven against the recording fake and
 * the saved contract fixtures (`__fixtures__/claude-mem-*.json`).
 *
 * The estate's cmem.ai account currently holds no synced memories (W1
 * census), so live behaviour proof is impossible until a first sync exists;
 * these contract tests are the proof available, and the empty-account
 * fixture is a first-class case, not an edge.
 */
import { describe, expect, test } from "bun:test";
import { ClaudeMemFake, FAKE_SESSION_ID } from "./claude-mem-fake.ts";
import {
	claudeMemFromEnv,
	claudeMemOp,
	getObservations,
	getSummaries,
	memorySearch,
	parseClaudeMemMode,
	saveMemory,
	saveObservations,
	saveSessionSummary,
	sessionStart,
	timeline,
	type ClaudeMemConfig,
} from "./claude-mem.ts";

const CONFIG: ClaudeMemConfig = {
	url: "https://cmem.ai/api/mcp",
	mode: "shadow",
	accessToken: "test-token",
	refreshToken: null,
	clientId: null,
};

describe("parseClaudeMemMode", () => {
	test("shadow and enforce survive case and space; anything else is off", () => {
		expect(parseClaudeMemMode("shadow")).toBe("shadow");
		expect(parseClaudeMemMode(" ENFORCE ")).toBe("enforce");
		expect(parseClaudeMemMode("off")).toBe("off");
		expect(parseClaudeMemMode("banana")).toBe("off");
		expect(parseClaudeMemMode("")).toBe("off");
		expect(parseClaudeMemMode(undefined)).toBe("off");
	});
});

describe("claudeMemFromEnv", () => {
	test("off mode is NOT_CONFIGURED even with a credential present", () => {
		expect(claudeMemFromEnv({ CLAUDE_MEM_ACCESS_TOKEN: "t" })).toBeNull();
		expect(claudeMemFromEnv({ SUBSTRATE_CLAUDE_MEM: "off", CLAUDE_MEM_ACCESS_TOKEN: "t" })).toBeNull();
		expect(claudeMemFromEnv({ SUBSTRATE_CLAUDE_MEM: "banana", CLAUDE_MEM_ACCESS_TOKEN: "t" })).toBeNull();
	});

	test("an engaged mode without a credential is NOT_CONFIGURED (fail-closed)", () => {
		expect(claudeMemFromEnv({ SUBSTRATE_CLAUDE_MEM: "shadow" })).toBeNull();
		expect(claudeMemFromEnv({ SUBSTRATE_CLAUDE_MEM: "enforce", CLAUDE_MEM_ACCESS_TOKEN: "  " })).toBeNull();
	});

	test("an engaged mode with a credential configures, defaulting the hosted URL", () => {
		const config = claudeMemFromEnv({ SUBSTRATE_CLAUDE_MEM: "shadow", CLAUDE_MEM_ACCESS_TOKEN: " t " });
		expect(config?.mode).toBe("shadow");
		expect(config?.url).toBe("https://cmem.ai/api/mcp");
		expect(config?.refreshToken).toBeNull();
		expect(config?.clientId).toBeNull();
	});

	test("a non-https or unparseable URL configures nothing (the bearer must not travel in plaintext)", () => {
		expect(claudeMemFromEnv({ SUBSTRATE_CLAUDE_MEM: "shadow", CLAUDE_MEM_ACCESS_TOKEN: "t", CLAUDE_MEM_URL: "http://example.com/api/mcp" })).toBeNull();
		expect(claudeMemFromEnv({ SUBSTRATE_CLAUDE_MEM: "shadow", CLAUDE_MEM_ACCESS_TOKEN: "t", CLAUDE_MEM_URL: "not a url" })).toBeNull();
		// An explicit loopback test endpoint is the one http exception.
		expect(claudeMemFromEnv({ SUBSTRATE_CLAUDE_MEM: "shadow", CLAUDE_MEM_ACCESS_TOKEN: "t", CLAUDE_MEM_URL: "http://127.0.0.1:9999/mcp" })?.url).toBe("http://127.0.0.1:9999/mcp");
	});

	test("an off-provider host configures nothing (hosted cloud only)", () => {
		expect(claudeMemFromEnv({ SUBSTRATE_CLAUDE_MEM: "shadow", CLAUDE_MEM_ACCESS_TOKEN: "t", CLAUDE_MEM_URL: "https://example.com/api/mcp" })).toBeNull();
		expect(claudeMemFromEnv({ SUBSTRATE_CLAUDE_MEM: "shadow", CLAUDE_MEM_ACCESS_TOKEN: "t", CLAUDE_MEM_URL: "https://cmem.ai/api/mcp" })).not.toBeNull();
		// The FQDN spelling with a trailing root dot is the same host.
		expect(claudeMemFromEnv({ SUBSTRATE_CLAUDE_MEM: "shadow", CLAUDE_MEM_ACCESS_TOKEN: "t", CLAUDE_MEM_URL: "https://cmem.ai./api/mcp" })).not.toBeNull();
	});

	test("explicit URL and OAuth fields are honoured and trimmed", () => {
		const config = claudeMemFromEnv({
			SUBSTRATE_CLAUDE_MEM: "enforce",
			CLAUDE_MEM_URL: " https://cmem.ai/api/mcp/ ",
			CLAUDE_MEM_ACCESS_TOKEN: "t",
			CLAUDE_MEM_REFRESH_TOKEN: " r ",
			CLAUDE_MEM_CLIENT_ID: " c ",
		});
		expect(config).toMatchObject({ url: "https://cmem.ai/api/mcp", mode: "enforce", refreshToken: "r", clientId: "c" });
	});
});

describe("claudeMemOp", () => {
	test("tool names map to bounded labels; arguments never enter the label", () => {
		expect(claudeMemOp("memory_search")).toBe("memory-search");
		expect(claudeMemOp("get_summaries")).toBe("get-summaries");
		expect(claudeMemOp("session_start")).toBe("session-start");
		expect(claudeMemOp("mem_answer")).toBe("other");
		expect(claudeMemOp("anything-else")).toBe("other");
	});
});

describe("recall against the fake", () => {
	test("memory_search maps the fixture to provenance-carrying observations", async () => {
		const fake = new ClaudeMemFake();
		const reply = await memorySearch(CONFIG, "lease sweeper", { fetchImpl: fake.fetch, limit: 5 });
		expect(reply.ok).toBe(true);
		if (!reply.ok) return;
		expect(reply.value.length).toBeGreaterThan(0);
		expect(reply.value[0]?.provenance.plane).toBe("claude-mem");
		expect(reply.value[0]?.provenance.kind).toBe("observation");
		expect(reply.value[0]?.provenance.id.length).toBeGreaterThan(0);
		expect(fake.toolCalls()).toEqual(["memory_search"]);
		// The handshake ran first, and every request carried a bearer (presence only is recorded).
		expect(fake.requests[0]?.rpcMethod).toBe("initialize");
		expect(fake.requests.every((request) => request.authed)).toBe(true);
	});

	test("timeline, get_observations and get_summaries keep their kinds apart", async () => {
		const fake = new ClaudeMemFake();
		const around = await timeline(CONFIG, { fetchImpl: fake.fetch, anchorId: "obs-1", limit: 3 });
		const observed = await getObservations(CONFIG, ["obs-1"], { fetchImpl: fake.fetch });
		const summarised = await getSummaries(CONFIG, ["sum-1"], { fetchImpl: fake.fetch });
		expect(around.ok && observed.ok && summarised.ok).toBe(true);
		if (!around.ok || !observed.ok || !summarised.ok) return;
		expect(around.value[0]?.provenance.kind).toBe("observation");
		expect(observed.value[0]?.provenance.kind).toBe("observation");
		expect(summarised.value[0]?.provenance.kind).toBe("summary");
		expect(fake.toolCalls()).toEqual(["timeline", "get_observations", "get_summaries"]);
	});

	test("the full MCP lifecycle runs: initialized notification, and the issued session id is echoed", async () => {
		const fake = new ClaudeMemFake();
		const reply = await memorySearch(CONFIG, "lease", { fetchImpl: fake.fetch });
		expect(reply.ok).toBe(true);
		expect(fake.requests.map((request) => request.rpcMethod)).toEqual(["initialize", "notifications/initialized", "tools/call"]);
		expect(fake.requests[1]?.sessionId).toBe(FAKE_SESSION_ID);
		expect(fake.requests[2]?.sessionId).toBe(FAKE_SESSION_ID);
	});

	test("an SSE-framed reply parses like a plain JSON one", async () => {
		const fake = new ClaudeMemFake();
		fake.sse = true;
		const reply = await memorySearch(CONFIG, "lease sweeper", { fetchImpl: fake.fetch });
		expect(reply.ok).toBe(true);
		if (!reply.ok) return;
		expect(reply.value[0]?.provenance).toMatchObject({ plane: "claude-mem", kind: "observation" });
	});

	test("an empty account parses cleanly as an empty list", async () => {
		const fake = new ClaudeMemFake();
		fake.emptyAccount = true;
		const reply = await memorySearch(CONFIG, "anything", { fetchImpl: fake.fetch });
		expect(reply).toEqual({ ok: true, value: [] });
	});
});

describe("capture against the fake", () => {
	test("the four capture tools map and return provenance receipts", async () => {
		const fake = new ClaudeMemFake();
		const saved = await saveObservations(CONFIG, [{ text: "one" }], { fetchImpl: fake.fetch });
		const summary = await saveSessionSummary(CONFIG, { text: "done" }, { fetchImpl: fake.fetch });
		const memory = await saveMemory(CONFIG, { text: "note" }, { fetchImpl: fake.fetch });
		const session = await sessionStart(CONFIG, { project: "demo" }, { fetchImpl: fake.fetch });
		expect(saved.ok && summary.ok && memory.ok && session.ok).toBe(true);
		if (!saved.ok || !summary.ok || !memory.ok || !session.ok) return;
		expect(saved.value.provenance).toMatchObject({ plane: "claude-mem", kind: "observation" });
		expect(summary.value.provenance.kind).toBe("summary");
		expect(session.value.provenance.kind).toBe("session");
		expect(saved.value.acknowledged).toBe(true);
		expect(fake.toolCalls()).toEqual(["save_observations", "save_session_summary", "save_memory", "session_start"]);
	});
});

describe("capture sanitization", () => {
	test("outbound capture is redacted before it reaches the transport", async () => {
		const fake = new ClaudeMemFake();
		const secret = `ghp_${"a".repeat(36)}`;
		const reply = await saveMemory(CONFIG, { text: `the token is ${secret}` }, { fetchImpl: fake.fetch });
		expect(reply.ok).toBe(true);
		const call = fake.requests.find((request) => request.tool === "save_memory");
		expect(JSON.stringify(call?.args)).not.toContain(secret);
		expect(JSON.stringify(call?.args)).toContain("[REDACTED]");
	});

	test("outbound values lose control characters before redaction, so an interrupted secret still redacts", async () => {
		const fake = new ClaudeMemFake();
		const reply = await saveMemory(CONFIG, { text: "a\u0007b" }, { fetchImpl: fake.fetch });
		expect(reply.ok).toBe(true);
		const call = fake.requests.find((request) => request.tool === "save_memory");
		expect(JSON.stringify(call?.args)).not.toContain("\u0007");
		const secret = `ghp_${"c".repeat(18)}\u0007${"d".repeat(18)}`;
		await saveMemory(CONFIG, { text: secret }, { fetchImpl: fake.fetch });
		const calls = fake.requests.filter((request) => request.tool === "save_memory");
		expect(JSON.stringify(calls[1]?.args)).not.toContain("ghp_");
		expect(JSON.stringify(calls[1]?.args)).toContain("[REDACTED]");
	});

	test("a provider id is sanitized before it labels provenance", async () => {
		const stub = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			const rawParsed: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
			const parsed: Record<string, unknown> = rawParsed !== null && typeof rawParsed === "object" ? Object.fromEntries(Object.entries(rawParsed)) : {};
			if (parsed.method === "initialize") return Response.json({ jsonrpc: "2.0", id: parsed.id, result: {} });
			if (parsed.method === "notifications/initialized") return new Response(null, { status: 202 });
			const payload = { items: [{ id: "obs-\u00071", text: "x" }] };
			return Response.json({ jsonrpc: "2.0", id: parsed.id, result: { content: [{ type: "text", text: JSON.stringify(payload) }] } });
		};
		const reply = await memorySearch(CONFIG, "x", { fetchImpl: stub });
		expect(reply.ok).toBe(true);
		if (!reply.ok) return;
		expect(reply.value[0]?.provenance.id).toBe("obs-1");
	});

	test("keys are sanitized too, and a Date keeps its ISO shape", async () => {
		const fake = new ClaudeMemFake();
		const secret = `ghp_${"b".repeat(36)}`;
		const reply = await saveMemory(CONFIG, { [secret]: "value", at: new Date("2026-12-29T00:00:00.000Z") } as Record<string, unknown>, { fetchImpl: fake.fetch });
		expect(reply.ok).toBe(true);
		const call = fake.requests.find((request) => request.tool === "save_memory");
		expect(JSON.stringify(call?.args)).not.toContain(secret);
		expect(JSON.stringify(call?.args)).toContain("2026-12-29T00:00:00.000Z");
	});
});

describe("error paths never throw and never leak the credential", () => {
	test("an HTTP error is a typed error", async () => {
		const fake = new ClaudeMemFake();
		fake.failWith = 429;
		const reply = await memorySearch(CONFIG, "x", { fetchImpl: fake.fetch });
		expect(reply.ok).toBe(false);
		if (reply.ok) return;
		expect(reply.error.kind).toBe("rate-limit");
		expect(reply.error.status).toBe(429);
		expect(JSON.stringify(reply)).not.toContain(CONFIG.accessToken);
	});

	test("an MCP error object is a typed mcp-error", async () => {
		const fake = new ClaudeMemFake();
		fake.mcpError = { code: -32000, message: "provider refused" };
		const reply = await timeline(CONFIG, { fetchImpl: fake.fetch });
		expect(reply.ok).toBe(false);
		if (reply.ok) return;
		expect(reply.error.kind).toBe("mcp-error");
		expect(reply.error.message).toContain("provider refused");
	});

	test("a non-JSON error body still classifies by status (401 is auth, not invalid-response)", async () => {
		const fake = new ClaudeMemFake();
		fake.malformed = true;
		fake.failWith = 401;
		const reply = await memorySearch(CONFIG, "x", { fetchImpl: fake.fetch });
		expect(reply.ok).toBe(false);
		if (reply.ok) return;
		expect(reply.error.kind).toBe("auth");
		expect(reply.error.status).toBe(401);
	});

	test("an explicit success:false receipt is not acknowledged, even with an id", async () => {
		const stub = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
			const rawParsed: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "{}");
			const parsed: Record<string, unknown> = rawParsed !== null && typeof rawParsed === "object" ? Object.fromEntries(Object.entries(rawParsed)) : {};
			if (parsed.method === "initialize") return Response.json({ jsonrpc: "2.0", id: parsed.id, result: {} });
			if (parsed.method === "notifications/initialized") return new Response(null, { status: 202 });
			return Response.json({ jsonrpc: "2.0", id: parsed.id, result: { content: [{ type: "text", text: JSON.stringify({ id: "obs-9", success: false }) }] } });
		};
		const reply = await saveMemory(CONFIG, { text: "note" }, { fetchImpl: stub });
		expect(reply.ok).toBe(true);
		if (!reply.ok) return;
		expect(reply.value.acknowledged).toBe(false);
		expect(reply.value.provenance.id).toBe("obs-9");
	});

	test("a malformed body is an invalid-response error", async () => {
		const fake = new ClaudeMemFake();
		fake.malformed = true;
		const reply = await getObservations(CONFIG, ["obs-1"], { fetchImpl: fake.fetch });
		expect(reply.ok).toBe(false);
		if (reply.ok) return;
		expect(reply.error.kind).toBe("invalid-response");
	});

	test("a transport failure is a network error, not a rejection", async () => {
		const throwing = async (): Promise<Response> => {
			throw new Error("socket gone");
		};
		const reply = await memorySearch(CONFIG, "x", { fetchImpl: throwing });
		expect(reply.ok).toBe(false);
		if (reply.ok) return;
		expect(reply.error.kind).toBe("network");
	});
});
