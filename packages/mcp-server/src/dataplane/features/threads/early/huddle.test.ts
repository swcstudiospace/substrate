import { describe, expect, test } from "bun:test";
import { HUDDLE_CLOSED_ACTION, HUDDLE_HELD_ACTION } from "../../../../huddle.ts";
import type { Substrate } from "../../../../service.ts";
import type { SubstrateEvent } from "../../../../types.ts";
import { testHarness } from "../../../engine/testing.ts";
import { attendanceModule } from "./attendance.ts";
import { codex, cursor, GRAPH, huddleService, omp, operator, testClock, testConfig } from "./fixtures.ts";
import { orderedHuddleModule } from "./huddle-order.ts";
import { huddleTimerModule } from "./huddle-timers.ts";
import { lineageModule } from "./lineage.ts";
import { positionModule } from "./positions.ts";

function setup() {
	const clock = testClock();
	const ledger: SubstrateEvent[] = [];
	const service = huddleService(ledger, clock.now);
	const posts: string[] = [];
	const sessions: Array<{ session_id: string; surface: string; updated_at: string }> = [];
	const down = { say: false, close: false };
	const unavailable = { status: 503, body: { error: "delta-unavailable" } };
	const substrate = {
		...service.substrate,
		huddleSay: async (surface, input) => (down.say ? unavailable : service.substrate.huddleSay(surface, input)),
		huddleClose: async (surface, input) => (down.close ? unavailable : service.substrate.huddleClose(surface, input)),
		roomPost: async (_surface, input) => {
			posts.push(String(input.to));
			return { status: 200, body: { ok: true } };
		},
		getGraph: (async () => ({ repo: "acme/widgets", status: "active" })) as unknown as Substrate["getGraph"],
		listLiveSessions: (async () => ({ sessions, truncated: false })) as unknown as Substrate["listLiveSessions"],
	} satisfies Partial<Substrate>;
	const harness = testHarness([huddleTimerModule, orderedHuddleModule, positionModule, attendanceModule, lineageModule], { now: clock.now, config: testConfig(), ledger, substrate });
	/** Delivers every stored huddle note to the observers, oldest first. */
	const observe = async () => {
		for (const event of [...ledger].reverse()) await harness.observe(event);
	};
	return { clock, ledger, service, harness, observe, posts, sessions, down };
}

const actions = (ledger: readonly SubstrateEvent[]) => [...ledger].reverse().map((event) => event.payload["action"]);

describe("CF-THREADS-06", () => {
	test("Given a deadline passes with no calls, then the huddle reads held and participants get one notice.", async () => {
		const { clock, service, harness, observe, posts } = setup();
		await service.open();
		await observe();
		clock.advance(31 * 60_000);
		await harness.sweep();
		await harness.sweep();
		const status = await service.runner.status(GRAPH, "omp");
		expect((status.body["huddle"] as { state: string }).state).toBe("held");
		expect(posts.sort()).toEqual(["codex", "cursor", "omp"]);
		expect(service.sent).toHaveLength(1);
	});

	test("Given close and timer race, then exactly one of landed or held is recorded first and no held follows landed.", async () => {
		const { clock, ledger, service, harness, observe } = setup();
		const id = await service.open();
		await observe();
		clock.advance(31 * 60_000);
		await Promise.all([service.runner.close({ graphId: GRAPH, surface: "omp", huddleId: id, summary: "done" }), harness.sweep()]);
		const order = actions(ledger);
		expect(order).toContain(HUDDLE_CLOSED_ACTION);
		expect(order.slice(order.indexOf(HUDDLE_CLOSED_ACTION))).not.toContain(HUDDLE_HELD_ACTION);
	});
});

