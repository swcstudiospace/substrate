/**
 * Huddles (v1.20 HC-30 to HC-33): the states the notes fold to, and the tools over a fake ledger and a fake Delta, so what is tested is that a huddle
 * ends at its limits, takes one turn at a time, and tells every participant how it ended.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { fakeDelta } from "./delta-rooms.test-support.ts";
import type { GreptimeClient } from "./greptime.ts";
import {
	foldHuddle,
	HUDDLE_CLOSED_ACTION,
	HUDDLE_HELD_ACTION,
	HUDDLE_OPENED_ACTION,
	HUDDLE_TURN_ACTION,
	HUDDLE_WAKE_ACTION,
	huddleAsOf,
	huddleCount,
	type HuddleNote,
	huddleSession,
	parseHuddleMode,
} from "./huddle.ts";
import { type HuddlePorts, HuddleRunner } from "./huddle-run.ts";
import type { IndexStore } from "./index-store.ts";
import { createTestLiveSessionAuthority, issueLiveSession } from "./planning/live-session.test-support.ts";
import { STEERING_AGENT_PRINCIPALS_ENV } from "./planning/steering.ts";
import { ROOM_POST_ACTION } from "./room-record.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const GRAPH = "ut-abc123-0123abcd";
const AT = Date.parse("2027-01-01T00:00:00.000Z");
const MINUTE = 60_000;

const opening = (over: Record<string, unknown> = {}): HuddleNote => ({
	id: "e-open",
	payload: { action: HUDDLE_OPENED_ACTION, huddle_id: "hd-1", graph_id: GRAPH, opened_by: "omp", participants: ["omp", "muse"], opened_at: new Date(AT).toISOString(), deadline_at: new Date(AT + 30 * MINUTE).toISOString(), max_turns: 2, ...over },
});
const move = (action: string, more: Record<string, unknown> = {}, id = "e-move"): HuddleNote => ({ id, payload: { action, huddle_id: "hd-1", ...more } });

describe("a huddle's states", () => {
	test("is off unless SUBSTRATE_HUDDLE is on", () => {
		expect(parseHuddleMode(undefined)).toBe("off");
		expect(parseHuddleMode("shadow")).toBe("off");
		expect(parseHuddleMode(" On ")).toBe("on");
	});

	test("folds opened, held and closed, whatever order the notes come in", () => {
		expect(foldHuddle([])).toBeNull();
		expect(foldHuddle([opening()])).toMatchObject({ state: "active", turns: 0, held_reason: null });
		const held = [move(HUDDLE_HELD_ACTION, { reason: "turn-limit" }), move(HUDDLE_TURN_ACTION, { turn: 1 }), opening()];
		expect(foldHuddle(held)).toMatchObject({ state: "held", turns: 1, held_reason: "turn-limit" });
		const closed = move(HUDDLE_CLOSED_ACTION, { closed_by: "muse", closed_at: new Date(AT + MINUTE).toISOString() });
		expect(foldHuddle([closed, ...held])).toMatchObject({ state: "landed", closed_by: "muse", held_reason: "turn-limit" });
		expect(foldHuddle([opening(), closed])).toMatchObject({ state: "landed", closed_by: "muse", held_reason: null });
	});

	test("a note stored twice is one turn, and a malformed opening is no huddle", () => {
		expect(foldHuddle([opening(), move(HUDDLE_TURN_ACTION, { turn: 1 }), move(HUDDLE_TURN_ACTION, { turn: 1 })])).toMatchObject({ turns: 1, state: "active" });
		for (const bad of [{ max_turns: 0 }, { max_turns: 41 }, { max_turns: 1.5 }, { participants: ["muse"] }]) expect(foldHuddle([opening(bad)])).toBeNull();
	});

	test("only the newest huddle is read, and only its own notes", () => {
		const newer = opening({ huddle_id: "hd-2", opened_at: new Date(AT + MINUTE).toISOString() });
		expect(foldHuddle([move(HUDDLE_CLOSED_ACTION, { closed_by: "omp" }), newer, opening()])).toMatchObject({ huddle_id: "hd-2", state: "active", turns: 0 });
		expect(foldHuddle([opening({ deadline_at: "soon" })])).toBeNull();
	});

	test("reads as held past its deadline or turn limit, and a closed one does not", () => {
		const fresh = foldHuddle([opening()]);
		if (fresh === null) throw new Error("no huddle");
		expect(huddleAsOf(fresh, AT + 29 * MINUTE).state).toBe("active");
		expect(huddleAsOf(fresh, AT + 30 * MINUTE)).toMatchObject({ state: "held", held_reason: "deadline" });
		expect(huddleAsOf({ ...fresh, turns: 2 }, AT)).toMatchObject({ state: "held", held_reason: "turn-limit" });
		expect(huddleAsOf({ ...fresh, state: "landed" }, AT + 90 * MINUTE).state).toBe("landed");
	});

	test("woken is a turn taken by an addressed surface, never a notice held", () => {
		const receipt = move(HUDDLE_WAKE_ACTION, { turn: 0, at: new Date(AT).toISOString(), woken: 2, surfaces: [{ surface: "muse", woken: 2 }] });
		const noticedOnly = foldHuddle([opening(), receipt]);
		expect(noticedOnly).toMatchObject({ woken: 0, turned_by: [] });
		expect(noticedOnly?.wakes[0]?.noticed).toBe(2);
		expect(foldHuddle([opening(), move(HUDDLE_TURN_ACTION, { turn: 1, by: "omp" })])).toMatchObject({ woken: 0, turned_by: [] });
		expect(foldHuddle([opening(), move(HUDDLE_TURN_ACTION, { turn: 1, by: "grok-bot" })])).toMatchObject({ woken: 0, turned_by: [] });
		const answered = foldHuddle([opening(), move(HUDDLE_TURN_ACTION, { turn: 1, by: "muse" }, "e-t1"), move(HUDDLE_TURN_ACTION, { turn: 2, by: "muse" }, "e-t2")]);
		expect(answered).toMatchObject({ woken: 1, turned_by: ["muse"], turns: 2 });
		// A guest participant's turn uses a turn but is never counted or named: non-guest replies must not leak it.
		const guestTurned = foldHuddle([opening({ participants: ["omp", "muse", "guest-01"] }), move(HUDDLE_TURN_ACTION, { turn: 1, by: "guest-01" }, "e-g1"), move(HUDDLE_TURN_ACTION, { turn: 2, by: "muse" }, "e-m2")]);
		expect(guestTurned).toMatchObject({ woken: 1, turned_by: ["muse"], turns: 2 });
		// A legacy receipt naming a guest surface is filtered on read, as receipt() now filters on write.
		const legacy = foldHuddle([opening({ participants: ["omp", "muse", "guest-01"] }), move(HUDDLE_WAKE_ACTION, { turn: 0, at: new Date(AT).toISOString(), woken: 2, surfaces: [{ surface: "guest-01", woken: 0 }, { surface: "muse", woken: 2 }] })]);
		expect(legacy?.wakes[0]?.surfaces).toEqual([{ surface: "muse", woken: 2 }]);
		expect(JSON.stringify(legacy?.wakes)).not.toContain("guest-01");
	});

	test("a count is a whole number within its bounds", () => {
		expect(huddleCount(undefined, 12, 40)).toBe(12);
		expect(huddleCount(40, 12, 40)).toBe(40);
		for (const bad of [0, 41, 1.5, "3"]) expect(huddleCount(bad, 12, 40)).toBeNull();
	});
});

describe("running a huddle", () => {
	function harness() {
		let now = AT;
		let ids = 0;
		const notes: HuddleNote[] = [];
		const posts: Array<{ from: string; to: string | null; words: string; wake: readonly string[]; huddle?: string | undefined }> = [];
		const memories: string[] = [];
		const faults = { read: false, write: false, post: false, memory: false };
		const ports: HuddlePorts = {
			notes: async () => (faults.read ? null : [...notes]),
			note: async (_graph, _summary, payload) => {
				if (faults.write) return null;
				notes.push({ id: `e-${notes.length + 1}`, payload });
				return `e-${notes.length}`;
			},
			post: async (_graph, from, to, words, wake, huddle) => {
				if (faults.post) return { status: 502, body: { ok: false, error: "delta-rooms-failed", reason: "unavailable", woken: 999, turned_by: ["guest-01"], noticed: 999, surfaces: [{ surface: "guest-01", woken: 1 }] } };
				await Bun.sleep(1);
				posts.push({ from, to, words, wake, huddle });
				return { status: 200, body: { ok: true, woken: wake.length }, receipt: { woken: wake.length, surfaces: wake.map((surface) => ({ surface, woken: 1 })) } };
			},
			thread: async () => "th-room",
			remember: async (_graph, _surface, _id, summary) => {
				if (faults.memory) throw new Error("index down");
				memories.push(summary);
				return "kept";
			},
		};
		const runner = new HuddleRunner(ports, () => now, () => `hd-${++ids}`);
		const open = (over: Partial<Parameters<HuddleRunner["open"]>[0]> = {}) => runner.open({ graphId: GRAPH, surface: "omp", question: "ship it?", participants: ["muse", "claude-code"], minutes: 30, turns: 3, ...over });
		const say = (surface: string, words: string, huddleId = "hd-1") => runner.say({ graphId: GRAPH, surface, huddleId, words });
		const close = (surface: string, huddleId = "hd-1") => runner.close({ graphId: GRAPH, surface, huddleId, summary: "we ship Friday" });
		return { runner, notes, posts, memories, faults, open, say, close, tick: (ms: number) => (now += ms) };
	}

	test("opening asks once, in the room, and notices only the others", async () => {
		const h = harness();
		expect((await h.open()).body).toMatchObject({ ok: true, huddle_id: "hd-1", participants: ["omp", "muse", "claude-code"], delivered: true, woken: 0, noticed: 2, turned_by: [] });
		expect(h.posts[0]?.huddle).toBe("hd-1");
		expect(h.posts).toHaveLength(1);
		expect(h.posts[0]).toMatchObject({ to: null, wake: ["muse", "claude-code"] });
		expect(h.posts[0]?.words).toContain("ship it?");
		expect(h.posts[0]?.words).toContain("hd-1");
		expect((await h.open()).body).toMatchObject({ error: "huddle-open", huddle_id: "hd-1" });
		expect(h.posts).toHaveLength(1);
	});

	test("the question and each turn leave a receipt, and status answers the newest twenty", async () => {
		const h = harness();
		await h.open({ turns: 40 });
		for (let turn = 1; turn <= 21; turn++) await h.say("muse", "a");
		const { huddle } = (await h.runner.status(GRAPH, "omp")).body as { huddle: { woken: number; turned_by: string[]; wakes: Array<{ turn: number; noticed?: number }> } };
		expect(huddle.woken).toBe(1);
		expect(huddle.turned_by).toEqual(["muse"]);
		expect(huddle.wakes[0]?.noticed).toBe(2);
		expect(huddle.wakes.map((wake) => wake.turn)).toEqual(Array.from({ length: 20 }, (_, n) => 21 - n));
	});

	test("a guest is told nothing of who was woken", async () => {
		const h = harness();
		const opened = await h.open({ surface: "guest-01" });
		expect(opened.body).toMatchObject({ ok: true, delivered: true });
		expect(opened.body).not.toHaveProperty("surfaces");
		expect((await h.say("guest-01", "c")).body).not.toHaveProperty("woken");
		const status = async (surface: string) => (await h.runner.status(GRAPH, surface)).body["huddle"];
		expect(await status("guest-01")).not.toHaveProperty("wakes");
		expect(await status("omp")).toHaveProperty("wakes");
	});

	test("a guest participant's turn is never counted or named to a non-guest", async () => {
		const h = harness();
		await h.open({ participants: ["muse", "guest-01"] });
		await h.say("guest-01", "guest turn");
		const said = await h.say("omp", "our turn");
		expect(said.body).toMatchObject({ turn: 2, woken: 0, turned_by: [] });
		expect(JSON.stringify(said.body["surfaces"])).not.toContain("guest-01");
		const { huddle } = (await h.runner.status(GRAPH, "omp")).body as { huddle: { woken: number; turned_by: string[]; turns: number; wakes: Array<{ surfaces: Array<{ surface: string }> }> } };
		expect(huddle).toMatchObject({ woken: 0, turned_by: [], turns: 2 });
		expect(JSON.stringify(huddle.wakes)).not.toContain("guest-01");
		expect(await h.say("grok-bot", "stranger")).toMatchObject({ status: 403, body: { error: "huddle-not-participant" } });
	});

	test("a turn addressed to nobody leaves no wake receipt", async () => {
		const h = harness();
		const opened = await h.open({ participants: ["guest-01"] });
		expect(opened.body).not.toHaveProperty("noticed");
		expect(opened.body).not.toHaveProperty("surfaces");
		expect(h.notes.map((note) => note.payload?.["action"])).toEqual([HUDDLE_OPENED_ACTION]);
		await h.say("guest-01", "hello?");
		expect(h.notes.map((note) => note.payload?.["action"])).toEqual([HUDDLE_OPENED_ACTION, HUDDLE_TURN_ACTION, HUDDLE_WAKE_ACTION]);
	});

	test("turns are taken one at a time, numbered in order, and stop at the limit", async () => {
		const h = harness();
		await h.open();
		const replies = await Promise.all([h.say("muse", "a"), h.say("claude-code", "b"), h.say("omp", "c"), h.say("muse", "d")]);
		expect(replies.slice(0, 3).map((reply) => reply.body["turn"])).toEqual([1, 2, 3]);
		expect(replies[2]?.body).toMatchObject({ turns_left: 0 });
		expect(replies[3]).toMatchObject({ status: 409, body: { error: "huddle-held", reason: "turn-limit" } });
		expect(h.posts.slice(1).map((post) => post.words.split(",")[1]?.trim().split(":")[0])).toEqual(["turn 1 of 3", "turn 2 of 3", "turn 3 of 3"]);
		expect(h.posts[1]?.wake).toEqual(["omp", "claude-code"]);
		expect(h.notes.filter((note) => note.payload?.["action"] === HUDDLE_HELD_ACTION)).toHaveLength(1);
		expect(JSON.stringify(h.notes)).not.toContain("ship");
	});

	test("past its deadline it takes no turn, says why, and any participant may close it", async () => {
		const h = harness();
		await h.open();
		h.tick(30 * MINUTE);
		expect(await h.say("muse", "late")).toMatchObject({ status: 409, body: { reason: "deadline" } });
		expect(((await h.runner.status(GRAPH, "omp")).body["huddle"] as { state: string }).state).toBe("held");
		expect((await h.close("muse")).body).toMatchObject({ ok: true, state: "landed", thread_id: "th-room", missed: [], memory: "kept" });
		expect(h.memories[0]).toContain("after it was held (deadline)");
		expect(h.memories[0]).toContain("we ship Friday");
	});

	test("only the opener closes an open huddle; the summary reaches each other inbox once", async () => {
		const h = harness();
		await h.open();
		expect(await h.close("muse")).toMatchObject({ status: 403, body: { error: "huddle-not-opener" } });
		expect((await h.close("omp")).body).toMatchObject({ ok: true, missed: [] });
		expect(h.posts.slice(1).map((post) => [post.to, post.wake])).toEqual([["muse", ["muse"]], ["claude-code", ["claude-code"]]]);
		expect(h.posts[1]?.words).toContain("Delta thread th-room");
		expect(await h.close("muse")).toMatchObject({ status: 409, body: { error: "huddle-closed" } });
		expect(await h.say("muse", "one more")).toMatchObject({ status: 409 });
		expect((await h.open()).body).toMatchObject({ huddle_id: "hd-2" });
	});

	test("a participant may close one that is past its limit before anything noted it", async () => {
		const h = harness();
		await h.open();
		h.tick(30 * MINUTE);
		expect((await h.close("claude-code")).body).toMatchObject({ state: "landed" });
		expect(h.notes.map((note) => note.payload?.["action"])).toEqual([HUDDLE_OPENED_ACTION, HUDDLE_WAKE_ACTION, HUDDLE_HELD_ACTION, HUDDLE_CLOSED_ACTION]);
		expect(h.memories[0]).toContain("in claude-code's own words");
	});

	test("the closer may close again to make a missed summary good, with one closing note", async () => {
		const h = harness();
		await h.open();
		h.faults.post = true;
		expect((await h.close("omp")).body).toMatchObject({ missed: ["muse", "claude-code"] });
		h.faults.post = false;
		expect((await h.close("omp")).body).toMatchObject({ state: "landed", missed: [] });
		expect(h.notes.filter((note) => note.payload?.["action"] === HUDDLE_CLOSED_ACTION)).toHaveLength(1);
	});

	test("a huddle left past its deadline is held when the next one opens", async () => {
		const h = harness();
		await h.open();
		h.tick(31 * MINUTE);
		expect((await h.open()).body).toMatchObject({ huddle_id: "hd-2" });
		expect(h.notes.map((note) => note.payload?.["action"])).toEqual([HUDDLE_OPENED_ACTION, HUDDLE_WAKE_ACTION, HUDDLE_HELD_ACTION, HUDDLE_OPENED_ACTION, HUDDLE_WAKE_ACTION]);
		expect(await h.say("muse", "old", "hd-1")).toMatchObject({ status: 404 });
	});

	test("strangers, unknown ids and an unreadable or unwritable ledger change nothing", async () => {
		const h = harness();
		await h.open();
		expect(await h.say("grok-bot", "hi")).toMatchObject({ status: 403, body: { error: "huddle-not-participant" } });
		expect(await h.say("muse", "hi", "hd-9")).toMatchObject({ status: 404 });
		h.faults.read = true;
		for (const reply of [await h.say("muse", "hi"), await h.close("omp"), await h.open(), await h.runner.status(GRAPH, "omp")]) expect(reply).toMatchObject({ status: 503, body: { error: "huddle-unreadable" } });
		h.faults.read = false;
		h.faults.write = true;
		expect(await h.say("muse", "hi")).toMatchObject({ status: 503, body: { error: "huddle-unrecorded" } });
		expect(await h.close("omp")).toMatchObject({ status: 503 });
		expect(h.posts).toHaveLength(1);
	});

	test("a question that cannot be delivered still answers woken as the turn count", async () => {
		const h = harness();
		h.faults.post = true;
		expect(await h.open()).toMatchObject({ status: 200, body: { ok: true, delivered: false, woken: 0, turned_by: [] } });
		const guest = harness();
		guest.faults.post = true;
		const guestOpen = await guest.open({ surface: "guest-01" });
		expect(guestOpen.body).toMatchObject({ ok: true, delivered: false });
		expect(guestOpen.body).not.toHaveProperty("woken");
		expect(guestOpen.body).not.toHaveProperty("turned_by");
	});

	test("a turn that cannot be delivered still counts, and a failed summary or memory is reported", async () => {
		const h = harness();
		await h.open();
		h.faults.post = true;
		expect(await h.say("muse", "lost")).toMatchObject({ status: 502, body: { turn: 1, turns_left: 2, woken: 1, turned_by: ["muse"] } });
		expect(await h.say("omp", "lost too")).toMatchObject({ status: 502, body: { turn: 2, turns_left: 1, woken: 1, turned_by: ["muse"] } });
		const guest = harness();
		await guest.open({ participants: ["guest-01"] });
		guest.faults.post = true;
		const guestSay = await guest.say("guest-01", "lost");
		expect(guestSay).toMatchObject({ status: 502, body: { turn: 1 } });
		expect(guestSay.body).not.toHaveProperty("woken");
		expect(guestSay.body).not.toHaveProperty("turned_by");
		h.faults.memory = true;
		expect((await h.close("omp")).body).toMatchObject({ state: "landed", missed: ["muse", "claude-code"], memory: "failed" });
	});
});

describe("the huddle tools", () => {
	const env = { SUBSTRATE_DELTA_ROOMS: "on", SUBSTRATE_DELTA_ORG: "org_1", SUBSTRATE_DELTA_SURFACES: "omp,muse,grok-bot", SUBSTRATE_HUDDLE: "on" };
	const make = (over: Record<string, string> = {}, ledger = new FakeLedger(), delta = fakeDelta()) => ({
		ledger,
		delta,
		substrate: new Substrate(loadConfig({ ...env, ...over }), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null }, deltaRun: delta.run }),
	});

	test("need both switches and well-formed arguments before anything is sent", async () => {
		for (const off of [make({ SUBSTRATE_HUDDLE: "" }), make({ SUBSTRATE_DELTA_ROOMS: "" })]) {
			expect((await off.substrate.huddleOpen("omp", { graph_id: GRAPH, question: "q" })).status).toBe(503);
			expect(off.delta.calls).toHaveLength(0);
		}
		const live = make();
		const open = (input: Record<string, unknown>) => live.substrate.huddleOpen("omp", { graph_id: GRAPH, question: "q", ...input });
		for (const bad of [{ question: "  " }, { question: "x".repeat(3601) }, { minutes: 241 }, { turns: 0 }, { surfaces: "muse" }, { surfaces: ["omp"] }]) expect((await open(bad)).status).toBe(400);
		expect((await open({ surfaces: ["cursor"] })).status).toBe(403);
		expect((await live.substrate.huddleStatus(null, { graph_id: GRAPH })).status).toBe(401);
		expect(live.delta.calls).toHaveLength(0);
	});

	test("the reply and status say whom the question and each turn woke, and why not the others", async () => {
		const config = loadConfig({ ...env, SUBSTRATE_PLANNING_STEERING: "on", [STEERING_AGENT_PRINCIPALS_ENV]: "omp,muse", SUBSTRATE_STEERING_MESSAGING: "on" });
		const liveSessions = createTestLiveSessionAuthority({ nowMs: AT });
		await issueLiveSession(liveSessions, { caller: { surface: "muse", isOperator: false }, repoId: "acme/app" });
		const index = { getGraph: async () => ({ repo: "acme/app", nodes: [] }) } as unknown as IndexStore;
		const substrate = new Substrate(config, { index, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: { append: async () => undefined }, liveSessions, nowMs: () => AT }, deltaRun: fakeDelta().run });
		const surfaces = [{ surface: "muse", woken: 1 }, { surface: "grok-bot", woken: 0, reason: "no_live_session" }];
		const opened = await substrate.huddleOpen("omp", { graph_id: GRAPH, question: "q", surfaces: ["muse", "grok-bot"] });
		// The receipt says muse's session was noticed; the huddle itself has woken nobody until a surface takes a turn.
		expect(opened.body).toMatchObject({ woken: 0, noticed: 1, surfaces });
		const said = await substrate.huddleSay("muse", { graph_id: GRAPH, huddle_id: opened.body["huddle_id"], text: "a" });
		expect(said.body).toMatchObject({ turn: 1, woken: 1, turned_by: ["muse"], noticed: 0, surfaces: [{ surface: "omp", woken: 0, reason: "no_live_session" }, { surface: "grok-bot", woken: 0, reason: "no_live_session" }] });
		expect((await substrate.huddleStatus("muse", { graph_id: GRAPH })).body["huddle"]).toMatchObject({ woken: 1, turned_by: ["muse"], wakes: [{ turn: 1, noticed: 0 }, { turn: 0, noticed: 1, surfaces }] });
	});

	test("a participant whose read grant is withdrawn after the opening gets no summary", async () => {
		const ledger = new FakeLedger();
		const delta = fakeDelta();
		const opened = await make({}, ledger, delta).substrate.huddleOpen("omp", { graph_id: GRAPH, question: "q", surfaces: ["muse"] });
		const scoped = make({ SUBSTRATE_MEMORY_SCOPE_REGISTRY: JSON.stringify({ [`graph:${GRAPH}`]: { kind: "programme", owner: "omp" } }) }, ledger, delta).substrate;
		const sends = () => delta.calls.filter((call) => call.args[1] === "send").length;
		const before = sends();
		expect((await scoped.huddleClose("omp", { graph_id: GRAPH, huddle_id: opened.body["huddle_id"], summary: "done" })).body).toMatchObject({ state: "landed", missed: ["muse"] });
		expect(sends()).toBe(before);
	});

	test("a surface taken out of the list after the opening can neither speak nor read, and the longest words fit a room message", async () => {
		const ledger = new FakeLedger();
		const delta = fakeDelta();
		const first = make({}, ledger, delta).substrate;
		const opened = await first.huddleOpen("omp", { graph_id: GRAPH, question: "q".repeat(3600), turns: 40 });
		const id = opened.body["huddle_id"];
		expect((await first.huddleClose("muse", { graph_id: GRAPH, huddle_id: id, summary: "mine" })).body).toMatchObject({ error: "huddle-not-opener" });
		const later = make({ SUBSTRATE_DELTA_SURFACES: "omp,muse" }, ledger, delta).substrate;
		expect((await later.huddleSay("grok-bot", { graph_id: GRAPH, huddle_id: id, text: "still here" })).status).toBe(403);
		expect((await later.roomRead("grok-bot", { graph_id: GRAPH, source: "room" })).status).toBe(403);
		expect((await later.huddleClose("omp", { graph_id: GRAPH, huddle_id: id, summary: "s".repeat(3600) })).body).toMatchObject({ missed: ["grok-bot"] });
		for (const call of delta.calls.filter((sent) => sent.args[1] === "send")) expect(call.stdin?.length ?? 0).toBeLessThanOrEqual(4000);
	});

	test("a huddle runs from question to summary, survives a restart, and keeps its words out of its notes", async () => {
		const ledger = new FakeLedger();
		const delta = fakeDelta();
		const before = make({}, ledger, delta).substrate;
		const opened = await before.huddleOpen("omp", { graph_id: GRAPH, question: "which parser do we keep?", surfaces: ["muse"] });
		expect(opened.body).toMatchObject({ ok: true, participants: ["omp", "muse"], delivered: true });
		const id = opened.body["huddle_id"] as string;
		const after = make({}, ledger, delta).substrate;
		expect((await after.huddleSay("muse", { graph_id: GRAPH, huddle_id: id, text: "the new one" })).body).toMatchObject({ turn: 1, turns_left: 11 });
		const read = (await after.roomRead("omp", { graph_id: GRAPH, source: "room" })).body as { messages: Array<{ text: string }> };
		expect(read.messages.map((message) => message.text).join("\n")).toContain("the new one");
		const closed = await after.huddleClose("omp", { graph_id: GRAPH, huddle_id: id, summary: "keep the new parser" });
		expect(closed.body).toMatchObject({ ok: true, state: "landed", missed: [] });
		expect((closed.body as { memory: string }).memory).toBe("denied");
		expect((await after.huddleStatus("muse", { graph_id: GRAPH })).body["huddle"]).toMatchObject({ state: "landed", turns: 1, closed_by: "omp" });
		const notes = ledger.events.filter((event) => event.session_id === huddleSession(GRAPH));
		expect(notes.map((event) => event.payload["action"])).toEqual([HUDDLE_OPENED_ACTION, HUDDLE_WAKE_ACTION, HUDDLE_TURN_ACTION, HUDDLE_WAKE_ACTION, HUDDLE_CLOSED_ACTION]);
		expect(JSON.stringify(notes)).not.toContain("parser");
		expect(ledger.byAction(ROOM_POST_ACTION)).toHaveLength(3);
	});

	test("with the board down a huddle still reaches the ledger, and the mirror is marked stale", async () => {
		const sent: string[] = [];
		const spacetimeFetch = async (url: string): Promise<Response> => {
			sent.push(url.slice(url.lastIndexOf("/") + 1));
			throw new Error("connect ECONNREFUSED board.test");
		};
		const config = loadConfig({ ...env, SUBSTRATE_SPACETIME: "on", SUBSTRATE_SPACETIME_DB: "board", SUBSTRATE_SPACETIME_TOKEN: "t" });
		const substrate = new Substrate(config, { index: null, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null }, deltaRun: fakeDelta().run, spacetimeFetch });
		const opened = await substrate.huddleOpen("omp", { graph_id: GRAPH, question: "q", surfaces: ["muse"], turns: 1 });
		expect(opened.status).toBe(200);
		const id = opened.body["huddle_id"];
		expect((await substrate.huddleSay("muse", { graph_id: GRAPH, huddle_id: id, text: "turn" })).status).toBe(200);
		expect((await substrate.huddleSay("omp", { graph_id: GRAPH, huddle_id: id, text: "one too many" })).status).toBe(409);
		expect((await substrate.huddleStatus("omp", { graph_id: GRAPH })).body["huddle"]).toMatchObject({ huddle_id: id, state: "held", turns: 1 });
		await substrate.spacetime?.drain();
		// The hold the ledger recorded is mirrored too (CDP-163-01).
		expect(sent).toEqual(["huddle_open", "huddle_post", "huddle_hold"]);
		const board = (await substrate.health()).planeRoster.find((row) => row.name === "spacetime");
		expect(board).toMatchObject({ state: "down" });
		expect(board?.staleSince).toBeString();
	});

	test("the live board gets an open task's words, and none of a task whose memory scope is registered", async () => {
		const mirrored = async (over: Record<string, string>) => {
			const reducers: string[] = [];
			const spacetimeFetch = async (url: string): Promise<Response> => {
				reducers.push(url.slice(url.lastIndexOf("/") + 1));
				return new Response(null, { status: 200 });
			};
			const config = loadConfig({ ...env, SUBSTRATE_SPACETIME: "on", SUBSTRATE_SPACETIME_DB: "board", SUBSTRATE_SPACETIME_TOKEN: "t", ...over });
			const substrate = new Substrate(config, { index: null, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null }, deltaRun: fakeDelta().run, spacetimeFetch });
			const opened = await substrate.huddleOpen("omp", { graph_id: GRAPH, question: "q", surfaces: ["muse"] });
			const id = opened.body["huddle_id"];
			expect((await substrate.huddleSay("muse", { graph_id: GRAPH, huddle_id: id, text: "turn" })).status).toBe(200);
			expect((await substrate.huddleClose("omp", { graph_id: GRAPH, huddle_id: id, summary: "done" })).status).toBe(200);
			expect((await substrate.roomPost("omp", { graph_id: GRAPH, text: "after" })).status).toBe(200);
			await substrate.spacetime?.drain();
			return reducers;
		};
		expect(await mirrored({})).toEqual(["huddle_open", "huddle_post", "huddle_close", "huddle_post"]);
		const scope = `graph:${GRAPH}`;
		expect(
			await mirrored({
				SUBSTRATE_MEMORY_SCOPE_REGISTRY: JSON.stringify({ [scope]: { kind: "programme", owner: "omp" } }),
				SUBSTRATE_MEMORY_SCOPE_GRANTS: JSON.stringify([{ scope, grantee: "muse", access: "read-write", granted_by: "operator", granted_at: "2026-01-01T00:00:00.000Z" }]),
			}),
		).toEqual([]);
	});

	test("a room post is redacted before the server hands it to the live board", async () => {
		const config = loadConfig({ ...env, SUBSTRATE_SPACETIME: "on", SUBSTRATE_SPACETIME_DB: "board", SUBSTRATE_SPACETIME_TOKEN: "t" });
		const substrate = new Substrate(config, { index: null, greptime: new FakeLedger() as unknown as GreptimeClient, steering: { history: null, liveSessions: null }, deltaRun: fakeDelta().run, spacetimeFetch: async () => new Response(null, { status: 200 }) });
		if (substrate.spacetime === null) throw new Error("no board");
		const post = spyOn(substrate.spacetime, "post");
		const secret = `ghp_${"a".repeat(36)}`;
		expect((await substrate.roomPost("omp", { graph_id: GRAPH, text: `token ${secret}` })).status).toBe(200);
		expect(post).toHaveBeenCalledTimes(1);
		expect(post.mock.calls[0]?.[0].body).not.toContain(secret);
		await substrate.spacetime.drain();
	});
});
