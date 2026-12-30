import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type OmpPi, register } from "../omp/substrate-capture.ts";
import { installText, runHook } from "./tool-capture-hook.ts";
import type { FetchLike } from "./dataplane/client.ts";
import { repoSlug } from "./tool-capture.ts";
import { droppedBySurface, pendingBySurface } from "./tool-spool.ts";

const ENV: Record<string, string> = { SUBSTRATE_CAPTURE_TOOLS: "on", SUBSTRATE_TOKEN: "t0", SUBSTRATE_URL: "http://substrate.test/" };
const SECRET = "hunter2-do-not-send";

// Each test keeps its own spool and drop journal.
beforeEach(() => {
	ENV.XDG_STATE_HOME = mkdtempSync(join(tmpdir(), "tool-capture-"));
});
afterEach(() => {
	rmSync(ENV.XDG_STATE_HOME ?? "", { recursive: true, force: true });
});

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

describe("spool", () => {
	const finished = (callId: string) =>
		JSON.stringify({ hook_event_name: "PostToolUse", session_id: "s", tool_name: "Bash", tool_use_id: callId, tool_input: { command: `echo ${SECRET}` } });
	const down = async (): Promise<Response> => {
		throw new Error("connection refused");
	};

	test("a receipt the server cannot take is parked without values and sent after the next accepted one", async () => {
		const outage = recorder(down);
		expect(await runHook(finished("toolu_1"), "claude-code", { env: ENV, fetchImpl: outage.fetchImpl })).toBe(false);
		expect(pendingBySurface(ENV)).toEqual(new Map([["claude-code", 1]]));

		const up = recorder();
		expect(await runHook(finished("toolu_2"), "claude-code", { env: ENV, fetchImpl: up.fetchImpl })).toBe(true);
		expect(up.sent.map((request) => request.body.payload.call_id)).toEqual(["toolu_2", "toolu_1"]);
		expect(up.sent[1]?.body).toEqual(outage.sent[0]?.body as Sent["body"]);
		expect(JSON.stringify(up.sent)).not.toContain(SECRET);
		expect(pendingBySurface(ENV).size).toBe(0);
	});

	test("the end of the session sends what is parked", async () => {
		await runHook(finished("toolu_1"), "claude-code", { env: ENV, fetchImpl: recorder(down).fetchImpl });
		const up = recorder();
		await runHook(JSON.stringify({ hook_event_name: "SessionEnd", session_id: "s" }), "claude-code", { env: ENV, fetchImpl: up.fetchImpl });
		expect(up.sent.map((request) => request.body.payload.call_id)).toEqual(["toolu_1"]);
		expect(pendingBySurface(ENV).size).toBe(0);
	});

	test("omp sends at shutdown what it could not report", async () => {
		await ompHarness(ENV, recorder(down).fetchImpl).call();
		expect(pendingBySurface(ENV)).toEqual(new Map([["omp", 1]]));
		const up = recorder();
		await ompHarness(ENV, up.fetchImpl).call();
		expect(up.sent).toHaveLength(2);
		expect(pendingBySurface(ENV).size).toBe(0);
	});

	test("a permanent refusal is not parked and is counted as dropped", async () => {
		const { fetchImpl } = recorder(async () => new Response("no", { status: 400 }));
		await runHook(finished("toolu_1"), "codex", { env: ENV, fetchImpl });
		expect(pendingBySurface(ENV).size).toBe(0);
		expect(droppedBySurface(ENV, 0)).toEqual(new Map([["codex", 1]]));
	});

	test("the hook process exits 0 in silence and spools when the server is unreachable", async () => {
		const proc = Bun.spawn([process.execPath, join(import.meta.dir, "tool-capture-hook.ts"), "--surface", "claude-code"], {
			env: { PATH: process.env.PATH ?? "", HOME: ENV.XDG_STATE_HOME ?? "", ...ENV, SUBSTRATE_URL: "http://127.0.0.1:1" },
			stdin: new Blob([finished("toolu_1")]),
			stdout: "pipe",
			stderr: "pipe",
		});
		const [stdout, code] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
		expect(code).toBe(0);
		expect(stdout).toBe("");
		expect(pendingBySurface(ENV)).toEqual(new Map([["claude-code", 1]]));
	}, 30_000);
});