describe("CF-THREADS-07", () => {
	test("Given one remaining turn and two concurrent says on two instances, then one succeeds and one gets turn-limit.", async () => {
		const { service, harness } = setup();
		const id = await service.open("omp", ["codex", "cursor"], 1);
		await harness.create(omp, "CF-THREADS-07", { graph_id: GRAPH, huddle_id: id });
		const say = (actor: typeof codex, text: string) => harness.features.act("CF-THREADS-07", id, "say", { epoch: 0, text, by: actor.surface });
		const results = await Promise.all([say(codex, "mine"), say(cursor, "no, mine")]);
		expect(results.filter((result) => result.ok)).toHaveLength(1);
		// A lost compare-and-swap is retried, as a caller does on a conflict.
		const loser = results[0]?.ok ? await say(cursor, "no, mine") : await say(codex, "mine");
		expect(!loser.ok && loser.error).toContain("turn-limit");
		expect(service.sent).toHaveLength(2);
	});

	test("a say retried with identical input counts and sends the turn once", async () => {
		const { service, harness } = setup();
		const id = await service.open();
		await harness.create(omp, "CF-THREADS-07", { graph_id: GRAPH, huddle_id: id });
		const say = () => harness.features.act("CF-THREADS-07", id, "say", { epoch: 0, text: "one", by: "codex" });
		expect(await say()).toMatchObject({ ok: true, replayed: false });
		const sent = service.sent.length;
		expect(await say()).toMatchObject({ ok: true, replayed: true, record: { data: { turns: 1, epoch: 1 } } });
		expect(service.sent).toHaveLength(sent);
	});

	test("Given a stale epoch, then the move is rejected and can be retried on fresh state.", async () => {
		const { service, harness } = setup();
		const id = await service.open();
		await harness.create(omp, "CF-THREADS-07", { graph_id: GRAPH, huddle_id: id });
		await harness.features.act("CF-THREADS-07", id, "say", { epoch: 0, text: "one", by: "codex" });
		const stale = await harness.features.act("CF-THREADS-07", id, "say", { epoch: 0, text: "two", by: "cursor" });
		expect(!stale.ok && stale.error).toContain("stale-epoch");
		const fresh = await harness.features.act("CF-THREADS-07", id, "say", { epoch: 1, text: "two", by: "cursor" });
		expect(fresh.ok).toBe(true);
	});

	test("a turn the service never noted is given back, and a surface cannot take one past the send", async () => {
		const { service, harness, down } = setup();
		const id = await service.open();
		await harness.create(omp, "CF-THREADS-07", { graph_id: GRAPH, huddle_id: id });
		const input = { epoch: 0, text: "one", by: "codex" };
		expect((await harness.act(codex, "CF-THREADS-07", id, "say", input)).ok).toBe(false);
		down.say = true;
		await harness.features.act("CF-THREADS-07", id, "say", input);
		expect((await harness.features.get("CF-THREADS-07", id))?.data).toMatchObject({ turns: 0, epoch: 0 });
	});

	test("a close that is not delivered leaves the huddle open and is reported", async () => {
		const { service, harness, down } = setup();
		const id = await service.open();
		await harness.create(omp, "CF-THREADS-07", { graph_id: GRAPH, huddle_id: id });
		down.close = true;
		const closed = await harness.act(omp, "CF-THREADS-07", id, "close", { summary: "done" });
		expect(closed).toMatchObject({ ok: false, code: "dataplane.refused" });
		expect((await harness.features.get("CF-THREADS-07", id))?.state).toBe("active");
	});
});

async function landedWithTurns() {
	const setupResult = setup();
	const { service, harness } = setupResult;
	const id = await service.open();
	for (const surface of ["codex", "cursor"]) await service.runner.say({ graphId: GRAPH, surface, huddleId: id, words: "view" });
	const close = async (summary: string) => {
		await service.runner.close({ graphId: GRAPH, surface: "omp", huddleId: id, summary });
		const made = await harness.create(omp, "CF-THREADS-08", { graph_id: GRAPH, huddle_id: id, summary });
		if (!made.ok) throw new Error(made.error);
		return (made.record.data as { summaryCommitment: string }).summaryCommitment;
	};
	return { ...setupResult, id, close };
}

