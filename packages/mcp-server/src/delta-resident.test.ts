import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { DeltaRunner } from "./delta-rooms.ts";
import { fakeDelta } from "./delta-rooms.test-support.ts";
import { huddleClosedNotice, huddleNotice, roomNotice } from "./room-wake.ts";
import type { SteerClient, SteerDirective } from "../../cli/src/steer/client.ts";
import { createDeltaResident, emptyState, runProbe, fileStateStore, noticeJob, parseDeltaResidentSettings, type DeltaResidentConfig, type ResidentState, type StateStore } from "./delta-resident.ts";

const GRAPH = "ut-abc-0123abcd";
const REPO = "o/r";

const config: DeltaResidentConfig = { repos: { [REPO]: "/srv/r" }, wakeFrom: ["omp", "codex"], organization: "", turnsPerDay: 24, turnTimeoutMs: 60_000, cli: "/opt/delta", runnerHome: "/srv/runner" };

let ids = 0;
function directive(body: string, author = "omp"): SteerDirective {
	ids += 1;
	return { id: `d-${ids}`, session_id: "ls", action: "annotate", body, priority: "normal", status: "queued", author, created_at: 1, acknowledged_at: null, outcome: null, checkpoint_hint: null };
}

/** The room fake, plus the turn a message to a subthread starts: its watch ends idle with `answer`, or never ends when `answer` is null. */
function world(options: { answer?: string | null; huddle?: Record<string, unknown>; config?: Partial<DeltaResidentConfig>; store?: StateStore; signal?: AbortSignal; open?: SteerClient["open"] } = {}) {
	const delta = fakeDelta();
	const failed = new AbortController();
	const answer = options.answer === undefined ? "the answer" : options.answer;
	const prompts: string[] = [];
	const stopped: string[] = [];
	const run: DeltaRunner = async (args, runOptions) => {
		const [, verb, id = ""] = args;
		if (verb === "send" && id.startsWith("turn-")) prompts.push(runOptions.stdin ?? "");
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
	return { deliver, settled: resident.settled, run: resident.run, prompts, posts, stopped, read, delta };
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

describe("the anchor's worktrees", () => {
	test("a watch that fails is reported as that, not as a missing worktree", async () => {
		const delta = fakeDelta();
		const run: DeltaRunner = async (args, options) => (args[1] === "watch" ? { code: 1, stdout: "", stderr: "offline" } : delta.run(args, options));
		const err: string[] = [];
		const io = { out: () => {}, err: (text: string) => void err.push(text), signal: new AbortController().signal };
		expect(await runProbe({ SUBSTRATE_DELTA_CLI: "/opt/d", HOME: "/srv/runner" }, REPO, io, run)).not.toBe(0);
		expect(err.join("")).toContain("offline");
		expect(err.join("")).not.toContain("enable-delta-runner");
	});
});

describe("the probe", () => {
	const env = { SUBSTRATE_DELTA_CLI: "/opt/d", HOME: "/srv/runner" };
	const io = () => {
		const out: string[] = [];
		const err: string[] = [];
		return { out, err, io: { out: (text: string) => void out.push(text), err: (text: string) => void err.push(text), signal: new AbortController().signal } };
	};

	test("a missing or malformed repository exits 2 before any Delta call", async () => {
		const delta = fakeDelta();
		for (const repo of ["", "o", "o/r,x/y"]) expect(await runProbe(env, repo, io().io, delta.run)).toBe(2);
		expect(delta.calls).toEqual([]);
	});

	test("prints what the turn answered", async () => {
		const delta = fakeDelta();
		const printed = io();
		const run: DeltaRunner = async (args, options) => {
			const [, verb, id = ""] = args;
			if (verb !== "watch" || !id.startsWith("turn-")) return delta.run(args, options);
			for (const event of [{ type: "live" }, { type: "turn", state: "running" }, { type: "item", item: { id: "a", kind: "agent_message", created_at: 2, content: { text: "runner" } } }, { type: "turn", state: "idle" }]) options.take?.(JSON.stringify(event));
			return { code: 0, stdout: "", stderr: "" };
		};
		await delta.run(["thread", "create", "--source", "substrate-runner", "--external-id", `anchor:${REPO}`], {});
		expect(await runProbe(env, REPO, printed.io, run)).toBe(0);
		expect(printed.out).toEqual(["runner\n"]);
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

	test("each turn is a subthread of its own parent, which gives up the anchor's worktree once forked, and a message starts it", async () => {
		const w = world();
		await w.deliver(directive(roomNotice(GRAPH, "omp")), directive(roomNotice(GRAPH, "codex"), "codex"));
		const forked = w.delta.calls.filter((call) => call.args[1] === "fork").map((call) => call.args[2] ?? "");
		expect(forked).toHaveLength(2);
		expect(new Set(forked).size).toBe(2);
		for (const parent of forked) {
			const steps = w.delta.calls.filter((call) => call.args.includes(parent)).map((call) => call.args.slice(0, 2).join(" "));
			expect(steps.indexOf("worktree attach")).toBeLessThan(steps.indexOf("thread fork"));
			expect(steps.indexOf("thread fork")).toBeLessThan(steps.indexOf("worktree detach"));
			expect(w.delta.worktrees.get(parent)).toEqual([]);
		}
		expect(forked).not.toContain(w.delta.byExternal.get(`anchor:${REPO}`)?.id);
		expect(w.delta.calls.some((call) => call.args.includes("--start"))).toBe(false);
		expect(w.posts).toHaveLength(2);
	});

	test("a turn Delta does not start posts nothing", async () => {
		const w = world();
		w.delta.faults.asleep = true;
		await w.deliver(directive(roomNotice(GRAPH, "omp")));
		expect(w.posts).toEqual([]);
	});

	test("a send that reports no wake posts nothing", async () => {
		const w = world();
		w.delta.faults.mute = true;
		await w.deliver(directive(roomNotice(GRAPH, "omp")));
		expect(w.posts).toEqual([]);
	});

	test("the parent records no message, so a subthread inherits none that could pass for its answer", async () => {
		const w = world();
		await w.deliver(directive(roomNotice(GRAPH, "omp")));
		const appended = w.delta.calls.filter((call) => call.args[1] === "append").map((call) => call.stdin ?? "");
		expect(appended.length).toBeGreaterThan(0);
		expect(appended.join("")).not.toContain("agent_message");
	});

	test("an anchor with no worktree starts no turn", async () => {
		const w = world();
		await w.delta.run(["thread", "create", "--source", "substrate-runner", "--external-id", `anchor:${REPO}`], {});
		w.delta.worktrees.clear();
		await w.deliver(directive(roomNotice(GRAPH, "omp")));
		expect(w.prompts).toEqual([]);
		expect(w.posts).toEqual([]);
	});

	test("posts the agent's final answer back to the sender, quoting no guest", async () => {
		const w = world();
		await w.deliver(directive(roomNotice(GRAPH, "omp")));
		expect(w.posts).toEqual([{ tool: "room_post", args: { graph_id: GRAPH, to: "omp", text: "the answer" } }]);
		expect(w.prompts[0]).toContain("> why?");
		expect(w.prompts[0]).not.toContain("rm -rf");
		// The parent's producer turn is closed again.
		const parent = [...w.delta.byExternal].find(([external]) => external.startsWith(`turn:${REPO}:`))?.[1];
		expect(parent?.turn?.status).toBe("finished");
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
