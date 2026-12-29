/**
 * The recording claude-mem fake for tests (cf. `hindsight-fake.ts`).
 *
 * Serves the saved contract fixtures under `planes/__fixtures__/` over an
 * injected `fetch` and records every request it receives. Tests prove the
 * client against it instead of the hosted deployment; the account behind
 * cmem.ai currently holds no synced memories, so behaviour-level proof
 * against the live provider is impossible until a first sync exists (W1
 * census) — contract fixtures are the proof available.
 *
 * The call log records bearer *presence*, never the value: a credential
 * must not land in a test log.
 */
import emptySearch from "./__fixtures__/claude-mem-memory-search-empty.json";
import searchResults from "./__fixtures__/claude-mem-memory-search.json";
import observations from "./__fixtures__/claude-mem-get-observations.json";
import summaries from "./__fixtures__/claude-mem-get-summaries.json";
import timelineFixture from "./__fixtures__/claude-mem-timeline.json";
import writeReceipt from "./__fixtures__/claude-mem-write-receipt.json";

export interface RecordedClaudeMemRequest {
	method: string;
	/** The JSON-RPC method (`initialize` or `tools/call`). */
	rpcMethod: string;
	/** The MCP tool name for a `tools/call`, else null. */
	tool: string | null;
	authed: boolean;
	args: unknown;
}

function json(body: unknown, status = 200): Response {
	return Response.json(body, { status });
}

/** A `tools/call` success reply wrapping a payload as one JSON text block, the shape the fixtures record. */
function toolReply(id: unknown, payload: unknown): Response {
	return json({ jsonrpc: "2.0", id, result: { content: [{ type: "text", text: JSON.stringify(payload) }] } });
}

const READ_TOOLS: Readonly<Record<string, unknown>> = {
	memory_search: searchResults,
	timeline: timelineFixture,
	get_observations: observations,
	get_summaries: summaries,
};

export class ClaudeMemFake {
	readonly requests: RecordedClaudeMemRequest[] = [];
	/** When true, `memory_search` answers the empty-account fixture (no synced memories). */
	emptyAccount = false;
	/** When set, every request answers with this HTTP status instead. */
	failWith: number | null = null;
	/** When set, `tools/call` answers a JSON-RPC error object instead of a result. */
	mcpError: { code: number; message: string } | null = null;
	/** When true, replies are not JSON at all. */
	malformed = false;

	/** A `fetch` over this fake, for injection into the plane client. */
	readonly fetch = async (_input: string | URL | Request, init?: RequestInit): Promise<Response> => {
		const method = (init?.method ?? "GET").toUpperCase();
		let rpcMethod = "";
		let tool: string | null = null;
		let args: unknown = null;
		let id: unknown = null;
		if (typeof init?.body === "string" && init.body.length > 0) {
			try {
				const parsed = JSON.parse(init.body) as Record<string, unknown>;
				rpcMethod = typeof parsed.method === "string" ? parsed.method : "";
				id = parsed.id ?? null;
				if (parsed.params !== null && typeof parsed.params === "object") {
					const params = parsed.params as Record<string, unknown>;
					tool = typeof params.name === "string" ? params.name : null;
					args = params.arguments ?? null;
				}
			} catch {
				rpcMethod = "";
			}
		}
		const headers = new Headers(init?.headers);
		this.requests.push({ method, rpcMethod, tool, authed: headers.has("authorization"), args });
		if (this.malformed) return new Response("<not json>", { status: 200, headers: { "content-type": "text/plain" } });
		if (this.failWith !== null) return json({ error: "injected failure" }, this.failWith);
		if (rpcMethod === "initialize") return json({ jsonrpc: "2.0", id, result: { protocolVersion: "2025-03-26", capabilities: {} } });
		if (rpcMethod === "tools/call" && tool) {
			if (this.mcpError) return json({ jsonrpc: "2.0", id, error: { code: this.mcpError.code, message: this.mcpError.message } });
			if (tool === "memory_search" && this.emptyAccount) return toolReply(id, emptySearch);
			const read = READ_TOOLS[tool];
			if (read !== undefined) return toolReply(id, read);
			if (tool === "save_observations" || tool === "save_session_summary" || tool === "save_memory" || tool === "session_start") return toolReply(id, writeReceipt);
			return json({ jsonrpc: "2.0", id, error: { code: -32602, message: `unknown tool ${tool}` } });
		}
		return json({ error: `fake has no route for ${method} ${rpcMethod}` }, 500);
	};

	/** Every `tools/call` tool name received, in order. */
	toolCalls(): string[] {
		return this.requests.filter((request) => request.rpcMethod === "tools/call").map((request) => request.tool ?? "");
	}
}