describe("CF-THREADS-08", () => {
	test("Given one dissent, when the summary is recalled, then it is marked contested and names the surface.", async () => {
		const { harness, id, close } = await landedWithTurns();
		const commitment = await close("we go left");
		const position = { graph_id: GRAPH, huddle_id: id, summary_commitment: commitment };
		await harness.create(codex, "CF-THREADS-08", { ...position, stance: "endorse" });
		await harness.create(cursor, "CF-THREADS-08", { ...position, stance: "dissent" });
		const recalled = await harness.query(omp, "CF-THREADS-08", "recall", { graph_id: GRAPH, huddle_id: id });
		expect(recalled.ok && recalled.result).toMatchObject({ state: "contested", dissenters: ["cursor"] });
	});

	test("Given a position against an earlier summary text, then it is refused as stale.", async () => {
		const { harness, id, close } = await landedWithTurns();
		const earlier = await close("we go left");
		await close("we go right");
		const stale = await harness.create(codex, "CF-THREADS-08", { graph_id: GRAPH, huddle_id: id, summary_commitment: earlier, stance: "endorse" });
		expect(!stale.ok && stale.error).toContain("stale");
	});
});

describe("CF-THREADS-09", () => {
	test("Given a participant's session starts after the opening, then it is noticed once.", async () => {
		const { clock, service, harness, observe, posts, sessions } = setup();
		const id = await service.open();
		await observe();
		expect((await harness.features.get("CF-THREADS-09", `${id}|codex`))?.state).toBe("invited");
		clock.advance(60_000);
		sessions.push({ session_id: "s-1", surface: "codex", updated_at: clock.now().toISOString() });
		await harness.sweep();
		await harness.sweep();
		expect((await harness.features.get("CF-THREADS-09", `${id}|codex`))?.state).toBe("noticed");
		expect(posts).toEqual(["codex"]);
	});

	test("Given a guest participant, then it is never counted or named.", async () => {
		const { service, harness, observe } = setup();
		const id = await service.open("omp", ["codex", "guest-01"]);
		await observe();
		const refused = await harness.features.create("CF-THREADS-09", { graph_id: GRAPH, huddle_id: id, surface: "guest-01" });
		expect(refused.ok).toBe(false);
		const read = await harness.query(omp, "CF-THREADS-09", "attendance", { graph_id: GRAPH, huddle_id: id });
		expect(read.ok && JSON.stringify(read.result)).not.toContain("guest");
		expect(read.ok && (read.result as { attendance: unknown[] }).attendance).toHaveLength(1);
	});
});

describe("CF-THREADS-10", () => {
	test("Given a held huddle, when two participants reopen it at once, then one successor exists.", async () => {
		const { clock, ledger, service, harness } = setup();
		const id = await service.open();
		clock.advance(31 * 60_000);
		await harness.create(omp, "CF-THREADS-10", { graph_id: GRAPH, huddle_id: id });
		const results = await Promise.all([codex, cursor].map((actor) => harness.act(actor, "CF-THREADS-10", id, "reopen", { question: "still which way?" })));
		expect(results.filter((result) => result.ok)).toHaveLength(1);
		expect(actions(ledger).filter((moved) => moved === "huddle.opened")).toHaveLength(2);
	});

	test("Given a chain of three holds, then a further reopen requires an operator.", async () => {
		const { clock, service, harness, observe } = setup();
		let id = await service.open();
		for (let hold = 1; hold <= 3; hold += 1) {
			clock.advance(31 * 60_000);
			// The next call on a due huddle holds it.
			await service.runner.say({ graphId: GRAPH, surface: "codex", huddleId: id, words: "late" });
			await observe();
			if (hold === 3) break;
			const reopened = await harness.act(codex, "CF-THREADS-10", id, "reopen", { question: `round ${hold + 1}` });
			if (!reopened.ok) throw new Error(reopened.error);
			id = (reopened.record.data as { huddleId: string }).huddleId;
		}
		const refused = await harness.act(codex, "CF-THREADS-10", id, "reopen", { question: "once more" });
		expect(!refused.ok && refused.error).toContain("operator");
		expect((await harness.act(operator, "CF-THREADS-10", id, "reopen", { question: "once more" })).ok).toBe(true);
	});
});
