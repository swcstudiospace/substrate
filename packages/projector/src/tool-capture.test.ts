import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { type OmpPi, register } from "../omp/substrate-capture.ts";
import { runHook } from "./tool-capture-hook.ts";
import type { FetchLike } from "./dataplane/client.ts";
import { repoSlug } from "./tool-capture.ts";

const ENV = { SUBSTRATE_CAPTURE_TOOLS: "on", SUBSTRATE_TOKEN: "t0", SUBSTRATE_URL: "http://substrate.test/" };
const SECRET = "hunter2-do-not-send";

interface Sent {
	url: string;
	body: Record<string, unknown> & { payload: Record<string, unknown> };
}

function recorder(respond: () => Promise<Response> = async () => new Response("{}")) {
	const sent: Sent[] = [];
	const fetchImpl: FetchLike = async (url, init) => {
		sent.push({ url, body: JSON.parse(String(init.body)) });
		return respond();
	};
	return { sent, fetchImpl };
}

function ompHarness(env: Record<string, string>, fetchImpl: FetchLike, repoFor: (cwd: string) => Promise<string | undefined> = async () => "acme/widgets") {
	const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
	let clock = Date.parse("2026-01-02T03:04:05.000Z");
	const pi = { on: (name: string, handler: (event: unknown, ctx: unknown) => unknown) => void handlers.set(name, handler) };
	register(pi as unknown as OmpPi, { env, fetchImpl, now: () => clock, repoFor });
	const ctx = { cwd: "/work", sessionManager: { getSessionId: () => "session-1" } };
	return {
		async call(isError = false): Promise<unknown> {
			handlers.get("tool_execution_start")?.({ toolCallId: "call-1" }, ctx);
			clock += 250;
			const event = { toolName: "bash", toolCallId: "call-1", input: { command: `echo ${SECRET}`, i: "x" }, content: [{ type: "text", text: SECRET }], isError };
			const returned = handlers.get("tool_result")?.(event, ctx);
			await handlers.get("session_shutdown")?.({}, ctx);
			return returned;
		},
	};
}

describe("omp tool capture", () => {
	test("reports a receipt without the arguments or result", async () => {
		const { sent, fetchImpl } = recorder();
		await ompHarness(ENV, fetchImpl).call();

		expect(sent).toHaveLength(1);
		expect(sent[0]?.url).toBe("http://substrate.test/events");
		expect(sent[0]?.body).toMatchObject({ surface: "omp", kind: "tool.call", session_id: "session-1", repo: "acme/widgets" });
		expect(sent[0]?.body.payload).toMatchObject({
			action: "tool.receipt",
			call_id: "call-1",
			tool: "bash",
			outcome: "ok",
			started_at: "2026-01-02T03:04:05.000Z",
			duration_ms: 250,
			args_keys: ["command", "i"],
			args_digest: createHash("sha256").update(`{"command":"echo ${SECRET}","i":"x"}`).digest("hex"),
		});
		expect(JSON.stringify(sent[0]?.body)).not.toContain(SECRET);
	});

	test("sends nothing while the switch is off", async () => {
		const { sent, fetchImpl } = recorder();
		await ompHarness({ ...ENV, SUBSTRATE_CAPTURE_TOOLS: "" }, fetchImpl).call();
		expect(sent).toHaveLength(0);
	});

	test("a failing server does not surface into the tool call", async () => {
		const { sent, fetchImpl } = recorder(async () => {
			throw new Error("connection refused");
		});
		expect(await ompHarness(ENV, fetchImpl).call(true)).toBeUndefined();
		expect(sent[0]?.body.payload.outcome).toBe("error");
	});
});

describe("repository of a remote", () => {
	test.each([
		["git@github.com:acme/widgets.git", "acme/widgets"],
		["https://x-access-token:t0@github.com/acme/widgets", "acme/widgets"],
		["ssh://git@host.test:22/group/acme/widgets.git/", "acme/widgets"],
		["file:///home/user/secret-repo", undefined],
		["/home/user/secret-repo", undefined],
		["../secret-repo", undefined],
	])("%s", (remote, slug) => {
		expect(repoSlug(remote)).toBe(slug);
	});

	test("a failed lookup is retried on the next call", async () => {
		const { sent, fetchImpl } = recorder();
		const slugs = [undefined, "acme/widgets"];
		const harness = ompHarness(ENV, fetchImpl, async () => slugs.shift());
		await harness.call();
		await harness.call();
		expect(sent.map((request) => request.body.repo)).toEqual([undefined, "acme/widgets"]);
	});
});

describe("Claude Code / Codex hook", () => {
	const envelope = (extra: Record<string, unknown>) =>
		JSON.stringify({ session_id: "s", tool_name: "Bash", tool_use_id: "toolu_1", tool_input: { command: `mcp-linear list-issues --token ${SECRET}` }, ...extra });

	test("names the mounted server tool and reports an interrupted failure as cancelled", async () => {
		const { sent, fetchImpl } = recorder();
		const raw = envelope({ hook_event_name: "PostToolUseFailure", is_interrupt: true, duration_ms: 40 });

		expect(await runHook(raw, "codex", { env: ENV, fetchImpl })).toBe(true);
		expect(sent[0]?.body).toMatchObject({ surface: "codex", session_id: "s" });
		expect(sent[0]?.body.payload).toMatchObject({ tool: "mcp__linear__list_issues", outcome: "cancelled", duration_ms: 40, call_id: "toolu_1" });
		expect(JSON.stringify(sent[0]?.body)).not.toContain(SECRET);
	});

	test("sends nothing while the switch is off", async () => {
		const { sent, fetchImpl } = recorder();
		await runHook(envelope({ hook_event_name: "PostToolUse" }), "claude-code", { env: {}, fetchImpl });
		expect(sent).toHaveLength(0);
	});

	test("a refused report and a malformed envelope resolve to false", async () => {
		const { fetchImpl } = recorder(async () => new Response("no", { status: 500 }));
		expect(await runHook(envelope({ hook_event_name: "PostToolUse" }), "claude-code", { env: ENV, fetchImpl })).toBe(false);
		expect(await runHook("not json", "claude-code", { env: ENV, fetchImpl })).toBe(false);
	});
});
