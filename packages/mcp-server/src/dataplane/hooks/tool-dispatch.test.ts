import { describe, expect, test } from "bun:test";
import type { Actor } from "../engine/types.ts";
import { SUBSTRATE_MODULES } from "../features/substrate/index.ts";
import { hookWorld } from "./testkit.ts";
import { CALL_ID_META, DEADLINE_META, dispatchTool, type ToolReply } from "./tool-dispatch.ts";

const actor = (surface: "codex" | "cursor"): Actor => ({ surface, isOperator: false, isServer: false });
const ok = (text: string): ToolReply => ({ content: [{ type: "text", text }] });

describe("tool dispatch idempotency", () => {
	test("every tool not annotated read-only runs once per call id", async () => {
		const { engine } = hookWorld(SUBSTRATE_MODULES);
		let ran = 0;
		const call = (tool: string, readOnly: boolean) => dispatchTool(engine, "codex", tool, {}, { [CALL_ID_META]: "c1" }, async () => ok(String(++ran)), readOnly);
		await call("events_emit", false);
		await call("events_emit", false);
		expect(ran).toBe(1);
		await call("memory_brief", true);
		await call("memory_brief", true);
		expect(ran).toBe(3);
	});

	test("a stored result is read only by the surface that made the call", async () => {
		const { engine } = hookWorld(SUBSTRATE_MODULES);
		await dispatchTool(engine, "codex", "memory_write", {}, { [CALL_ID_META]: "c1" }, async () => ok("entry text"));
		const key = "codex|memory_write|c1";
		expect((await engine.get(actor("cursor"), "CF-SUBSTRATE-06", key)).ok).toBe(false);
		expect((await engine.get(actor("codex"), "CF-SUBSTRATE-06", key)).ok).toBe(true);
	});

	test("a timed-out write without a call id is not reported replayable", async () => {
		const { engine } = hookWorld(SUBSTRATE_MODULES);
		const release = Promise.withResolvers<ToolReply>();
		const reply = await dispatchTool(engine, "codex", "events_emit", {}, { [DEADLINE_META]: 20 }, () => release.promise);
		release.resolve(ok("late"));
		expect(JSON.parse(reply.content[0]?.text ?? "{}")).toMatchObject({ status: "unknown", replayable: false });
	});
});
