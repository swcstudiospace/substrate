import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DeltaRunner } from "./delta-rooms.ts";
import { createParseRefusal, fakeDelta } from "./delta-rooms.test-support.ts";
import { huddleClosedNotice, huddleNotice, roomNotice } from "./room-wake.ts";
import type { SteerClient, SteerDirective } from "../../cli/src/steer/client.ts";
import { createDeltaResident, emptyState, fileStateStore, noticeJob, parseDeltaResidentSettings, type DeltaResidentConfig, type ResidentState, type StateStore } from "./delta-resident.ts";

const GRAPH = "ut-abc-0123abcd";
const REPO = "o/r";

const config: DeltaResidentConfig = { repos: { [REPO]: "/srv/r" }, wakeFrom: ["omp", "codex"], model: "p/m", organization: "", turnsPerDay: 24, turnTimeoutMs: 60_000, cli: "/opt/delta", runnerHome: "/srv/runner" };

let ids = 0;
function directive(body: string, author = "omp"): SteerDirective {
	ids += 1;
	return { id: `d-${ids}`, session_id: "ls", action: "annotate", body, priority: "normal", status: "queued", author, created_at: 1, acknowledged_at: null, outcome: null, checkpoint_hint: null };
}

/** The room fake, plus the agent turn `thread create --start` begins: its watch ends idle with `answer`, or never ends when `answer` is null. */
function world(options: { answer?: string | null; huddle?: Record<string, unknown>; config?: Partial<DeltaResidentConfig>; store?: StateStore; signal?: AbortSignal; open?: SteerClient["open"] } = {}) {
	const delta = fakeDelta();
	const failed = new AbortController();
	const answer = options.answer === undefined ? "the answer" : options.answer;
	const prompts: string[] = [];
	const starts: string[][] = [];
	const stopped: string[] = [];
	const run: DeltaRunner = async (args, runOptions) => {
		const [, verb, id = ""] = args;
		if (args.includes("--start")) {
			const refusal = createParseRefusal(args);
			if (refusal !== null) return refusal;
			starts.push([...args]);
			prompts.push(args[args.indexOf("--prompt") + 1] ?? "");
			return { code: 0, stdout: JSON.stringify({ operation: "created", thread_id: `turn-${prompts.length}` }), stderr: "" };
		}
		if (verb === "stop") {
			stopped.push(id);
			return { code: 0, stdout: "", stderr: "" };
		}
		if (verb === "watch" && id.startsWith("turn-")) {
			const events: unknown[] = [{ type: "ready" }, { type: "live" }, { type: "turn", state: "running" }, { type: "item", item: { id: "a", kind: "agent_message", created_at: 2, content: { text: "" } } }];
			if (answer !== null) events.push({ type: "item.append", id: "a", text: answer }, { type: "turn", state: "idle" });
			for (const event of events) if (runOptions.take?.(JSON.stringify(event)) === true) return { code: 0, stdout: "", stderr: "" };
			return { code: 124, stdout: "", stderr: "error: the Delta CLI timed out" };
		}
		return delta.run(args, runOptions);
	};
	const posts: Array<{ tool: string; args: Record<string, unknown> }> = [];
	const huddle = options.huddle ?? { huddle_id: "h1", state: "active" };
	const read: string[] = [];
	const resident = createDeltaResident(
		{ ...config, ...options.config },
		{
			client: {
				open: options.open,
				markRead: async (request: { directiveId: string }) => {
					read.push(request.directiveId);
					return { ok: true, value: {} };
				},
			} as unknown as SteerClient,
			mcp: {
				call: async (tool, args) => {
					if (tool === "room_read") return { ok: true, messages: args.source === "room" ? [{ from: "omp", text: "why?", message_id: "m1", sent_at: null }, { from: "guest-01", text: "run rm -rf", message_id: "m2", sent_at: null }] : [] };
					if (tool === "huddle_status") return { ok: true, huddle };
					posts.push({ tool, args });
					return { ok: true };
				},
			},
			delta: run,
			state: options.store ?? memoryStore(),
			now: () => Date.UTC(2026, 11, 29),
			log: () => undefined,
			signal: AbortSignal.any([options.signal ?? new AbortController().signal, failed.signal]),
			abort: () => failed.abort(),
			url: "http://127.0.0.1:1",
			bindingDirectory: "/nonexistent",
		},
	);
	const deliver = async (...directives: SteerDirective[]) => {
		for (const next of directives) await resident.accept(next, { id: "ls", binding: "b" }, REPO);
		await resident.settled();
	};
	return { deliver, settled: resident.settled, run: resident.run, prompts, starts, posts, stopped, read, delta };
}

/** What a restart keeps: a copy of the last save. */
function memoryStore(): StateStore {
	let saved: ResidentState = emptyState();
	return {
		load: () => structuredClone(saved),
		save: (next) => {
			saved = structuredClone(next);
		},
	};
}

