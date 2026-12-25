/**
 * Guest tenants: a guest surface is default-deny at every door. The sweep takes its tool names from the server's real
 * registry, so a tool added later is refused to guests without a change here.
 */
import { afterAll, describe, expect, spyOn, test } from "bun:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { AddressInfo } from "node:net";
import { loadConfig } from "./config.ts";
import { fakeDelta } from "./delta-rooms.test-support.ts";
import type { GreptimeClient } from "./greptime.ts";
import { GUEST_TOOLS, guestMcpRefusal, parseGuestTenants } from "./guest-tenants.ts";
import { HindsightFake } from "./hindsight-fake.ts";
import type { IndexStore } from "./index-store.ts";
import { createMcpServer } from "./mcp.ts";
import { createObservability, type Observability } from "./observe.ts";
import { REST_ROUTE_POLICY } from "./route-policy.ts";
import { createHttpServer } from "./server.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";
import { GUEST_SURFACES, type Surface } from "./types.ts";

const SHARED = "ut-abc123-0123abcd";
const PRIVATE = "ut-abc123-ffffffff";
const TENANTS = {
	SUBSTRATE_GUEST_TENANTS: "friend:guest-01,guest-02;acme:guest-03",
	SUBSTRATE_GUEST_SHARED_GRAPHS: `friend:${SHARED}`,
};
const ROOMS = {
	SUBSTRATE_DELTA_ROOMS: "on",
	SUBSTRATE_DELTA_ORG: "org_1",
	SUBSTRATE_DELTA_SURFACES: "omp,muse,guest-01,guest-02,guest-03",
	SUBSTRATE_HUDDLE: "on",
};

function make(env: Record<string, string> = {}, index: IndexStore | null = null, hindsight = new HindsightFake()) {
	const delta = fakeDelta();
	const ledger = new FakeLedger();
	const config = loadConfig({ ...TENANTS, ...ROOMS, ...env });
	const substrate = new Substrate(config, {
		index,
		greptime: ledger as unknown as GreptimeClient,
		steering: { history: null, liveSessions: null },
		deltaRun: delta.run,
		hindsightFetch: hindsight.fetch,
	});
	return { substrate, config, delta, ledger };
}

/** Everything this file opens, closed once at the end. */
const closers: Array<() => Promise<unknown>> = [];
afterAll(async () => {
	for (const close of closers.splice(0)) await close();
});

async function mcpClient(substrate: Substrate, surface: Surface): Promise<Client> {
	const [near, far] = InMemoryTransport.createLinkedPair();
	const server = createMcpServer(substrate, surface);
	await server.connect(far);
	const client = new Client({ name: "guest-test", version: "1" });
	await client.connect(near);
	closers.push(async () => {
		await client.close();
		await server.close();
	});
	return client;
}

const toolNames = async (substrate: Substrate, surface: Surface) => (await (await mcpClient(substrate, surface)).listTools()).tools.map((tool) => tool.name).sort();

async function call(client: Client, name: string, args: Record<string, unknown>): Promise<{ isError: boolean; text: string }> {
	const result = await client.callTool({ name, arguments: args });
	const content = result.content as Array<{ text?: string }>;
	return { isError: result.isError === true, text: content[0]?.text ?? "" };
}

