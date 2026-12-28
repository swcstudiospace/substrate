import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spoolTip } from "../../mcp-server/src/dataplane/contracts.ts";
import { type OmpPi, register } from "../omp/substrate-capture.ts";
import { runDataplaneHook } from "./dataplane-hook.ts";
import { runHook } from "./tool-capture-hook.ts";

let home: string;
beforeEach(() => {
	home = mkdtempSync(join(tmpdir(), "dataplane-hooks-"));
});
afterEach(() => {
	rmSync(home, { recursive: true, force: true });
});

type Body = Record<string, unknown>;
interface Sent {
	kind: string;
	session_id: string;
	trace_id?: string;
	span_id?: string;
	payload: Record<string, unknown>;
}
interface ToolArgs {
	feature: string;
	action?: string;
	input?: Body;
}
type Handler = (event: Body, ctx: Body) => unknown;

/** A server that records events and tool calls and answers tool calls with `answer`. */
function server(answer: (name: string, args: ToolArgs) => Body = () => ({ ok: false })) {
	const events: Sent[] = [];
	const calls: { name: string; args: ToolArgs }[] = [];
	const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
		const body = JSON.parse(String(init.body)) as Sent & { params: { name: string; arguments: ToolArgs } };
		if (url.endsWith("/events")) {
			events.push(body);
			return Response.json({ id: `ev-${events.length}`, stored: true }, { status: 202 });
		}
		const { name, arguments: args } = body.params;
		calls.push({ name, args });
		const result = { content: [{ type: "text", text: JSON.stringify(answer(name, args)) }] };
		return new Response(`event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id: 1, result })}\n\n`);
	};
	return { events, calls, fetchImpl };
}

const env = () => ({ HOME: home, SUBSTRATE_CAPTURE_TOOLS: "on", SUBSTRATE_DATAPLANE: "on", SUBSTRATE_TOKEN: "test-token" });
const envelope = (fields: Body) => JSON.stringify({ session_id: "s-1", ...fields });
const finished = (id: string, tool = "Read") => envelope({ hook_event_name: "PostToolUse", tool_name: tool, tool_use_id: id, tool_input: { id } });

describe("data plane client hooks", () => {
	test("receipts are numbered across hook processes and the session end reports the manifest and call count", async () => {
		const { events, calls, fetchImpl } = server();
		const deps = { env: env(), fetchImpl };
		await runHook(finished("c-1"), "claude-code", deps);
		await runHook(finished("c-2"), "claude-code", deps);
		await runDataplaneHook(envelope({ hook_event_name: "SessionEnd", reason: "other" }), "claude-code", deps);

		expect(events.slice(0, 2).map((event) => event.payload.call_seq)).toEqual([1, 2]);
		const manifest = events.find((event) => event.payload.action === "ledger.spool.manifest");
		expect(manifest?.payload).toMatchObject({ issued: 2, acknowledged: 2, tip_hash: spoolTip("c-2", String(events[1]?.payload.args_digest)) });
		expect(events.at(-1)?.kind).toBe("session.end");
		expect(calls.find((call) => call.args.feature === "CF-OBSERVABILITY-05")?.args.input).toMatchObject({ sessionId: "s-1", harnessCalls: 2, lastSeq: 2 });
	});

	test("an inherited traceparent is reported back with the same trace id from a span of its own", async () => {
		const { events, fetchImpl } = server();
		const parent = `00-${"a".repeat(32)}-${"b".repeat(16)}-01`;
		await runHook(finished("c-1"), "claude-code", { env: { ...env(), TRACEPARENT: parent }, fetchImpl });

		expect(events[0]?.trace_id).toBe("a".repeat(32));
		expect(events[0]?.span_id).not.toBe("b".repeat(16));
		expect(events[0]?.payload.traceparent).toBe(`00-${events[0]?.trace_id}-${events[0]?.span_id}-01`);
	});

	test("a paused session's tool call is denied, and nothing is asked while the data plane is off", async () => {
		const { calls, fetchImpl } = server((name) =>
			name === "dataplane_query" ? { ok: true, result: { allowed: false, directive_id: "d-1", reason: "the session is paused; wait for resume" } } : { ok: false },
		);
		const call = envelope({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_use_id: "c-1", tool_input: { command: "rm x" } });

		expect(await runDataplaneHook(call, "claude-code", { env: { HOME: home }, fetchImpl })).toBe("");
		expect(calls).toEqual([]);
		const reply = JSON.parse(await runDataplaneHook(call, "claude-code", { env: env(), fetchImpl }));
		expect(reply.hookSpecificOutput).toMatchObject({ permissionDecision: "deny", permissionDecisionReason: "the session is paused; wait for resume (directive d-1)" });
	});

	test("omp: a /new session names the one it replaced and a recalled warning reaches the model", async () => {
		const { events, fetchImpl } = server((name, args) => {
			if (args.feature !== "CF-MEMORY-28") return { ok: false };
			const data = name === "dataplane_get" ? { warnings: [{ text: "last time this deleted the fixtures" }] } : {};
			return { ok: true, record: { key: "w-1", state: args.action === "create" ? "IDLE" : "WARNED", data } };
		});
		const handlers = new Map<string, Handler>();
		register({ on: (event: string, handler: Handler) => void handlers.set(event, handler) } as unknown as OmpPi, {
			env: env(),
			fetchImpl,
			repoFor: async () => undefined,
		});
		let session = "s-1";
		const ctx = { sessionManager: { getSessionId: () => session }, agent: { kind: "main" } };
		const verdict = await handlers.get("tool_call")?.({ toolName: "bash", toolCallId: "c-1", input: { command: "make clean" } }, ctx);
		expect(verdict).toEqual({ additionalContext: "Warning recalled for this call: last time this deleted the fixtures" });

		session = "s-2";
		handlers.get("session_switch")?.({ reason: "new" }, ctx);
		await handlers.get("session_shutdown")?.({}, ctx);
		expect(events.find((event) => event.session_id === "s-2" && event.payload.previous_session_id !== undefined)?.payload.previous_session_id).toBe("s-1");
		expect(events.filter((event) => event.kind === "session.end").map((event) => event.session_id).sort()).toEqual(["s-1", "s-2"]);
	});
});