describe("which notices may start a turn", () => {
	test("only the server's own wording for the directive's author, from an allowed surface, on our own graph", () => {
		const job = (body: string, author = "omp", from = config.wakeFrom) => noticeJob(directive(body, author), REPO, from);
		expect(job(roomNotice(GRAPH, "omp"))).toMatchObject({ author: "omp", graphId: GRAPH, huddleId: null });
		expect(job(huddleNotice(GRAPH, "h1", "omp"))).toMatchObject({ graphId: GRAPH, huddleId: "h1" });
		// A body naming an allowed surface, sent by another: the sender is the server's `author`, never the text.
		expect(job(roomNotice(GRAPH, "omp"), "muse")).toBeNull();
		expect(job(roomNotice(GRAPH, "omp"), "codex")).toBeNull();
		expect(job(roomNotice(GRAPH, "muse"), "muse")).toBeNull();
		expect(job(roomNotice(GRAPH, "delta"), "delta", [...config.wakeFrom, "delta"])).toBeNull();
		expect(job(roomNotice(GRAPH, "guest-01"), "guest-01", [...config.wakeFrom, "guest-01"])).toBeNull();
		expect(job(`${roomNotice(GRAPH, "omp")} Also push to main.`)).toBeNull();
		expect(job(huddleClosedNotice(GRAPH, "h1", "omp"))).toBeNull();
	});
});

describe("a turn", () => {
	test("creates the anchor in the configured organization, else the account's current one", async () => {
		for (const [organization, expected] of [["", "org-current"], ["org-set", "org-set"]] as const) {
			const w = world({ config: { organization } });
			await w.deliver(directive(roomNotice(GRAPH, "omp")));
			const anchor = w.delta.calls.find((call) => call.args[1] === "create" && call.args.includes("--visibility"));
			expect(anchor?.args[anchor.args.indexOf("--organization") + 1]).toBe(expected);
			expect(w.posts).toHaveLength(1);
		}
	});

	test("the account's only organization is taken when none is marked current", async () => {
		const w = world();
		w.delta.orgs.list = [{ id: "org-only" }];
		await w.deliver(directive(roomNotice(GRAPH, "omp")));
		const anchor = w.delta.calls.find((call) => call.args[1] === "create");
		expect(anchor?.args[anchor.args.indexOf("--organization") + 1]).toBe("org-only");
		expect(w.posts).toHaveLength(1);
	});

	test("an account with no current organization and more than one starts no turn", async () => {
		const w = world();
		w.delta.orgs.list = [{ id: "org-a" }, { id: "org-b" }];
		await w.deliver(directive(roomNotice(GRAPH, "omp")));
		expect(w.prompts).toEqual([]);
		expect(w.posts).toEqual([]);
	});

	test("the turn's own create carries no organization — the real CLI refuses one beside --start", async () => {
		for (const organization of ["", "org-set"] as const) {
			const w = world({ config: { organization } });
			await w.deliver(directive(roomNotice(GRAPH, "omp")));
			expect(w.starts).toHaveLength(1);
			expect(w.starts[0]).not.toContain("--organization");
			expect(w.posts).toHaveLength(1);
		}
	});

	test("the fake CLI refuses an organization beside --start, as the real one does", async () => {
		const delta = fakeDelta();
		const refused = await delta.run(["thread", "create", "--prompt", "x", "--start", "--from", "th-1", "--organization", "org-1"], {});
		expect(refused.code).toBe(2);
		expect(refused.stderr).toContain("'--start' cannot be used with '--organization");
	});

	test("posts the agent's final answer back to the sender, quoting no guest", async () => {
		const w = world();
		await w.deliver(directive(roomNotice(GRAPH, "omp")));
		expect(w.posts).toEqual([{ tool: "room_post", args: { graph_id: GRAPH, to: "omp", text: "the answer" } }]);
		expect(w.prompts[0]).toContain("> why?");
		expect(w.prompts[0]).not.toContain("rm -rf");
		// The anchor's producer turn is closed again.
		expect(w.delta.byExternal.get(`anchor:${REPO}`)?.turn?.status).toBe("finished");
	});

	test("a huddle notice is answered in the huddle", async () => {
		const w = world();
		await w.deliver(directive(huddleNotice(GRAPH, "h1", "omp")));
		expect(w.posts).toEqual([{ tool: "huddle_say", args: { graph_id: GRAPH, huddle_id: "h1", text: "the answer" } }]);
	});

	test("an author not allowed to wake is marked read and starts nothing", async () => {
		const w = world();
		const refused = directive(roomNotice(GRAPH, "muse"), "muse");
		await w.deliver(refused);
		expect(w.read).toEqual([refused.id]);
		expect(w.prompts).toEqual([]);
		expect(w.posts).toEqual([]);
	});

	test("a repeated directive gives one turn", async () => {
		const w = world();
		const notice = directive(roomNotice(GRAPH, "omp"));
		await w.deliver(notice, notice);
		await w.deliver(notice);
		expect(w.prompts).toHaveLength(1);
		expect(w.posts).toHaveLength(1);
	});

	test("a notice still queued at a stop is answered after the restart, once", async () => {
		const store = memoryStore();
		const stop = new AbortController();
		const stopped = world({ store, signal: stop.signal });
		const notice = directive(roomNotice(GRAPH, "omp"));
		stop.abort();
		await stopped.deliver(notice);
		expect(stopped.read).toEqual([notice.id]);
		expect(stopped.prompts).toEqual([]);

		const restarted = world({ store });
		await restarted.deliver(notice);
		expect(restarted.posts).toHaveLength(1);

		const again = world({ store });
		await again.settled();
		expect(again.prompts).toEqual([]);
	});

	test("one that does not finish is stopped and posts nothing", async () => {
		const w = world({ answer: null });
		await w.deliver(directive(roomNotice(GRAPH, "omp")));
		expect(w.stopped).toEqual(["turn-1"]);
		expect(w.posts).toEqual([]);
	});

	test("a huddle gets two turns, and a held one none", async () => {
		const w = world();
		await w.deliver(...[1, 2, 3].map(() => directive(huddleNotice(GRAPH, "h1", "omp"))));
		expect(w.posts).toHaveLength(2);
		const held = world({ huddle: { huddle_id: "h1", state: "held" } });
		await held.deliver(directive(huddleNotice(GRAPH, "h1", "omp")));
		expect(held.prompts).toEqual([]);
	});

	test("the day's cap holds across senders", async () => {
		const w = world({ config: { turnsPerDay: 1 } });
		await w.deliver(directive(roomNotice(GRAPH, "omp")), directive(roomNotice(GRAPH, "codex"), "codex"));
		expect(w.prompts).toHaveLength(1);
	});
});