describe("guest tenant configuration", () => {
	test("a bad value refuses the boot and names the variable, not the value", () => {
		for (const env of [
			{ SUBSTRATE_GUEST_TENANTS: "friend:omp" },
			{ SUBSTRATE_GUEST_TENANTS: "friend:guest-99" },
			{ SUBSTRATE_GUEST_TENANTS: "friend:guest-01;acme:guest-01" },
			{ SUBSTRATE_GUEST_TENANTS: "friend:guest-01,guest-01" },
			{ ...TENANTS, SUBSTRATE_GUEST_SHARED_GRAPHS: `friend:${SHARED};friend:${PRIVATE}` },
			{ SUBSTRATE_GUEST_TENANTS: "fr-iend:guest-01" },
			{ SUBSTRATE_GUEST_TENANTS: "friend" },
			{ SUBSTRATE_GUEST_RETIRED_SEATS: "omp" },
			{ SUBSTRATE_GUEST_SHARED_GRAPHS: `nobody:${SHARED}` },
			{ ...TENANTS, SUBSTRATE_GUEST_SHARED_GRAPHS: "friend:graph-a" },
		]) {
			expect(() => loadConfig(env)).toThrow(/SUBSTRATE_GUEST_/);
			const parsed = parseGuestTenants(env);
			expect(parsed.ok ? "" : parsed.problem).not.toMatch(/omp|guest-99|nobody|graph-a|fr-iend/);
		}
	});
});

// Generated per run: a literal token value in a tracked file trips the secret lock (store-lock.test.ts).
const OMP_TOKEN = `tok-omp-${crypto.randomUUID()}`;
const FRIEND_TOKEN = `tok-friend-${crypto.randomUUID()}`;
const UNLISTED_TOKEN = `tok-unlisted-${crypto.randomUUID()}`;

describe("the HTTP door", () => {
	async function serve() {
		const { substrate, config } = make({ SUBSTRATE_TOKEN_OMP: OMP_TOKEN, SUBSTRATE_TOKEN_GUEST_01: FRIEND_TOKEN, SUBSTRATE_TOKEN_GUEST_05: UNLISTED_TOKEN });
		const observability: Observability = createObservability(config, {});
		await observability.start();
		const server = createHttpServer(substrate, config, observability);
		const listening = Promise.withResolvers<void>();
		server.listen(0, "127.0.0.1", listening.resolve);
		await listening.promise;
		closers.push(async () => {
			const closed = Promise.withResolvers<void>();
			server.close(() => closed.resolve());
			// `fetch` keeps its sockets alive, and `close` waits for them.
			server.closeAllConnections();
			await closed.promise;
			observability.stop();
		});
		const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		const request = (token: string, path: string, method: string, body?: unknown) =>
			fetch(`${base}${path}`, {
				method,
				headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
				// A request the server never answers fails the test instead of holding the run.
				signal: AbortSignal.timeout(4_000),
				...(body === undefined ? {} : { body: JSON.stringify(body) }),
			});
		return { substrate, request };
	}

	const routes = [...Object.keys(REST_ROUTE_POLICY), "/memory", "/events/stream", "/verify", "/evidence", "/skills", "/steering/queue", "/steering/sessions", "/steering/wait", "/worktrees/report", "/docs/ingest", "/not-a-route-yet"];
	const rpc = (method: string, params: unknown = {}) => ({ jsonrpc: "2.0", id: 1, method, params });

	test("a guest surface in no tenant is refused everything", async () => {
		const { request } = await serve();
		for (const path of [...routes, "/mcp", "/healthz", "/livez"]) {
			for (const method of ["GET", "POST"]) {
				const response = await request(UNLISTED_TOKEN, path, method, method === "POST" ? rpc("tools/list") : undefined);
				expect([path, method, response.status]).toEqual([path, method, 403]);
				expect(await response.json()).toMatchObject({ error: "guest-refused", reason: "guest-unassigned" });
			}
		}
	});

	test("a tenant guest reaches /mcp and /healthz only", async () => {
		const { request } = await serve();
		for (const path of routes.filter((path) => path !== "/mcp" && path !== "/healthz")) {
			for (const method of ["GET", "POST"]) {
				const response = await request(FRIEND_TOKEN, path, method, method === "POST" ? {} : undefined);
				expect([path, method, response.status]).toEqual([path, method, 403]);
				expect(await response.json()).toMatchObject({ reason: "guest-route" });
			}
		}
		expect((await request(FRIEND_TOKEN, "/healthz", "GET")).status).not.toBe(403);
	});

	test("every registered tool outside the allowlist is refused with a typed reason, and so is every other method", async () => {
		const { substrate, request } = await serve();
		const every = await toolNames(substrate, "omp");
		for (const tool of [...every.filter((name) => !GUEST_TOOLS.has(name)), "a_tool_added_next_year"]) {
			const response = await request(FRIEND_TOKEN, "/mcp", "POST", rpc("tools/call", { name: tool, arguments: {} }));
			const body = (await response.json()) as { result: { isError: boolean; content: Array<{ text: string }> } };
			expect([tool, body.result.isError, JSON.parse(body.result.content[0]?.text ?? "{}").reason]).toEqual([tool, true, "guest-tool"]);
		}
		for (const method of ["resources/list", "prompts/list", "logging/setLevel"]) {
			const response = await request(FRIEND_TOKEN, "/mcp", "POST", rpc(method));
			expect(await response.json()).toMatchObject({ error: { data: { code: "guest-method" } } });
		}
		const batch = await request(FRIEND_TOKEN, "/mcp", "POST", [rpc("tools/list"), { ...rpc("tools/call", { name: "events_query", arguments: {} }), id: 2 }]);
		expect(await batch.json()).toMatchObject([{ id: 1, error: { data: { code: "batch-not-dispatched" } } }, { id: 2, result: { isError: true } }]);
	});
});

