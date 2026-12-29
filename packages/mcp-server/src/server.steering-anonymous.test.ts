import { afterEach, describe, expect, test } from "bun:test";
import { z } from "zod";
import { loadConfig } from "./config.ts";
import { loadSteeringSettings, STEERING_ANONYMOUS_ENV } from "./planning/steering.ts";
import { issueLiveSession } from "./planning/live-session.test-support.ts";
import { AUTH_OWNER, call, cleanupLiveHarness, serveLive, toolValue } from "./live-session-consumer.test-support.ts";

// Emergency Fix 1 (2026-12-29 owner directive): with SUBSTRATE_STEERING_ANONYMOUS on, an
// untokened POST /mcp caller reaches exactly the six live-session steering tools, attributed
// as the `anonymous-steering` principal; everything else keeps the authenticated posture.
const NO_AUTH: Record<string, string> = {};
const replySchema = z.object({ jsonrpc: z.literal("2.0"), id: z.number(), result: z.unknown().optional(), error: z.object({ code: z.number(), message: z.string() }).optional() });
afterEach(cleanupLiveHarness);

describe("anonymous steering settings", () => {
	test("the principal joins the human allowlist only while the switch is on", () => {
		const off = loadSteeringSettings({});
		if (!off.ok) throw new Error("settings refused");
		expect(off.settings.allowlist).not.toContain("anonymous-steering");
		const on = loadSteeringSettings({ SUBSTRATE_STEERING_ANONYMOUS: "on" });
		if (!on.ok) throw new Error("settings refused");
		expect(on.settings.allowlist).toContain("anonymous-steering");
		expect(loadConfig({}).steeringAnonymous).toBe(false);
		expect(loadConfig({ SUBSTRATE_STEERING_ANONYMOUS: "on" }).steeringAnonymous).toBe(true);
	});
	test("a malformed value is a typed error naming the variable", () => {
		const bad = loadSteeringSettings({ SUBSTRATE_STEERING_ANONYMOUS: "maybe" });
		expect(bad).toEqual({ ok: false, errors: [{ key: STEERING_ANONYMOUS_ENV, reason: "not-boolean" }] });
	});
});

describe("anonymous steering over HTTP MCP", () => {
	test("an untokened caller steers end to end, attributed as anonymous-steering", async () => {
		const h = await serveLive({ SUBSTRATE_STEERING_ANONYMOUS: "on" });
		const session = await issueLiveSession(h.authority, { caller: { surface: "anonymous-steering", isOperator: false } });

		const queuedReply = replySchema.parse(await h.rpc(call(1, "steering_queue", { target_session_id: session.sessionId, action: "annotate", priority: "normal", body: "steer without a token", conflicts_with_active_plan: false }), NO_AUTH));
		expect(queuedReply.error).toBeUndefined();
		const queued = z.object({ status: z.literal("queued"), directive_id: z.string() }).parse(toolValue(queuedReply));

		const inbox = h.substrate.steering.inbox;
		if (inbox === null) throw new Error("missing inbox");
		const records = inbox.recordsFor(session.sessionId);
		expect(records).toHaveLength(1);
		expect(records[0]?.directive.author).toEqual({ principalId: "anonymous-steering", kind: "human" });
		expect(h.history.entries.some((entry) => JSON.stringify(entry).includes("anonymous-steering"))).toBe(true);

		const listedReply = replySchema.parse(await h.rpc(call(2, "steering_list", { session_id: session.sessionId, session_binding: session.sessionBinding }), NO_AUTH));
		const listed = z.object({ status: z.literal("listed"), directives: z.array(z.object({ id: z.string(), author_principal_id: z.string() })) }).parse(toolValue(listedReply));
		expect(listed.directives).toEqual([{ id: queued.directive_id, author_principal_id: "anonymous-steering" }]);

		const ackReply = replySchema.parse(await h.rpc(call(3, "steering_acknowledge", { session_id: session.sessionId, session_binding: session.sessionBinding, directive_id: queued.directive_id, outcome: "applied" }), NO_AUTH));
		expect(toolValue(ackReply)).toMatchObject({ status: "acknowledged", directive_id: queued.directive_id });

		const holdReply = replySchema.parse(await h.rpc(call(4, "docs_steering_session", { session_id: session.sessionId, session_binding: session.sessionBinding, repo_id: "owner/name", state: "PAUSED" }), NO_AUTH));
		expect(toolValue(holdReply)).toMatchObject({ status: "updated", state: "PAUSED" });

		const heartbeatReply = replySchema.parse(await h.rpc(call(5, "steering_session_heartbeat", { session_id: session.sessionId, session_binding: session.sessionBinding }), NO_AUTH));
		expect(toolValue(heartbeatReply)).toMatchObject({ status: "renewed" });

		const closeReply = replySchema.parse(await h.rpc(call(6, "steering_session_close", { session_id: session.sessionId, session_binding: session.sessionBinding }), NO_AUTH));
		expect(toolValue(closeReply)).toMatchObject({ status: "closed" });
	});

	test("an untokened caller is refused every non-steering tool with the typed error", async () => {
		const h = await serveLive({ SUBSTRATE_STEERING_ANONYMOUS: "on", SUBSTRATE_STEERING_MESSAGING: "on", SUBSTRATE_STEERING_PHASES: "on" });
		for (const [id, tool, args] of [
			[11, "memory_brief", { repo: "owner/name" }],
			[12, "docs_search", { question: "anything" }],
			[13, "steering_phase_list", { session_id: `ls_${"f".repeat(64)}`, session_binding: "0".repeat(64) }],
			[14, "steering_message", { to_session_id: `ls_${"f".repeat(64)}`, body: "hi", kind: "annotate", proposer_session_id: `ls_${"f".repeat(64)}`, proposer_session_binding: "0".repeat(64) }],
		] as const) {
			const reply = replySchema.parse(await h.rpc(call(id, tool, args), NO_AUTH));
			expect(toolValue(reply)).toEqual({ error: "anonymous-steering-only", operation: tool, reason: "anonymous-steering-only" });
			expect(z.object({ isError: z.literal(true) }).parse(reply.result).isError).toBe(true);
		}
	});

	test("an unmapped bearer is still refused, and other routes keep the 401", async () => {
		const h = await serveLive({ SUBSTRATE_STEERING_ANONYMOUS: "on" });
		const unmapped = await h.post("/mcp", call(21, "steering_queue", { target_session_id: "ls_x", action: "annotate", priority: "normal", body: "x", conflicts_with_active_plan: false }), { authorization: "Bearer <redacted>" });
		expect(unmapped.status).toBe(401);
		const events = await h.post("/events", { kind: "note", summary: "x" }, NO_AUTH);
		expect(events.status).toBe(401);
		const getMcp = await h.get("/mcp", NO_AUTH);
		expect(getMcp.status).toBe(401);
		const health = await h.get("/healthz", NO_AUTH);
		expect(health.status).toBe(200);
	});

	test("with the switch off the full 401 posture stands", async () => {
		const h = await serveLive();
		const refused = await h.post("/mcp", call(31, "steering_queue", { target_session_id: "ls_x", action: "annotate", priority: "normal", body: "x", conflicts_with_active_plan: false }), NO_AUTH);
		expect(refused.status).toBe(401);
		const authed = replySchema.parse(await h.rpc(call(32, "steering_queue", { target_session_id: "ls_x", action: "annotate", priority: "normal", body: "x", conflicts_with_active_plan: false }), AUTH_OWNER));
		expect(authed.error).toBeUndefined();
	});
});