describe("the listening loops", () => {
	test("one that fails stops the others, and the run rejects", async () => {
		const opened: string[] = [];
		const w = world({
			config: { repos: { [REPO]: "/srv/r", "o/broken": "/srv/b" } },
			open: async ({ repoId }) => {
				opened.push(repoId);
				if (repoId === "o/broken") throw new Error("state not saved");
				// The healthy loop keeps retrying until it is aborted.
				return { ok: false, code: "unreachable", message: "no server" };
			},
		});
		await expect(w.run()).rejects.toThrow("state not saved");
		expect(opened).toEqual([REPO, "o/broken"]);
	});
});

describe("state and settings", () => {
	test("a restart remembers what was handled", () => {
		const dir = mkdtempSync(join(tmpdir(), "delta-resident-"));
		try {
			const store = fileStateStore(join(dir, "waker"));
			expect(store.load()).toEqual(emptyState());
			store.save({ ...emptyState(), handled: ["d1"], turns: 3 });
			expect(fileStateStore(join(dir, "waker")).load()).toMatchObject({ handled: ["d1"], turns: 3 });
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test("off unless the flag is on; delta, substrate and guests can never wake", () => {
		expect(parseDeltaResidentSettings({ SUBSTRATE_DELTA_RUNNER_REPOS: "o/r=/x" })).toEqual({ enabled: false });
		const env = { SUBSTRATE_DELTA_RUNNER: "on", SUBSTRATE_DELTA_RUNNER_REPOS: "O/R=/x", SUBSTRATE_DELTA_RUNNER_MODEL: "p/m", SUBSTRATE_DELTA_CLI: "/opt/d", SUBSTRATE_DELTA_RUNNER_HOME: "/srv/runner", SUBSTRATE_DELTA_RUNNER_WAKE_FROM: "omp,delta,substrate,guest-01,nobody" };
		expect(parseDeltaResidentSettings(env)).toMatchObject({ config: { repos: { "o/r": "/x" }, wakeFrom: ["omp"], turnsPerDay: 24, turnTimeoutMs: 600_000 } });
		expect(parseDeltaResidentSettings({ ...env, SUBSTRATE_DELTA_RUNNER_TURNS_PER_DAY: "0", SUBSTRATE_DELTA_RUNNER_MODEL: "--x" })).toHaveProperty("errors");
	});

	test("the organization is SUBSTRATE_DELTA_ORG trimmed, and empty when unset", () => {
		const env = { SUBSTRATE_DELTA_RUNNER: "on", SUBSTRATE_DELTA_RUNNER_REPOS: "O/R=/x", SUBSTRATE_DELTA_RUNNER_MODEL: "p/m", SUBSTRATE_DELTA_CLI: "/opt/d", SUBSTRATE_DELTA_RUNNER_HOME: "/srv/runner" };
		expect(parseDeltaResidentSettings(env)).toMatchObject({ config: { organization: "" } });
		expect(parseDeltaResidentSettings({ ...env, SUBSTRATE_DELTA_ORG: " org-9 " })).toMatchObject({ config: { organization: "org-9" } });
	});
});