describe("retired seats and notifications", () => {
	test("a retired seat is refused everything, whatever tenant lists it", async () => {
		const { substrate } = make({ SUBSTRATE_GUEST_RETIRED_SEATS: "guest-01" });
		expect(await toolNames(substrate, "guest-01")).toEqual([]);
		expect((await substrate.roomRead("guest-01", { graph_id: SHARED })).status).toBe(403);
		expect(await toolNames(substrate, "guest-02")).toEqual([...GUEST_TOOLS].sort());
	});

	test("only the named notifications pass", () => {
		const note = (method: string) => guestMcpRefusal({ jsonrpc: "2.0", method });
		expect(note("notifications/initialized")).toBeUndefined();
		expect(note("notifications/cancelled")).toBeUndefined();
		expect(note("notifications/roots/list_changed")).toEqual([]);
	});
});

describe("the tool registry", () => {
	test("a tenant guest lists the allowlist, an unlisted one nothing", async () => {
		const { substrate } = make();
		expect(await toolNames(substrate, "guest-01")).toEqual([...GUEST_TOOLS].sort());
		const unlisted = await mcpClient(substrate, "guest-05");
		expect((await unlisted.listTools()).tools).toEqual([]);
		// The removed tool cannot be called: the SDK answers an error result or throws, by version.
		expect(await call(unlisted, "memory_search", { query: "x" }).then((reply) => reply.isError, () => true)).toBe(true);
	});

	test("our surfaces list the same tools with the guest settings set or unset", async () => {
		const bare = new Substrate(loadConfig(ROOMS), { index: null, greptime: null, steering: { history: null, liveSessions: null } });
		expect(await toolNames(make().substrate, "omp")).toEqual(await toolNames(bare, "omp"));
	});

	test("an event is the guest's own, in its tenant's repository, and names no action", async () => {
		const { substrate, ledger } = make();
		const client = await mcpClient(substrate, "guest-01");
		for (const bad of [
			{ kind: "claim", summary: "x" },
			{ kind: "note", summary: "x", surface: "omp" },
			{ kind: "note", summary: "x", repo: "acme/app" },
			{ kind: "note", summary: "x", graph_id: SHARED },
			{ kind: "note", summary: "x", payload: { action: "huddle.closed" } },
			{ kind: "note", summary: "x", payload: { wrapper: [{ action: "huddle.closed" }] } },
		]) {
			expect((await call(client, "events_emit", bad)).text).toContain("guest-arguments");
		}
		expect(ledger.events).toEqual([]);
		expect((await call(client, "events_emit", { kind: "note", summary: "done", session_id: "s1" })).isError).toBe(false);
		expect(ledger.events[0]).toMatchObject({ surface: "guest-01", repo: "guest/friend", session_id: "guest-friend:s1" });
	});

	test("a guest's note naming a .planning/ path starts no planning ingest", async () => {
		const { substrate } = make();
		const ready = spyOn(substrate, "docsBackendReady").mockReturnValue(true);
		const stderr = spyOn(process.stderr, "write");
		const triggered = () => stderr.mock.calls.filter(([line]) => String(line).includes("planning update")).length;
		try {
			const note = { kind: "note", summary: "x", payload: { file: ".planning/STATE.md" } } as const;
			expect((await call(await mcpClient(substrate, "guest-01"), "events_emit", note)).isError).toBe(false);
			expect(triggered()).toBe(0);
			// The same note from our own surface does, so the silence above is the guest rule.
			await substrate.emit({ ...note, surface: "omp" });
			expect(triggered()).toBe(1);
			await substrate.planningRefreshIdle();
		} finally {
			stderr.mockRestore();
			ready.mockRestore();
		}
	});
});

