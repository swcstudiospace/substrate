import { describe, expect, test } from "bun:test";
import { fetchNudgeText, MAX_WORK_ITEMS, NUDGE_HEADER, register, todoOf, workItems, type MeshDeps, type MeshFetch, type OmpPi, type Todo } from "./substrate-mesh.ts";

type Handler = (event: unknown, ctx?: unknown) => unknown;

const ctx = { cwd: "/work", sessionManager: { getSessionId: () => "s-1" } };

function extension(fetchImpl: MeshFetch, deps: MeshDeps = {}): Map<string, Handler> {
	const handlers = new Map<string, Handler>();
	const pi = { on: (event: string, handler: Handler) => void handlers.set(event, handler) } as OmpPi;
	register(pi, { fetchImpl, url: "http://127.0.0.1:1/", bearer: "t", env: {}, repoFor: async () => "o/r", ...deps });
	return handlers;
}

const todoResult = (...tasks: [string, string][]) => ({ toolName: "todo", isError: false, details: { phases: [{ name: "p", tasks: tasks.map(([content, status]) => ({ content, status })) }] } });

describe("workItems", () => {
	test("drops abandoned and empty tasks, keeps an id stable by text and unique for a repeated text", () => {
		expect([{ content: "x", status: "abandoned" }, { content: "  ", status: "pending" }, { content: "x" }, null].map(todoOf)).toEqual([null, null, null, null]);
		const first = workItems([{ text: "a", status: "pending" }, { text: "b", status: "pending" }]);
		const later = workItems([{ text: "b", status: "completed" }, { text: "a", status: "in_progress" }, { text: "a", status: "pending" }]);
		const [a = "", b = ""] = first.map((item) => item.id);
		expect(later.map((item) => item.id)).toEqual([b, a, `${a}-2`]);
	});

	test("over the server's limit, open work survives and only the newest finished items fill the rest", () => {
		const finished: Todo[] = Array.from({ length: MAX_WORK_ITEMS }, (_, i) => ({ text: `done ${i}`, status: "completed" }));
		const items = workItems([...finished, { text: "open 1", status: "pending" }, { text: "open 2", status: "in_progress" }]);
		expect(items).toHaveLength(MAX_WORK_ITEMS);
		expect(items.map((item) => item.text).slice(0, 1)).toEqual(["done 2"]);
		expect(items.slice(-2).map((item) => item.text)).toEqual(["open 1", "open 2"]);
	});
});

describe("substrate-mesh extension", () => {
	test("publishes the todo tool's list with the item in progress as the intent, and nothing for other or failed calls", async () => {
		const sent: unknown[] = [];
		const handlers = extension(async (url, init) => {
			sent.push([url, JSON.parse(init.body)]);
			return Response.json({ ok: true });
		});
		handlers.get("tool_result")?.({ toolName: "bash", details: {} }, ctx);
		handlers.get("tool_result")?.({ ...todoResult(["a", "pending"]), isError: true }, ctx);
		handlers.get("tool_result")?.(todoResult(["a", "completed"], ["b", "in_progress"], ["c", "abandoned"]), ctx);
		await handlers.get("session_shutdown")?.(undefined, ctx);
		expect(sent).toEqual([
			[
				"http://127.0.0.1:1/presence/publish",
				{ session_id: "s-1", repo: "o/r", intent: "b", items: [{ id: expect.any(String), text: "a", status: "completed" }, { id: expect.any(String), text: "b", status: "in_progress" }] },
			],
			["http://127.0.0.1:1/presence/publish", { session_id: "s-1", repo: "o/r", clear: true }],
		]);
	});

	test("while a publish is in flight only the newest list is sent next", async () => {
		const intents: string[] = [];
		const answer = Promise.withResolvers<Response>();
		const started = Promise.withResolvers<void>();
		const handlers = extension((_url, init) => {
			intents.push((JSON.parse(init.body) as { intent?: string }).intent ?? "clear");
			started.resolve();
			return intents.length === 1 ? answer.promise : Promise.resolve(Response.json({ ok: true }));
		});
		handlers.get("tool_result")?.(todoResult(["one", "in_progress"]), ctx);
		await started.promise;
		handlers.get("tool_result")?.(todoResult(["two", "in_progress"]), ctx);
		handlers.get("tool_result")?.(todoResult(["three", "in_progress"]), ctx);
		answer.resolve(Response.json({ ok: true }));
		await handlers.get("session_shutdown")?.(undefined, ctx);
		expect(intents).toEqual(["one", "three", "clear"]);
	});

	test("injects nudges before a turn only when the server says on and has some", async () => {
		const nudge = { id: "n1", tool: "memory_recall", why: "nothing recalled\nyet", args: { repo: "o/r" } };
		const turn = (body: unknown, status = 200) => extension(async () => Response.json(body, { status })).get("before_agent_start")?.({}, ctx);
		expect(await turn({ ok: true, mode: "on", nudges: [nudge] })).toEqual({
			message: { customType: "substrate-nudges", display: true, content: expect.stringContaining('- memory_recall {"repo":"o/r"}: nothing recalled yet') },
		});
		const injected = (await turn({ ok: true, mode: "on", nudges: [nudge] })) as { message: { content: string } };
		expect(injected.message.content.split("\n")[0]).toBe(NUDGE_HEADER);
		expect(await turn({ ok: true, mode: "shadow", nudges: [nudge] })).toBeUndefined();
		expect(await turn({ ok: true, mode: "on", nudges: [] })).toBeUndefined();
		for (const status of [401, 404, 503]) expect(await turn({ mode: "on", nudges: [nudge] }, status)).toBeUndefined();
	});

	test("sends the live steering handle of the environment on a publish and a nudge read, never on the retraction or when malformed", async () => {
		const live = `ls_${"a".repeat(64)}`;
		const run = async (handle: string) => {
			const sent: unknown[] = [];
			const handlers = extension(
				async (_url, init) => {
					sent.push((JSON.parse(init.body) as { steering_session_id?: string }).steering_session_id);
					return Response.json({ ok: true });
				},
				{ env: { STEERING_SESSION_ID: handle } },
			);
			await handlers.get("before_agent_start")?.({}, ctx);
			handlers.get("tool_result")?.(todoResult(["a", "pending"]), ctx);
			await handlers.get("session_shutdown")?.(undefined, ctx);
			return sent;
		};
		expect(await run(live)).toEqual([live, live, undefined]);
		expect(await run("s-1")).toEqual([undefined, undefined, undefined]);
	});

	test("a server that cannot be reached, answers too late or answers garbage adds nothing", async () => {
		const link = (fetchImpl: MeshFetch) => fetchNudgeText({ url: "http://127.0.0.1:1", bearer: "t", fetchImpl, timeoutMs: 1 }, "s-1", "o/r");
		expect(await link(async () => new Response("<html>"))).toBeNull();
		expect(
			await link((_url, init) => {
				const late = Promise.withResolvers<Response>();
				init.signal.addEventListener("abort", () => late.reject(init.signal.reason));
				return late.promise;
			}),
		).toBeNull();
	});
});
