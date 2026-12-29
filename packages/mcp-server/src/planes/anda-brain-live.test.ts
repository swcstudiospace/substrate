/**
 * The Brain client against the pinned `anda_brain` binary itself, with a scripted model: the fake OpenAI server
 * answers a formation with one `execute_kip` call and every other request with plain text. It proves the wire this
 * client speaks (space creation, idempotent observation, probe, settlement), not what a real model would form.
 *
 * Run with `ANDA_BRAIN_BIN=/data/opt/anda-sidecar/bin/anda_brain` (the binary `substrate-anda-brain.service` runs);
 * without it the suite is an explicit skip.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createBrainClient, type BrainClient } from "./anda-brain.ts";

const brainBin = process.env.ANDA_BRAIN_BIN ?? "";

const SPACE = "sub-live";
const COMMITMENT =
	'CREATE CONCEPT ?c { TYPE "Commitment" CLIENT KEY "due-1" NAME "deploy window review" SET ATTRIBUTES { summary: "Review the deploy window", status: "pending", due_at: "2020-01-02T00:00:00.000Z" } }';

/** One formation turn calls `execute_kip`; after its result, and on every other request, the model only talks. */
function scriptedModel(body: { messages?: { role: string; content?: unknown }[] }) {
	const messages = body.messages ?? [];
	const forming = JSON.stringify(messages.find((message) => message.role === "user")?.content ?? "").includes("harbour");
	const message =
		forming && !messages.some((turn) => turn.role === "tool")
			? { role: "assistant", content: null, tool_calls: [{ id: "call_1", type: "function", function: { name: "execute_kip", arguments: JSON.stringify({ command: COMMITMENT }) } }] }
			: { role: "assistant", content: "Done." };
	return {
		id: "x",
		object: "chat.completion",
		created: 1,
		model: "scripted",
		choices: [{ index: 0, message, finish_reason: "tool_calls" in message ? "tool_calls" : "stop" }],
		usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
	};
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean): Promise<T> {
	const deadline = Date.now() + 30_000;
	for (;;) {
		const value = await read();
		if (done(value)) return value;
		if (Date.now() > deadline) throw new Error(`the Brain did not get there in 30 s: ${JSON.stringify(value)}`);
		await Bun.sleep(100);
	}
}

describe.skipIf(brainBin === "")("anda brain client against the pinned binary (live)", () => {
	let scratch = "";
	let url = "";
	let model: ReturnType<typeof Bun.serve> | null = null;
	let server: ReturnType<typeof Bun.spawn> | null = null;
	let brain: BrainClient;

	const status = async () => (await (await fetch(`${url}/v1/sub_live/formation_status`)).json()) as { result: Record<string, unknown> };
	const idle = () => until(status, ({ result }) => result.formation_processing === false && result.maintenance_processing === false);

	beforeAll(async () => {
		scratch = mkdtempSync(join(tmpdir(), "anda-brain-live-"));
		model = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: async (request) => Response.json(scriptedModel((await request.json()) as Parameters<typeof scriptedModel>[0])) });
		const spare = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
		const port = spare.port;
		await spare.stop(true);
		url = `http://127.0.0.1:${port}`;
		server = Bun.spawn([brainBin, "--addr", `127.0.0.1:${port}`, "local", "--db", scratch], {
			env: { PATH: process.env.PATH ?? "", MODEL_FAMILY: "openai", MODEL_API_BASE: `http://127.0.0.1:${model.port}/v1`, MODEL_NAME: "scripted", MODEL_API_KEY: "unused", MANAGERS: "aaaaa-aa" },
			stdout: "ignore",
			stderr: "ignore",
		});
		brain = createBrainClient({ url, timeoutMs: 15_000 }, { fetch: (input, init) => fetch(input, init) });
		await until(() => brain.ready(500), Boolean);
	}, 60_000);

	afterAll(async () => {
		server?.kill();
		await server?.exited;
		await model?.stop(true);
		if (scratch !== "") rmSync(scratch, { recursive: true, force: true });
	});

	test("a space the Brain does not hold matches nothing and is not created by maintenance", async () => {
		expect(await brain.probe(SPACE, "harbour", 5)).toEqual({ ok: true, value: [] });
		expect(await brain.maintain(SPACE, "full")).toEqual({ ok: true, value: { state: "absent" } });
	});

	test("an observation creates its space and the same key forms once", async () => {
		const input = { space: SPACE, text: "Review the harbour deploy window.", actor: "live", idempotencyKey: "formation:live-1" };
		const first = await brain.observe(input);
		expect(first).toMatchObject({ ok: true });
		await idle();
		expect(await brain.observe(input)).toEqual(first);
		const after = await idle();
		expect(after.result.conversations).toBe(1);
		expect(after.result.concepts).toBe(1);
	}, 60_000);

	test("the formed concept is probed without a scope", async () => {
		const probed = await brain.probe(SPACE, "deploy window", 5);
		expect(probed.ok && probed.value[0]).toMatchObject({ concept: "deploy window review", text: "Commitment: deploy window review", provenance: expect.stringContaining("anda-brain:") });
	});

	test("maintenance reports the counts of its own settlement, and nothing new settles to zeros", async () => {
		await idle();
		const full = await brain.maintain(SPACE, "full");
		expect(full).toMatchObject({ ok: true, value: { state: "settled", report: { scope: "full", archived: 0 } } });
		expect(full.ok && full.value.state === "settled" && full.value.report.commitmentsDue).toBeGreaterThanOrEqual(1);
		await idle();
		expect(await brain.maintain(SPACE, "daydream")).toEqual({
			ok: true,
			value: { state: "settled", report: { scope: "daydream", formedSinceLast: 0, corrections: 0, commitmentsDue: 0, archived: 0 } },
		});
	}, 60_000);

	test("a forget erases the source and what was formed from it, and blocks mirroring it again", async () => {
		await idle();
		const input = { space: SPACE, text: "Review the harbour deploy window.", actor: "live", idempotencyKey: "formation:live-1" };
		expect(await brain.forget(input)).toEqual({ ok: true, value: { state: "erased" } });
		expect(await brain.probe(SPACE, "deploy window", 5)).toEqual({ ok: true, value: [] });
		expect(await brain.forget(input)).toEqual({ ok: true, value: { state: "excluded" } });
		// Nothing was ever formed from this one: it is still erased, and a late mirror of it is refused.
		const unmirrored = { ...input, text: "Never observed.", idempotencyKey: "formation:live-2" };
		expect(await brain.forget(unmirrored)).toEqual({ ok: true, value: { state: "erased" } });
		expect(await brain.observe(unmirrored)).toMatchObject({ ok: false });
	}, 60_000);

	test("a hyphenated space id is refused, which is why the client maps it", async () => {
		const answer = await fetch(`${url}/admin/create_space`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ user: "aaaaa-aa", space_id: "sub-live", tier: 4 }) });
		expect(answer.status).toBe(400);
	});
});
