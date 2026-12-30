import { describe, expect, test } from "bun:test";
import { episodeModule, goldenModule, EPISODE, GOLDEN } from "./golden.ts";
import { checkpointModule, mixModule, promotedMix, CHECKPOINT, MIN_JUDGED_RECALLS, MIX } from "./mix.ts";
import { servedModule, SERVED } from "./served.ts";
import { claude, cursor, fakeIndex, operator, rig, serve, server, surface } from "./testkit.ts";

const only = (source: string) => ({ hindsight: 0, lightrag: 0, anda: 0, databend: 0, greptime: 0, [source]: 1 });
const WINDOW = { windowStart: "2026-01-01T00:00:00.000Z", windowEnd: "2027-01-01T00:00:00.000Z" };

async function setup() {
	const golden = { hits: ["h1", "h2", "h3"] };
	const rigged = rig([servedModule, goldenModule, episodeModule, mixModule], {
		index: fakeIndex([]),
		recordRecallFeedback: async () => ({ ok: true, stored: true }),
		goldenTopIds: async () => golden.hits,
	});
	for (let n = 0; n < MIN_JUDGED_RECALLS; n += 1) {
		const items = [1, 2, 3].flatMap((rank) => [{ key: `l${rank}`, ranks: { lightrag: rank } }, { key: `h${rank}`, ranks: { hindsight: rank } }]);
		await serve(rigged.h, `r${n}`, "claude-code", items, { intent: "doc" });
		for (const item of items) await rigged.h.act(claude, SERVED, `r${n}`, "judge", { itemKey: item.key, outcome: item.key.startsWith("h") ? "helpful" : "ignored" });
	}
	return { ...rigged, golden };
}

async function evaluated(h: Awaited<ReturnType<typeof setup>>["h"], weights: Record<string, number>): Promise<string> {
	const made = await h.create(claude, MIX, { intent: "doc", weights, ...WINDOW });
	if (!made.ok) throw new Error(made.error);
	const reply = await h.act(claude, MIX, made.record.key, "evaluate", {});
	if (!reply.ok) throw new Error(reply.error);
	return made.record.key;
}

describe("CF-RECALL-04", () => {
	test("Given a candidate with a higher hit rate over enough judged recalls, when a peer promotes it, then the next routed search for that intent uses it.", async () => {
		const { h } = await setup();
		const key = await evaluated(h, only("hindsight"));
		expect(await promotedMix(h.features, "doc")).toBeNull();
		expect((await h.act(cursor, MIX, key, "promote", {})).ok).toBe(true);
		expect(await promotedMix(h.features, "doc")).toEqual(only("hindsight") as never);
	});

	test("Given two candidates for one intent are promoted at once, when both commit, then one holds and the other is refused with a conflict.", async () => {
		const { h } = await setup();
		const first = await evaluated(h, only("hindsight"));
		const second = await evaluated(h, { ...only("hindsight"), anda: 0.1 });
		const replies = await Promise.all([first, second].map((key) => h.act(cursor, MIX, key, "promote", {})));
		expect(replies.filter((reply) => reply.ok)).toHaveLength(1);
		expect(replies.find((reply) => !reply.ok)).toMatchObject({ error: expect.stringContaining("conflict") });
	});

	test("Given a regression after promotion, when the sweep runs, then the previous mix is restored.", async () => {
		const { h, time, golden } = await setup();
		const key = await evaluated(h, only("hindsight"));
		await h.act(cursor, MIX, key, "promote", {});
		time.advance(1000);
		const made = await h.create(claude, GOLDEN, { query: "how to rotate the key", intent: "doc", recallIds: ["r0"] });
		if (!made.ok) throw new Error(made.error);
		expect((await h.act(cursor, GOLDEN, made.record.key, "approve", {})).ok).toBe(true);
		golden.hits = [];
		await h.features.create(EPISODE, { questionId: made.record.key, plane: "hindsight", missingIds: ["h1"], runId: "run-1" });
		await h.sweep();
		expect(await promotedMix(h.features, "doc")).toBeNull();
	});
});

describe("CF-RECALL-05", () => {
	function weights() {
		const state = { arms: [{ source: "hindsight", alpha: 3, beta: 1 }], verdicts: [] as { writer: string; source: string; outcome: string; at: string }[] };
		const rigged = rig([checkpointModule], {
			index: fakeIndex([], { readBanditArms: async () => state.arms }),
			recallVerdictsSince: async (_intent: string, since: string) => state.verdicts.filter((verdict) => verdict.at > since),
			recallVerdictHighWater: async () => state.verdicts.map((verdict) => verdict.at).sort().at(-1) ?? null,
			readRecallArms: async () => state.arms,
			writeRecallArms: async (_intent: string, arms: typeof state.arms) => {
				state.arms = [...arms];
				return true;
			},
		});
		return { ...rigged, state };
	}
	const verdict = (writer: string, outcome: string, at: string) => ({ writer, source: "hindsight", outcome, at });
	const water = "2026-02-01T00:00:00.000Z";

	async function captured(rigged: ReturnType<typeof weights>): Promise<string> {
		rigged.state.verdicts.push(verdict("cursor", "helpful", water));
		const made = await rigged.h.create(server, CHECKPOINT, { intent: "doc", highWater: water });
		if (!made.ok) throw new Error(made.error);
		return made.record.key;
	}
	const hindsight = (arms: { source: string; alpha: number; beta: number }[]) => arms.find((arm) => arm.source === "hindsight");

	test("Given one writer's verdicts skewed an intent, when reverted with that writer excluded, then the arms equal the checkpoint plus every other writer's later verdicts.", async () => {
		const rigged = weights();
		const key = await captured(rigged);
		rigged.state.verdicts.push(verdict("hermes", "ignored", "2026-02-02T00:00:00.000Z"), verdict("cursor", "helpful", "2026-02-03T00:00:00.000Z"));
		rigged.state.arms = [{ source: "hindsight", alpha: 4, beta: 90 }];
		await rigged.h.act(operator, CHECKPOINT, key, "revert", { excludedWriters: ["hermes"], reason: "hostile" });
		expect((await rigged.h.features.get(CHECKPOINT, key))?.state).toBe("applied");
		expect(hindsight(rigged.state.arms)).toEqual({ source: "hindsight", alpha: 4, beta: 1 });
		expect((await rigged.h.act(surface("cursor"), CHECKPOINT, key, "revert", { excludedWriters: [], reason: "x" })).ok).toBe(false);
	});

	test("Given a verdict lands during a revert, when the revert applies, then that verdict is counted exactly once.", async () => {
		const rigged = weights();
		const key = await captured(rigged);
		// The verdict writer holds the weights lock, as CF-RECALL-01 does.
		const landing = rigged.h.lock("recall-weights:doc", async () => {
			rigged.state.verdicts.push(verdict("hermes", "helpful", "2026-02-02T00:00:00.000Z"));
			rigged.state.arms = [{ source: "hindsight", alpha: 4, beta: 1 }];
		});
		await Promise.all([landing, rigged.h.act(operator, CHECKPOINT, key, "revert", { excludedWriters: [], reason: "bad run" })]);
		expect(hindsight(rigged.state.arms)).toEqual({ source: "hindsight", alpha: 4, beta: 1 });
	});
});
