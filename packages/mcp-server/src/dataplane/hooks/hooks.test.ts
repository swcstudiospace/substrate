import { describe, expect, test } from "bun:test";
import type { Substrate } from "../../service.ts";
import type { Actor } from "../engine/types.ts";
import { CONTENTION_MODULES } from "../features/steering/contention.ts";
import { EARLY_MODULES } from "../features/threads/early/index.ts";
import { LATE_MODULES } from "../features/threads/late/index.ts";
import { SUBSTRATE_MODULES } from "../features/substrate/index.ts";
import { ULTRATHINK_MODULES } from "../features/ultrathink/index.ts";
import { noteRoomPost, orderedRoomPost, sealedRefusal, withholdForgotten, withThreadLayer } from "./rooms.ts";
import { contentionFor, deliverableDirectives } from "./steering.ts";
import { enforcedMode } from "./substrate.ts";
import { hookWorld } from "./testkit.ts";
import { CALL_ID_META, dispatchTool, type ToolReply } from "./tool-dispatch.ts";
import { closureRefusal } from "./ultrathink.ts";

const operator: Actor = { surface: "omp", isOperator: true, isServer: false };
const ok = (text: string): ToolReply => ({ content: [{ type: "text", text }] });

describe("tool dispatch", () => {
	test("a quarantined tool is refused and not run", async () => {
		const { engine } = hookWorld(SUBSTRATE_MODULES);
		await engine.create(operator, "CF-SUBSTRATE-04", { tool: "memory_write", quarantineId: "q1", set: true });
		let ran = 0;
		const reply = await dispatchTool(engine, "codex", "memory_write", {}, {}, async () => ok(String(++ran)));
		expect(reply.isError).toBe(true);
		expect(reply.content[0]?.text).toContain("tool-quarantined");
		expect(ran).toBe(0);
	});

	test("a retried write with the same call id runs once", async () => {
		const { engine } = hookWorld(SUBSTRATE_MODULES);
		let ran = 0;
		const call = () => dispatchTool(engine, "codex", "memory_write", { text: "a" }, { [CALL_ID_META]: "c1" }, async () => ok(String(++ran)));
		const first = await call();
		const second = await call();
		expect(ran).toBe(1);
		expect(second).toEqual(first);
	});
});

describe("rooms", () => {
	test("a post goes through the outbox and answers what the send answered", async () => {
		const sent: string[] = [];
		const substrate: Partial<Substrate> = {
			roomPost: async (_surface, input) => {
				sent.push(String(input.text));
				return noteRoomPost(input.text, { status: 200, body: { ok: true, message_id: "m1" } });
			},
		};
		const { engine } = hookWorld(EARLY_MODULES, substrate);
		const reply = await orderedRoomPost(engine, "codex", { graph_id: "ut-abc-00000000", to: null, text: "hello" }, async () => ({ status: 500, body: {} }));
		expect(reply).toEqual({ status: 200, body: { ok: true, message_id: "m1" } });
		expect(sent).toHaveLength(1);
		expect(sent[0]).toStartWith("hello\n[post codex#");
	});

	test("Given a sealed room, then room_post is refused room-sealed.", async () => {
		const world = hookWorld(LATE_MODULES);
		await world.seed("CF-THREADS-23", "ut-abc-00000000|2026-01-01T00:00:00.000Z", "sealed", { closedAt: "2026-01-01T00:00:00.000Z" });
		expect((await sealedRefusal(world.engine, "ut-abc-00000000"))?.body["error"]).toBe("room-sealed");
		expect(await sealedRefusal(world.engine, "ut-other-00000000")).toBeNull();
	});

	test("Given a forgotten message, when room_read runs, then its text is withheld even if Delta still returns it.", async () => {
		const world = hookWorld(LATE_MODULES);
		await world.seed("CF-THREADS-13", "m1|f1", "unreachable", { forgetId: "f1", messageId: "m1" });
		const read = await withholdForgotten(world.engine, [{ message_id: "m1", text: "secret" }, { message_id: "m2", text: "kept" }]);
		expect(read[0]?.text).not.toContain("secret");
		expect(read[1]?.text).toBe("kept");
		const receipt = await withThreadLayer(world.engine, "f1", { not_reached: ["warehouse rows"], complete: true, notice: "done" });
		expect(receipt.complete).toBe(false);
		expect(receipt.not_reached).toContain("delta threads");
	});
});

describe("steering delivery", () => {
	test("a held directive is not delivered; a pause is", async () => {
		const world = hookWorld(CONTENTION_MODULES);
		await world.seed("CF-STEERING-13", "s1:abc", "held", { sessionId: "s1", directiveIds: ["a", "b"] });
		const listed = [{ id: "a", action: "redirect" }, { id: "p", action: "pause" }];
		const delivered = deliverableDirectives(listed, await contentionFor(world.engine, "s1"), () => true);
		expect(delivered.map((directive) => directive.id)).toEqual(["p"]);
	});
});

describe("graph closure", () => {
	test("an unproven criterion keeps its node open", async () => {
		const world = hookWorld(ULTRATHINK_MODULES);
		await world.seed("CF-ULTRATHINK-15", "ut-abc-00000000|n1|c1", "claimed", { planSessionId: "ut-abc-00000000", nodeId: "n1" });
		expect(await closureRefusal(world.engine, "ut-abc-00000000", "n1")).toContain("claimed");
		expect(await closureRefusal(world.engine, "ut-abc-00000000", "n2")).toBeNull();
	});
});

describe("enforcement mode", () => {
	test("a standing promotion enforces and a reverted one does not", async () => {
		const world = hookWorld(SUBSTRATE_MODULES);
		expect(await enforcedMode(world.engine, "SUBSTRATE_LEASE_FENCE", "enforce")).toBe("enforce");
		await world.seed("CF-SUBSTRATE-02", "SUBSTRATE_LEASE_FENCE|w1", "REVERTED", {});
		expect(await enforcedMode(world.engine, "SUBSTRATE_LEASE_FENCE", "enforce")).toBe("shadow");
		await world.seed("CF-SUBSTRATE-02", "SUBSTRATE_LEASE_FENCE|w2", "ENFORCING", {});
		expect(await enforcedMode(world.engine, "SUBSTRATE_LEASE_FENCE", "shadow")).toBe("enforce");
		expect(await enforcedMode(world.engine, "SUBSTRATE_LEASE_FENCE", "off")).toBe("off");
	});
});
