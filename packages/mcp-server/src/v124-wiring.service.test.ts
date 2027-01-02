/** v1.24 behind the server's real doors: the work board and nudge routes, `context_peek`, `next_action` and the work-drift check. No network. */
import { afterEach, describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { mkdtemp, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig, type SubstrateConfig } from "./config.ts";
import { MemoryContextStore } from "./context-window/store.ts";
import { ContextWindow, useContextWindow } from "./context-window/tool.ts";
import { MemoryFeatureStore } from "./dataplane/engine/memory-store.ts";
import type { GreptimeClient } from "./greptime.ts";
import type { IndexStore } from "./index-store.ts";
import { createMcpServer } from "./mcp.ts";
import { createObservability, type Observability } from "./observe.ts";
import { createTestLiveSessionAuthority, issueLiveSession } from "./planning/live-session.test-support.ts";
import { STEERING_AGENT_PRINCIPALS_ENV, type SteeringHistorySink } from "./planning/steering.ts";
import { createHttpServer } from "./server.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";
import type { EventInput, Surface } from "./types.ts";

const REPO = "acme/app";
// Generated per run: a literal token value in a tracked file trips the secret lock.
const OMP_TOKEN = `tok-omp-${crypto.randomUUID()}`;

const closers: Array<() => unknown> = [];
afterEach(async () => {
	for (const close of closers.splice(0).reverse()) await close();
});

interface World {
	config: SubstrateConfig;
	substrate: Substrate;
	observability: Observability;
}

async function world(env: Record<string, string> = {}, stores: ConstructorParameters<typeof Substrate>[1] = {}): Promise<World> {
	const config = loadConfig({ SUBSTRATE_TOKEN_OMP: OMP_TOKEN, ...env });
	const observability = createObservability(config, {});
	await observability.start();
	closers.push(() => observability.stop());
	const substrate = new Substrate(config, { index: null, greptime: new FakeLedger() as unknown as GreptimeClient, ...stores }, observability.observer);
	return { config, substrate, observability };
}

async function mcp(substrate: Substrate, surface: Surface) {
	const [near, far] = InMemoryTransport.createLinkedPair();
	const server = createMcpServer(substrate, surface);
	await server.connect(far);
	const client = new Client({ name: "v124-wiring", version: "1" });
	await client.connect(near);
	closers.push(async () => {
		await client.close();
		await server.close();
	});
	return async (name: string, args: Record<string, unknown>) => {
		const reply = await client.callTool({ name, arguments: args });
		const [first] = reply.content as Array<{ text: string }>;
		return { isError: reply.isError === true, body: JSON.parse(first?.text ?? "null") as Record<string, unknown> };
	};
}

async function http(w: World) {
	const server = createHttpServer(w.substrate, w.config, w.observability);
	const listening = Promise.withResolvers<void>();
	server.listen(0, "127.0.0.1", listening.resolve);
	await listening.promise;
	closers.push(async () => {
		const closed = Promise.withResolvers<void>();
		server.close(() => closed.resolve());
		server.closeAllConnections();
		await closed.promise;
	});
	const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	return async (path: string, body: unknown, token: string | null = OMP_TOKEN, headers: Record<string, string> = {}) => {
		const reply = await fetch(`${base}${path}`, { method: "POST", headers: { "content-type": "application/json", ...(token === null ? {} : { authorization: `Bearer ${token}` }), ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(4_000) });
		const text = await reply.text();
		try {
			return { status: reply.status, body: JSON.parse(text) as Record<string, unknown> };
		} catch {
			return { status: reply.status, body: { text } };
		}
	};
}

/** An MCP client over the server's real `/mcp` door: every call runs through the production dispatch hook. */
async function mcpOverHttp(w: World) {
	const post = await http(w);
	return async (name: string, args: Record<string, unknown>) => {
		const reply = await post(
			"/mcp",
			{ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } },
			OMP_TOKEN,
			{ accept: "application/json, text/event-stream" },
		);
		const raw = typeof reply.body.text === "string" ? reply.body.text : JSON.stringify(reply.body);
		const data = raw.split("\n").find((line) => line.startsWith("data: "))?.slice(6) ?? raw;
		const envelope = JSON.parse(data) as { result?: { content?: Array<{ text?: string }>; isError?: boolean }; error?: unknown };
		if (envelope.error !== undefined) throw new Error(`MCP call ${name} failed: ${JSON.stringify(envelope.error)}`);
		const [first] = envelope.result?.content ?? [];
		const text = first?.text ?? "null";
		let body: Record<string, unknown>;
		try {
			body = JSON.parse(text) as Record<string, unknown>;
		} catch {
			body = { text };
		}
		return { isError: envelope.result?.isError === true, body };
	};
}

const board = { repo: REPO, session_id: "s1", items: [{ id: "a", text: "write the tests", status: "in_progress" }] };

describe("POST /presence/publish and /nudges", () => {
	test("without a surface both answer 401; switched off, publish refuses and nudges compute nothing", async () => {
		const post = await http(await world());
		expect((await post("/presence/publish", board, null)).status).toBe(401);
		expect((await post("/nudges", { session_id: "s1", repo: REPO }, null)).status).toBe(401);
		const publish = await post("/presence/publish", board);
		expect(publish.status).toBe(503);
		expect(publish.body).toMatchObject({ error: "presence.disabled" });
		expect(await post("/nudges", { session_id: "s1", repo: REPO })).toEqual({ status: 200, body: { ok: true, mode: "off", nudges: [] } });
	});

	test("a published board answers ok and presence_who returns its items and state", async () => {
		const w = await world({ SUBSTRATE_PRESENCE: "on" });
		const post = await http(w);
		expect(await post("/presence/publish", board)).toEqual({ status: 200, body: { ok: true } });
		const who = await w.substrate.presenceWho("muse", { repo: REPO });
		expect((who.body.holders as unknown[])[0]).toMatchObject({ session_id: "s1", state: "active", items: [{ id: "a", text: "write the tests", status: "in_progress" }] });
		expect((await post("/presence/publish", { ...board, items: [{ id: "a", text: "x", status: "later" }] })).status).toBe(400);
	});

	test("clear retracts the board, and a restarted server stays degraded past the base ttl", async () => {
		const w = await world({ SUBSTRATE_PRESENCE: "on" });
		const post = await http(w);
		await post("/presence/publish", board);
		expect(await post("/presence/publish", { session_id: "s1", repo: REPO, clear: true })).toEqual({ status: 200, body: { ok: true } });
		w.substrate.sessionRegistrySnapshot = (async () => ({ ok: true, snapshot: { degraded: false, conflicts: [], as_of: new Date().toISOString(), entries: [] } })) as unknown as Substrate["sessionRegistrySnapshot"];
		const after = Date.now() + (w.config.presence.ttlS + 60) * 1000;
		setSystemTime(new Date(after));
		closers.push(() => setSystemTime());
		expect((await w.substrate.presenceWho("muse", { repo: REPO })).body).toMatchObject({ holders: [], degraded: true });
	});
});

describe("member receipts", () => {
	test("only an authenticated writer's receipt is held", async () => {
		const { substrate } = await world({ SUBSTRATE_TOOL_RECEIPTS: "on" });
		const receipt = (callId: string): EventInput => ({
			surface: "omp",
			kind: "tool.call",
			session_id: "ultrathink:p-1",
			summary: "ultrathink_plan ok",
			payload: { action: "tool.receipt", call_id: callId, tool: "ultrathink_plan", outcome: "ok", started_at: new Date().toISOString(), duration_ms: 3, args_digest: "0".repeat(64), args_keys: [] },
		});
		expect((await substrate.emit(receipt("own-1"), { gate: true })).warning ?? "").not.toContain("held");
		expect((await substrate.emit(receipt("own-2"), { gate: true, writer: "omp" })).warning).toContain("held");
		await substrate.dataPlaneIdle();
	});
});

describe("next_action", () => {
	test("following a presence nudge keeps the published items and files", async () => {
		const w = await world({ SUBSTRATE_NUDGES: "on", SUBSTRATE_PRESENCE: "on" });
		const call = await mcp(w.substrate, "omp");
		closers.push(() => setSystemTime());
		const files = ["src/a.ts"];
		const entry = async () => ((await w.substrate.presenceWho("omp", { repo: REPO })).body.holders as Array<{ items: unknown; files: unknown }>)[0];
		// A bare focus (no work board), then a board whose item has stalled.
		for (const items of [[], board.items]) {
			setSystemTime();
			await w.substrate.presencePublish("omp", { ...board, files, items });
			const before = await entry();
			if (items.length > 0) setSystemTime(new Date(Date.now() + w.config.workDrift.stallMs));
			const nudges = (await call("next_action", { session_id: "s1", repo: REPO })).body.nudges as Array<{ tool: string; args: Record<string, unknown> }>;
			const presence = nudges.filter((nudge) => nudge.tool.startsWith("presence_"));
			expect(presence.map((nudge) => nudge.tool)).toEqual(["presence_who"]);
			for (const nudge of presence) await call(nudge.tool, nudge.args);
			expect(await entry()).toMatchObject({ files: before?.files, items: before?.items });
		}
	});
	test("off and shadow return no nudges; on returns them, and a recall call retires the recall nudge", async () => {
		for (const mode of ["off", "shadow"]) {
			const silent = await world({ SUBSTRATE_NUDGES: mode });
			const recorded = spyOn(silent.observability.observer as Required<Observability["observer"]>, "nudge");
			const call = await mcp(silent.substrate, "omp");
			expect((await call("next_action", { session_id: "s1", repo: REPO })).body).toEqual({ ok: true, mode, nudges: [] });
			expect(recorded.mock.calls).toEqual(mode === "off" ? [] : [[{ tool: "memory_brief", outcome: "delivered", mode: "shadow" }]]);
		}
		const w = await world({ SUBSTRATE_NUDGES: "on" });
		const call = await mcp(w.substrate, "omp");
		const tools = async () => ((await call("next_action", { session_id: "s1", repo: REPO })).body.nudges as Array<{ tool: string }>).map((nudge) => nudge.tool);
		expect(await tools()).toEqual(["memory_brief"]);
		w.substrate.observeToolCall("omp", "memory_brief");
		expect(await tools()).toEqual([]);
		expect((await call("next_action", { session_id: "s1", repo: REPO, steering_session_id: " " })).body).toMatchObject({ error: "nudges.invalid" });
	});

	test("a session-scoped recall retires memory_brief only for that session", async () => {
		const w = await world({ SUBSTRATE_NUDGES: "on" });
		const call = await mcp(w.substrate, "omp");
		const tools = async (session_id: string) =>
			((await call("next_action", { session_id, repo: REPO })).body.nudges as Array<{ tool: string }>).map((nudge) => nudge.tool);
		expect(await tools("s1")).toEqual(["memory_brief"]);
		expect(await tools("s2")).toEqual(["memory_brief"]);
		w.substrate.observeToolCall("omp", "memory_brief", Date.now(), "s1");
		expect(await tools("s1")).toEqual([]);
		expect(await tools("s2")).toEqual(["memory_brief"]);
	});

	test("a sessionless recall still retires memory_brief for every session of the surface", async () => {
		const w = await world({ SUBSTRATE_NUDGES: "on" });
		const call = await mcp(w.substrate, "omp");
		const tools = async (session_id: string) =>
			((await call("next_action", { session_id, repo: REPO })).body.nudges as Array<{ tool: string }>).map((nudge) => nudge.tool);
		expect(await tools("s1")).toEqual(["memory_brief"]);
		expect(await tools("s2")).toEqual(["memory_brief"]);
		w.substrate.observeToolCall("omp", "memory_brief");
		expect(await tools("s1")).toEqual([]);
		expect(await tools("s2")).toEqual([]);
	});

	test("a sessionless recall survives session eviction and a recalled session stays suppressed", async () => {
		const w = await world({ SUBSTRATE_NUDGES: "on" });
		const call = await mcp(w.substrate, "omp");
		const tools = async (session_id: string) =>
			((await call("next_action", { session_id, repo: REPO })).body.nudges as Array<{ tool: string }>).map((nudge) => nudge.tool);
		w.substrate.observeToolCall("omp", "memory_brief");
		for (let i = 0; i < 1100; i += 1) w.substrate.observeToolCall("omp", "memory_brief", Date.now(), `s${i}`);
		expect(await tools("s-other")).not.toContain("memory_brief");
		expect(await tools("s1099")).not.toContain("memory_brief");
	});

	test("a session-scoped recall suppression expires after 30 minutes", async () => {
		const w = await world({ SUBSTRATE_NUDGES: "on" });
		const call = await mcp(w.substrate, "omp");
		closers.push(() => setSystemTime());
		const tools = async () =>
			((await call("next_action", { session_id: "s1", repo: REPO })).body.nudges as Array<{ tool: string }>).map((nudge) => nudge.tool);
		setSystemTime(new Date());
		expect(await tools()).toEqual(["memory_brief"]);
		w.substrate.observeToolCall("omp", "memory_brief", Date.now(), "s1");
		expect(await tools()).toEqual([]);
		setSystemTime(new Date(Date.now() + 30 * 60_000 + 1));
		expect(await tools()).toEqual(["memory_brief"]);
	});

	test("an MCP recall call suppresses the recall nudge for that session only", async () => {
		const w = await world({ SUBSTRATE_NUDGES: "on" });
		const call = await mcpOverHttp(w);
		const tools = async (session_id: string) =>
			((await call("next_action", { session_id, repo: REPO })).body.nudges as Array<{ tool: string }>).map((nudge) => nudge.tool);
		expect(await tools("s1")).toEqual(["memory_brief"]);
		expect(await tools("s2")).toEqual(["memory_brief"]);
		const recall = await call("memory_brief", { repo: REPO, session_id: "s1" });
		expect(recall.isError).toBe(false);
		expect(await tools("s1")).toEqual([]);
		expect(await tools("s2")).toEqual(["memory_brief"]);
	});

	test("a peer is nudged toward context_peek only when the peek would answer", async () => {
		const env = {
			SUBSTRATE_NUDGES: "on",
			SUBSTRATE_PRESENCE: "on",
			SUBSTRATE_CONTEXT_WINDOW: "on",
			SUBSTRATE_SESSION_SHADOW: "on",
			SUBSTRATE_SHADOW_GRANTS: JSON.stringify([{ target_surface: "muse", grantee: "omp", repo: REPO, granted_by: "operator", granted_at: "2026-01-01T00:00:00.000Z" }]),
		};
		const peeks = async (dataplane: string, leased: string[]) => {
			const w = await world({ ...env, SUBSTRATE_DATAPLANE: dataplane });
			let reads = 0;
			w.substrate.sessionRegistrySnapshot = (async () => {
				reads++;
				return { ok: true, snapshot: { degraded: false, conflicts: [], as_of: new Date().toISOString(), entries: leased.map((session_id) => ({ session_id, surface: "muse", repo: REPO })) } };
			}) as unknown as Substrate["sessionRegistrySnapshot"];
			// The presence-only peers are preferred by the engine's order, but have no registry row.
			for (const session_id of ["a-presence-only", "b-presence-only", "s1"]) await w.substrate.presencePublish("muse", { ...board, session_id });
			reads = 0;
			const reply = await w.substrate.nextAction("omp", { session_id: "s2", repo: REPO });
			// One snapshot judges every candidate; without the data plane there is no gate to read for.
			expect(reads).toBe(dataplane === "on" ? 1 : 0);
			return (reply.body.nudges as Array<{ tool: string; args: unknown }>).filter((nudge) => nudge.tool === "context_peek").map((nudge) => nudge.args);
		};
		expect(await peeks("off", ["s1"])).toEqual([]);
		expect(await peeks("on", [])).toEqual([]);
		expect(await peeks("on", ["s1"])).toEqual([{ target_session_id: "s1" }]);
	});

	test("a stored focus answers next_action after a restart", async () => {
		closers.push(() => setSystemTime());
		const store = new MemoryFeatureStore();
		const fake = { featureStore: () => store, featureSql: () => null, close: async () => {} } as unknown as IndexStore;
		const env = { SUBSTRATE_NUDGES: "on", SUBSTRATE_PRESENCE: "on", SUBSTRATE_DATAPLANE: "on" };
		const first = await world(env, { index: fake, steering: { history: null, liveSessions: null } });
		await first.substrate.presencePublish("omp", { ...board, files: ["src/a.ts"], intent: "refactor the parser" });
		const second = await world(env, { index: fake, steering: { history: null, liveSessions: null } });
		setSystemTime(new Date(Date.now() + second.config.workDrift.stallMs + 1000));
		const nudges = (await second.substrate.nextAction("omp", { session_id: "s1", repo: REPO })).body.nudges as Array<{
			tool: string;
			args: Record<string, unknown>;
		}>;
		expect(nudges).toContainEqual(expect.objectContaining({ tool: "presence_who", args: expect.objectContaining({ repo: REPO }) }));
		expect(nudges).toContainEqual(
			expect.objectContaining({ tool: "memory_recall", args: expect.objectContaining({ query: "refactor the parser", repo: REPO }) }),
		);
	});

	test("a server receipt follows a delivered nudge; a caller-emitted receipt does not", async () => {
		const w = await world({ SUBSTRATE_NUDGES: "on", SUBSTRATE_TOOL_RECEIPTS: "on" });
		const call = await mcp(w.substrate, "omp");
		const nudges = async () => ((await call("next_action", { session_id: "s1", repo: REPO })).body.nudges as Array<{ tool: string }>).map((n) => n.tool);
		expect(await nudges()).toEqual(["memory_brief"]);
		const observed = spyOn(w.observability.observer as Required<Observability["observer"]>, "nudge");
		const receipt: EventInput = {
			surface: "omp",
			kind: "tool.call",
			session_id: "s1",
			summary: "memory_brief ok",
			payload: {
				action: "tool.receipt",
				call_id: "call-follow-1",
				tool: "mcp__substrate__memory_brief",
				outcome: "ok",
				started_at: new Date().toISOString(),
				duration_ms: 2,
				args_digest: "0".repeat(64),
				args_keys: [],
			},
		};
		expect((await w.substrate.emit(receipt)).stored).toBe(true);
		expect(observed).not.toHaveBeenCalled();
		expect(await nudges()).toEqual(["memory_brief"]);
		w.substrate.serverReceipts?.offer({ surface: "omp", call: { id: null, tool: "memory_brief", args: {} }, outcome: "ok", startedAt: Date.now(), durationMs: 1 });
		await w.substrate.serverReceipts?.flush();
		expect(observed).toHaveBeenCalledWith({ tool: "memory_brief", outcome: "followed", mode: "on" });
		expect(await nudges()).toEqual([]);
	});

	test("a server receipt carrying a session suppresses the recall nudge for that session only", async () => {
		const w = await world({ SUBSTRATE_NUDGES: "on", SUBSTRATE_TOOL_RECEIPTS: "on" });
		const call = await mcp(w.substrate, "omp");
		const callerSession = "mcp-receipts:omp:1999-01-01T00";
		const tools = async (session_id: string) =>
			((await call("next_action", { session_id, repo: REPO })).body.nudges as Array<{ tool: string }>).map((nudge) => nudge.tool);
		expect(await tools(callerSession)).toEqual(["memory_brief"]);
		expect(await tools("s2")).toEqual(["memory_brief"]);
		// A caller session sharing only the synthetic prefix is a real session; only the receipt's exact synthetic id falls back to the surface.
		w.substrate.serverReceipts?.offer({ surface: "omp", call: { id: null, tool: "memory_brief", args: { session_id: callerSession } }, outcome: "ok", startedAt: Date.now(), durationMs: 1 });
		await w.substrate.serverReceipts?.flush();
		expect(await tools(callerSession)).toEqual([]);
		expect(await tools("s2")).toEqual(["memory_brief"]);
	});

	test("a served REST route for a nudged tool follows the nudge", async () => {
		const w = await world({ SUBSTRATE_NUDGES: "on" });
		const call = await mcp(w.substrate, "omp");
		const post = await http(w);
		const nudges = async () => ((await call("next_action", { session_id: "s1", repo: REPO })).body.nudges as Array<{ tool: string }>).map((n) => n.tool);
		expect(await nudges()).toEqual(["memory_brief"]);
		expect((await post("/brief", { repo: REPO, session_id: "s1", profile: "not-a-profile" })).status).toBe(400);
		expect(await nudges()).toEqual(["memory_brief"]);
		expect((await post("/brief", { repo: REPO, session_id: "s1" })).status).toBe(200);
		expect(await nudges()).toEqual([]);
	});
});

describe("context_peek", () => {
	test("a granted surface reads the live session's output; an unknown session is not-found", async () => {
		const w = await world({
			SUBSTRATE_CONTEXT_WINDOW: "on",
			SUBSTRATE_SESSION_SHADOW: "on",
			SUBSTRATE_DATAPLANE: "on",
			SUBSTRATE_SHADOW_GRANTS: JSON.stringify([{ target_surface: "omp", grantee: "muse", repo: REPO, granted_by: "operator", granted_at: "2026-01-01T00:00:00.000Z" }]),
		});
		const window = new ContextWindow(true, new MemoryContextStore());
		useContextWindow(w.config, window);
		await window.append("omp", { session_id: "s1", text: "compiling the parser" });
		w.substrate.sessionRegistrySnapshot = (async () => ({ ok: true, snapshot: { degraded: false, conflicts: [], as_of: new Date().toISOString(), entries: [{ session_id: "s1", surface: "omp", repo: REPO }] } })) as unknown as Substrate["sessionRegistrySnapshot"];
		const call = await mcp(w.substrate, "muse");
		const peek = await call("context_peek", { target_session_id: "s1" });
		expect(peek.isError).toBe(false);
		expect(peek.body).toMatchObject({ ok: true, surface: "omp", untrusted: true, items: [{ text: "compiling the parser" }] });
		const missing = await call("context_peek", { target_session_id: "s2" });
		expect(missing.isError).toBe(true);
		expect(missing.body).toMatchObject({ reason: "context-peek.not-found" });
	});
});

describe("work drift", () => {
	afterEach(() => {
		setSystemTime();
	});

	const MINUTE = 60_000;
	const steeringEnv = { SUBSTRATE_PRESENCE: "on", SUBSTRATE_PLANNING_STEERING: "on", SUBSTRATE_PLANNING_STEERING_PRINCIPALS: "claude-code", [STEERING_AGENT_PRINCIPALS_ENV]: "substrate" };
	/** One served tool call, through the hook the server registers. */
	const toolCall = async (w: World, surface: Surface) => {
		w.observability.onToolCall?.({ surface, tool: "memory_brief", outcome: "ok", latencyMs: 1 } as Parameters<NonNullable<Observability["onToolCall"]>>[0]);
		await w.substrate.workDriftSettled();
	};

	test("a tool call annotates a stalled item once per window, and only in a session its publisher holds", async () => {
		const start = Date.now();
		setSystemTime(start);
		const authority = createTestLiveSessionAuthority({ nowMs: start });
		const target = await issueLiveSession(authority, { caller: { surface: "muse", isOperator: false }, repoId: REPO });
		const history: SteeringHistorySink = { append: async () => undefined };
		const w = await world(steeringEnv, { steering: { history, liveSessions: authority } });
		const publish = (surface: Surface) => w.substrate.presencePublish(surface, { ...board, session_id: target.sessionId });
		await publish("muse");
		// Another surface naming the same session id must not get its text into that session.
		await publish("omp");
		const queuedAt = async (minutes: number) => {
			setSystemTime(start + minutes * MINUTE);
			await toolCall(w, "muse");
			await toolCall(w, "omp");
			return w.substrate.steering.inbox?.queuedFor(target.sessionId).map(({ record }) => [record.directive.action, record.directive.author.principalId]);
		};
		expect(await queuedAt(1)).toEqual([]);
		expect(await queuedAt(46)).toEqual([["annotate", "substrate"]]);
		expect(await queuedAt(48)).toHaveLength(1);
		expect(await queuedAt(165)).toHaveLength(1);
	});

	test("a nudge request steers a board under a host session id through its handle, and sees the unread directive", async () => {
		const start = Date.now();
		setSystemTime(start);
		const authority = createTestLiveSessionAuthority({ nowMs: start });
		const target = await issueLiveSession(authority, { caller: { surface: "omp", isOperator: false }, repoId: REPO });
		const history: SteeringHistorySink = { append: async () => undefined };
		const w = await world({ ...steeringEnv, SUBSTRATE_NUDGES: "on" }, { steering: { history, liveSessions: authority } });
		const post = await http(w);
		const tools = async (body: Record<string, unknown>) => {
			const reply = await post("/nudges", { repo: REPO, ...body });
			await w.substrate.workDriftSettled();
			return (reply.body.nudges as Array<{ tool: string }>).map((nudge) => nudge.tool);
		};
		const queued = () => w.substrate.steering.inbox?.queuedFor(target.sessionId);
		// Without a handle nothing is queued, and the item stays due for the check after the handle arrives.
		await post("/presence/publish", board);
		setSystemTime(start + 46 * MINUTE);
		await tools({ session_id: "s1" });
		expect(queued()).toEqual([]);
		await post("/presence/publish", { ...board, steering_session_id: target.sessionId });
		setSystemTime(start + 48 * MINUTE);
		await tools({ session_id: "s1" });
		expect(queued()).toHaveLength(1);
		setSystemTime(start + 50 * MINUTE);
		expect(await tools({ session_id: "s1" })).toContain("steering_list");
		expect(await tools({ session_id: "s9", steering_session_id: target.sessionId })).toContain("steering_list");
		expect(queued()).toHaveLength(1);
	});

	test("a stored focus still annotates its live session after a restart", async () => {
		const start = Date.now();
		setSystemTime(start);
		const authority = createTestLiveSessionAuthority({ nowMs: start });
		const target = await issueLiveSession(authority, { caller: { surface: "muse", isOperator: false }, repoId: REPO });
		const history: SteeringHistorySink = { append: async () => undefined };
		const store = new MemoryFeatureStore();
		const fake = { featureStore: () => store, featureSql: () => null, close: async () => {} } as unknown as IndexStore;
		const env = { ...steeringEnv, SUBSTRATE_DATAPLANE: "on" };
		const first = await world(env, { index: fake, steering: { history, liveSessions: authority } });
		await first.substrate.presencePublish("muse", { ...board, session_id: target.sessionId });
		// The restarted process has an empty in-process board and only the stored focus, whose session id addresses the live session.
		const second = await world(env, { index: fake, steering: { history, liveSessions: authority } });
		setSystemTime(start + 46 * MINUTE);
		await toolCall(second, "muse");
		expect(second.substrate.steering.inbox?.queuedFor(target.sessionId).map(({ record }) => record.directive.action)).toEqual(["annotate"]);
	});

	test("the redirect limit of a stalled item holds across a restart", async () => {
		const start = Date.now();
		setSystemTime(start);
		const authority = createTestLiveSessionAuthority({ nowMs: start });
		const target = await issueLiveSession(authority, { caller: { surface: "muse", isOperator: false }, repoId: REPO });
		const history: SteeringHistorySink = { append: async () => undefined };
		const store = new MemoryFeatureStore();
		const fake = { featureStore: () => store, featureSql: () => null, close: async () => {} } as unknown as IndexStore;
		const dir = await mkdtemp(join(tmpdir(), "v124-drift-"));
		// Closers run in reverse, so the directory goes after both worlds have stopped.
		closers.push(() => rm(dir, { recursive: true, force: true }));
		const env = { ...steeringEnv, SUBSTRATE_DATAPLANE: "on", SUBSTRATE_SLO_CHECKPOINT: join(dir, "slo-checkpoint.json") };
		const first = await world(env, { index: fake, steering: { history, liveSessions: authority } });
		const queuedAt = async (w: World, minutes: number) => {
			setSystemTime(start + minutes * MINUTE);
			await toolCall(w, "muse");
			return w.substrate.steering.inbox?.queuedFor(target.sessionId).map(({ record }) => record.directive.action);
		};
		await first.substrate.presencePublish("muse", { ...board, session_id: target.sessionId });
		expect(await queuedAt(first, 46)).toEqual(["annotate"]);
		// The restarted process has a fresh inbox: only the persisted limit keeps it quiet inside the window.
		const second = await world(env, { index: fake, steering: { history, liveSessions: authority } });
		expect(await queuedAt(second, 48)).toEqual([]);
		expect(await queuedAt(second, 167)).toEqual(["annotate"]);
	});

	test("republishing an unchanged board after a restart keeps its stall clock", async () => {
		const start = Date.now();
		setSystemTime(start);
		const authority = createTestLiveSessionAuthority({ nowMs: start });
		const target = await issueLiveSession(authority, { caller: { surface: "muse", isOperator: false }, repoId: REPO });
		const history: SteeringHistorySink = { append: async () => undefined };
		const store = new MemoryFeatureStore();
		const fake = { featureStore: () => store, featureSql: () => null, close: async () => {} } as unknown as IndexStore;
		const env = { ...steeringEnv, SUBSTRATE_DATAPLANE: "on" };
		const first = await world(env, { index: fake, steering: { history, liveSessions: authority } });
		await first.substrate.presencePublish("muse", { ...board, session_id: target.sessionId });
		const second = await world(env, { index: fake, steering: { history, liveSessions: authority } });
		setSystemTime(start + 40 * MINUTE);
		await second.substrate.presencePublish("muse", { ...board, session_id: target.sessionId });
		// Stalled since the first publish, not since the one six minutes ago.
		setSystemTime(start + 46 * MINUTE);
		await toolCall(second, "muse");
		expect(second.substrate.steering.inbox?.queuedFor(target.sessionId).map(({ record }) => record.directive.action)).toEqual(["annotate"]);
	});

	test("no drift work is done while steering is off", async () => {
		const start = Date.now();
		setSystemTime(start);
		const w = await world({ SUBSTRATE_PRESENCE: "on" });
		const pass = spyOn(w.substrate as unknown as { queueWorkDrift: () => Promise<void> }, "queueWorkDrift");
		await w.substrate.presencePublish("omp", board);
		setSystemTime(start + 46 * MINUTE);
		await toolCall(w, "omp");
		await w.substrate.nextAction("omp", { session_id: "s1", repo: REPO });
		await w.substrate.workDriftSettled();
		expect(pass).not.toHaveBeenCalled();
	});
});