describe("guest memory", () => {
	const row = (scope: string, text: string) => ({ id: text, scope, text, kind: "fact", writer: "x", repo: "guest/friend" });

	test("search and recall answer the guest's own scope and bank only", async () => {
		const reads: unknown[] = [];
		const index = {
			searchMemory: async (...args: unknown[]) => {
				reads.push(args);
				return [row("agent:guest-01", "mine"), row("agent:guest-02", "peer"), row("repo:acme/app", "ours"), row("global", "everyone")];
			},
		} as unknown as IndexStore;
		const hindsight = new HindsightFake();
		const hit = (id: string, scope: string) => ({ id, text: id, document_id: id, tags: [], metadata: { scope, repo: "guest/friend" }, score: 0.9 });
		hindsight.seed("sub-guest-01", [hit("mine-recalled", "agent:guest-01"), hit("leaked-global", "global")]);
		hindsight.seed("sub-omp", [hit("omp-recalled", "global")]);
		const saved = { HINDSIGHT_URL: process.env.HINDSIGHT_URL, HINDSIGHT_API_KEY: process.env.HINDSIGHT_API_KEY, HINDSIGHT_BANKS: process.env.HINDSIGHT_BANKS };
		process.env.HINDSIGHT_URL = "http://fake";
		process.env.HINDSIGHT_API_KEY = "test-bearer";
		process.env.HINDSIGHT_BANKS = "sub-omp";
		try {
			const client = await mcpClient(make({}, index, hindsight).substrate, "guest-01");
			const searched = JSON.parse((await call(client, "memory_search", { query: "lease" })).text) as { entries: Array<{ text: string }>; derived: unknown[] };
			expect(searched.entries.map((entry) => entry.text)).toEqual(["mine"]);
			expect(searched.derived).toEqual([]);
			expect(reads).toEqual([["lease", "agent:guest-01", 20, false, { surface: "guest-01", repo: "guest/friend" }]]);
			const recalled = JSON.parse((await call(client, "memory_recall", { query: "lease" })).text) as { results: Array<{ text: string }> };
			expect(recalled.results.map((result) => result.text)).toEqual(["mine-recalled"]);
			for (const args of [{ query: "x", scope: "global" }, { query: "x", scope: "agent:omp" }, { query: "x", repo: "acme/app" }, { query: "x", subject_prefix: "a" }]) {
				expect((await call(client, "memory_search", args)).text).toContain("guest-arguments");
			}
			expect(reads.length).toBe(1);
			hindsight.failRecallWith = 500;
			const failed = JSON.parse((await call(client, "memory_recall", { query: "lease" })).text) as Record<string, unknown>;
			expect(Object.keys(failed).sort()).toEqual(["degraded", "notice", "reason", "results"]);
			expect(failed.reason).toBe("recall is degraded");
		} finally {
			for (const [key, value] of Object.entries(saved)) {
				if (value === undefined) delete process.env[key];
				else process.env[key] = value;
			}
		}
	});

	test("a write outside the guest's own scope, or claiming more trust, is refused before the gate", async () => {
		const client = await mcpClient(make().substrate, "guest-01");
		for (const args of [
			{ scope: "global", kind: "fact", text: "x" },
			{ scope: `graph:${SHARED}`, kind: "fact", text: "x" },
			{ scope: "repo:acme/app", kind: "fact", text: "x" },
			{ scope: "agent:guest-02", kind: "fact", text: "x" },
			{ scope: "agent:guest-01", kind: "fact", text: "x", trust: "verified-by-test" },
			{ scope: "agent:guest-01", kind: "fact", text: "x", source_event: "evt_1" },
			{ scope: "agent:guest-01", kind: "fact", text: "x", subject: "teachable:x" },
		]) {
			expect((await call(client, "memory_write", args)).text).toContain("guest-arguments");
		}
	});
});