describe("Cursor and Grok Build envelopes", () => {
	test("a Cursor postToolUse names the tool, the conversation and its duration", async () => {
		const { sent, fetchImpl } = recorder();
		const raw = JSON.stringify({
			hook_event_name: "postToolUse",
			cursor_version: "2.0.0",
			conversation_id: "conv-1",
			generation_id: "gen-1",
			tool_name: "Shell",
			tool_use_id: "cur-1",
			tool_input: { command: `echo ${SECRET}` },
			tool_output: SECRET,
			duration: 30,
		});
		// Registered in Claude Code's settings, which Cursor also runs.
		expect(await runHook(raw, "claude-code", { env: ENV, fetchImpl })).toBe(true);
		expect(sent[0]?.body).toMatchObject({ surface: "cursor", session_id: "conv-1" });
		expect(sent[0]?.body.payload).toMatchObject({ tool: "Shell", call_id: "cur-1", outcome: "ok", duration_ms: 30, args_keys: ["command"] });
		expect(JSON.stringify(sent[0]?.body)).not.toContain(SECRET);
	});

	test("a failed or refused call keeps its outcome", async () => {
		const { sent, fetchImpl } = recorder();
		const failed = { session_id: "s", tool_name: "Shell", tool_input: {} };
		await runHook(JSON.stringify({ ...failed, hook_event_name: "postToolUseFailure", tool_use_id: "a", failure_type: "error" }), "cursor", { env: ENV, fetchImpl });
		await runHook(JSON.stringify({ ...failed, hook_event_name: "postToolUseFailure", tool_use_id: "b", failure_type: "permission_denied" }), "cursor", { env: ENV, fetchImpl });
		await runHook(JSON.stringify({ ...failed, hook_event_name: "PermissionDenied", tool_use_id: "c" }), "grok-build", { env: ENV, fetchImpl });
		expect(sent.map((request) => request.body.payload.outcome)).toEqual(["error", "denied", "denied"]);
	});

	test("a hook Grok Build runs from another harness's file reports surface grok-build", async () => {
		const { sent, fetchImpl } = recorder();
		const raw = JSON.stringify({ hook_event_name: "PostToolUse", session_id: "g-1", tool_name: "run_terminal_command", tool_use_id: "call-9", tool_input: { command: "ls" } });
		await runHook(raw, "claude-code", { env: { ...ENV, GROK_HOOK_EVENT: "post_tool_use" }, fetchImpl });
		expect(sent[0]?.body).toMatchObject({ surface: "grok-build", session_id: "g-1" });
		expect(sent[0]?.body.payload).toMatchObject({ tool: "run_terminal_command", call_id: "call-9" });
	});
});

describe("printed hook configuration", () => {
	test.each(["claude-code", "codex", "grok-build"])("%s registers this checkout's hook with capture on", (surface) => {
		const printed = installText(surface, "/opt/substrate/packages/projector/src") ?? "";
		const config = JSON.parse(printed.slice(printed.indexOf("\n"))) as { hooks: Record<string, Array<{ hooks: Array<{ command: string }> }>> };
		expect(config.hooks.PostToolUse?.[0]?.hooks[0]?.command).toBe(`SUBSTRATE_CAPTURE_TOOLS=on bun /opt/substrate/packages/projector/src/tool-capture-hook.ts --surface ${surface}`);
	});

	test.each(["omp", "cursor", "muse"])("%s has install text", (surface) => {
		expect(installText(surface)).toContain("SUBSTRATE_CAPTURE_TOOLS=on");
	});

	test("a surface without capture prints nothing", () => {
		expect(installText("hermes")).toBeNull();
	});
});