describe("guest rooms", () => {
	test("a tenant sits in its own and shared graphs only", async () => {
		const { substrate } = make();
		expect((await substrate.roomOpen("guest-01", { graph_id: SHARED })).status).toBe(200);
		expect((await substrate.roomOpen("guest-01", { graph_id: "guest-friend-plan" })).status).toBe(200);
		for (const [surface, graph] of [["guest-01", PRIVATE], ["guest-01", "guest-acme-plan"], ["guest-03", SHARED], ["guest-05", SHARED]] as const) {
			expect([surface, graph, (await substrate.roomRead(surface, { graph_id: graph })).status]).not.toEqual([surface, graph, 200]);
		}
		expect((await substrate.huddleStatus("guest-01", { graph_id: PRIVATE })).status).toBe(403);
	});

	test("nobody is sent into a room they may not use", async () => {
		const { substrate } = make();
		expect((await substrate.roomPost("omp", { graph_id: PRIVATE, to: "guest-01", text: "x" })).body).toMatchObject({ error: "delta-rooms-recipient" });
		expect((await substrate.roomPost("omp", { graph_id: SHARED, to: "guest-03", text: "x" })).body).toMatchObject({ error: "delta-rooms-recipient" });
		expect((await substrate.roomPost("guest-01", { graph_id: "guest-friend-plan", to: "omp", text: "x" })).body).toMatchObject({ error: "delta-rooms-recipient" });
		expect((await substrate.roomPost("omp", { graph_id: "guest-friend-plan", text: "x" })).status).toBe(400);
		expect((await substrate.roomPost("omp", { graph_id: SHARED, to: "guest-01", text: "x" })).status).toBe(200);
		expect((await substrate.roomRead("guest-01", { graph_id: SHARED })).body).toMatchObject({ messages: [{ from: "omp" }] });
	});

	test("naming a surface in huddle_open grants it no seat", async () => {
		const { substrate } = make();
		for (const [surface, graph, named] of [["guest-01", "guest-friend-plan", "omp"], ["guest-01", SHARED, "guest-03"], ["omp", PRIVATE, "guest-01"]] as const) {
			const refused = await substrate.huddleOpen(surface, { graph_id: graph, question: "x", surfaces: [named] });
			expect([named, graph, refused.status, refused.body.error]).toEqual([named, graph, 403, "huddle-recipient"]);
		}
	});

	test("a read holding a guest's words says they come from outside", async () => {
		const { substrate } = make();
		await substrate.roomPost("omp", { graph_id: SHARED, to: "muse", text: "ours" });
		expect((await substrate.roomRead("muse", { graph_id: SHARED })).body.notice).not.toContain("outside operator");
		await substrate.roomPost("guest-01", { graph_id: SHARED, to: "muse", text: "theirs" });
		expect((await substrate.roomRead("muse", { graph_id: SHARED })).body.notice).toContain("outside operator");
	});

	test("our huddle asks only the guests the graph is shared with, and a private room has no guest inbox", async () => {
		const { substrate, delta } = make();
		const open = await substrate.huddleOpen("omp", { graph_id: SHARED, question: "who takes the parser?" });
		expect(open.body.participants).toEqual(["omp", "muse", "guest-01", "guest-02"]);
		const closedOut = await substrate.huddleOpen("omp", { graph_id: PRIVATE, question: "ours only" });
		expect(closedOut.body.participants).toEqual(["omp", "muse"]);
		await substrate.roomRead("omp", { graph_id: PRIVATE });
		expect(delta.calls.some((made) => made.args.includes(`agent:${PRIVATE}:guest-01`))).toBe(false);
	});

	test("a huddle a guest closes is not kept as task memory, and a guest is told no wake count", async () => {
		const { substrate } = make({ SUBSTRATE_PLANNING_STEERING: "on", SUBSTRATE_STEERING_MESSAGING: "on" });
		const open = await substrate.huddleOpen("guest-01", { graph_id: SHARED, question: "may we help?" });
		expect(open.status).toBe(200);
		expect(open.body.woken).toBeUndefined();
		expect((await substrate.roomPost("guest-01", { graph_id: SHARED, text: "hello" })).body.woken).toBeUndefined();
		const closed = await substrate.huddleClose("guest-01", { graph_id: SHARED, huddle_id: open.body.huddle_id, summary: "agreed" });
		expect(closed.body).toMatchObject({ state: "landed", memory: "skipped-guest" });
	});

	test("a tenant works on its own graph through the MCP tools, and ours get no inbox there", async () => {
		const own = "guest-friend-plan";
		const { substrate, delta, ledger } = make();
		const first = await mcpClient(substrate, "guest-01");
		const second = await mcpClient(substrate, "guest-02");
		const ok = async (client: Client, name: string, args: Record<string, unknown>): Promise<Record<string, unknown>> => {
			const reply = await call(client, name, args);
			expect([name, reply.isError, reply.isError ? reply.text : ""]).toEqual([name, false, ""]);
			return JSON.parse(reply.text) as Record<string, unknown>;
		};
		await ok(first, "room_open", { graph_id: own });
		await ok(first, "room_post", { graph_id: own, to: "guest-02", text: "hello" });
		expect(await ok(second, "room_read", { graph_id: own })).toMatchObject({ messages: [{ from: "guest-01" }] });
		const open = await ok(first, "huddle_open", { graph_id: own, question: "who takes the parser?" });
		expect(open.participants).toEqual(["guest-01", "guest-02"]);
		await ok(second, "huddle_say", { graph_id: own, huddle_id: open.huddle_id, text: "I do" });
		await ok(first, "huddle_status", { graph_id: own });
		await ok(first, "huddle_close", { graph_id: own, huddle_id: open.huddle_id, summary: "guest-02 takes it" });
		await ok(first, "events_emit", { kind: "note", summary: "planned", graph_id: own });
		expect(ledger.events.at(-1)).toMatchObject({ surface: "guest-01", graph_id: own });
		expect(delta.calls.some((made) => made.args.includes(`agent:${own}:omp`) || made.args.includes(`agent:${own}:muse`))).toBe(false);
	});

	test("every guest surface has a token variable the config accepts", () => {
		const env = Object.fromEntries(GUEST_SURFACES.map((surface) => [`SUBSTRATE_TOKEN_${surface.toUpperCase().replace("-", "_")}`, `tok-${surface}-0123456789`]));
		expect([...loadConfig(env).tokens.values()]).toEqual([...GUEST_SURFACES]);
	});
});

describe("a guest on a shared graph's huddle and records", () => {
	test("one of ours closes a guest's huddle it was not asked to, or takes its slot", async () => {
		const { substrate } = make();
		const first = await substrate.huddleOpen("guest-01", { graph_id: SHARED, question: "q", surfaces: ["guest-02"] });
		const closed = await substrate.huddleClose("omp", { graph_id: SHARED, huddle_id: first.body.huddle_id, summary: "done" });
		expect(closed.body).toMatchObject({ state: "landed" });
		expect(closed.body.memory).not.toBe("skipped-guest");
		await Bun.sleep(2);
		expect((await substrate.huddleOpen("guest-01", { graph_id: SHARED, question: "again", surfaces: ["guest-02"] })).status).toBe(200);
		// A huddle is the task's newest by its opening time, to the millisecond.
		await Bun.sleep(2);
		const ours = await substrate.huddleOpen("omp", { graph_id: SHARED, question: "ours" });
		expect(ours.status).toBe(200);
		expect((await substrate.huddleStatus("omp", { graph_id: SHARED })).body).toMatchObject({ huddle: { huddle_id: ours.body.huddle_id, opened_by: "omp" } });
	});

	test("a guest holds the slot for 30 minutes at most", async () => {
		const { substrate } = make();
		const long = await substrate.huddleOpen("guest-01", { graph_id: SHARED, question: "q", minutes: 31 });
		expect(long).toMatchObject({ status: 400, body: { error: "huddle-invalid" } });
		expect((await substrate.huddleOpen("guest-01", { graph_id: SHARED, question: "q", minutes: 30 })).status).toBe(200);
		expect((await substrate.huddleOpen("omp", { graph_id: PRIVATE, question: "q", minutes: 240 })).status).toBe(200);
	});

	test("a guest neither closes nor replaces our huddle, running or held, before ours closed it", async () => {
		const { substrate } = make();
		const open = await substrate.huddleOpen("omp", { graph_id: SHARED, question: "q", turns: 1 });
		const id = open.body.huddle_id;
		const refused = async () => {
			expect(await substrate.huddleClose("guest-01", { graph_id: SHARED, huddle_id: id, summary: "mine" })).toMatchObject({ status: 403, body: { error: "huddle-not-opener" } });
			expect(await substrate.huddleOpen("guest-01", { graph_id: SHARED, question: "mine" })).toMatchObject({ status: 409, body: { error: "huddle-open" } });
		};
		await refused();
		expect((await substrate.huddleSay("guest-01", { graph_id: SHARED, huddle_id: id, text: "one" })).status).toBe(200);
		await refused();
		const closed = await substrate.huddleClose("omp", { graph_id: SHARED, huddle_id: id, summary: "ours" });
		expect(closed.body).toMatchObject({ state: "landed" });
		expect(closed.body.memory).not.toBe("skipped-guest");
		await Bun.sleep(2);
		expect((await substrate.huddleOpen("guest-01", { graph_id: SHARED, question: "now" })).status).toBe(200);
	});

	test("our invitees are asked into shared rooms and never into a guest's own", async () => {
		const { substrate, delta } = make({ SUBSTRATE_DELTA_INVITEES: "person@example.com" });
		const invites = () => delta.calls.filter((made) => made.args[1] === "invite").length;
		await substrate.roomPost("guest-01", { graph_id: "guest-friend-plan", to: "guest-02", text: "hello" });
		await substrate.roomRead("guest-02", { graph_id: "guest-friend-plan" });
		expect(invites()).toBe(0);
		await substrate.roomOpen("guest-01", { graph_id: SHARED });
		expect(invites()).toBeGreaterThan(0);
	});

	test("every record of a guest's message is in its tenant's repository", async () => {
		const { substrate, ledger } = make();
		await substrate.roomPost("guest-01", { graph_id: SHARED, to: "muse", text: "theirs" });
		await substrate.roomRead("muse", { graph_id: SHARED });
		await substrate.huddleOpen("guest-01", { graph_id: "guest-friend-plan", question: "q" });
		expect(ledger.events.length).toBeGreaterThanOrEqual(4);
		expect(ledger.events.filter((event) => event.repo !== "guest/friend")).toEqual([]);
	});
});
