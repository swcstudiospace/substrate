import { createHash } from "node:crypto";
import { describe, expect, test } from "bun:test";
import type { NexusPort, ReviseInput } from "./port.ts";
import {
	applyRollbackPlan,
	canReadSpace,
	canWriteSpace,
	laneClaimRecall,
	laneOutcomeObserve,
	nexusMetricRows,
	planRollbackSupersessions,
	playbookProcedure,
	selfTestReencodeQueue,
	visibleSpaces,
	type NexusCounters,
	type RollbackPlan,
} from "./session-cognition.ts";

const CHECKPOINT = Date.UTC(2024, 0, 2, 3, 4, 5);
const CHECKPOINT_ISO = "2024-01-02T03:04:05.000Z";
const SUFFIX = ` [superseded by rollback to ${CHECKPOINT_ISO}]`;
const SPACE = "sub-swarm";

function fakeNexus(revise: NexusPort["revise"]): NexusPort {
	const notConfigured = async () => ({ ok: false, reason: "not-configured" }) as const;
	return {
		configured: true,
		health: notConfigured,
		executeKip: notConfigured,
		observe: notConfigured,
		recall: notConfigured,
		revise,
		forget: notConfigured,
		probe: notConfigured,
		attention: notConfigured,
		maintain: notConfigured,
		exportDigest: notConfigured,
		exactRead: notConfigured,
	};
}

describe("planRollbackSupersessions (F16)", () => {
	test("keeps assertions formed at or before the checkpoint and supersedes later ones, in formation order", () => {
		const plan = planRollbackSupersessions(
			[
				{ assertionId: "late", formedAtMs: CHECKPOINT + 5_000, text: "formed last" },
				{ assertionId: "boundary", formedAtMs: CHECKPOINT, text: "at the checkpoint" },
				{ assertionId: "early", formedAtMs: CHECKPOINT - 100, text: "before" },
				{ assertionId: "just-after", formedAtMs: CHECKPOINT + 1, text: "one ms after" },
			],
			CHECKPOINT,
		);
		expect(plan.checkpointAtMs).toBe(CHECKPOINT);
		expect(plan.kept).toEqual(["early", "boundary"]);
		expect(plan.supersede).toEqual([
			{ assertionId: "just-after", text: `one ms after${SUFFIX}` },
			{ assertionId: "late", text: `formed last${SUFFIX}` },
		]);
	});

	test("never plans a deletion and never marks an already-superseded assertion twice", () => {
		const plan = planRollbackSupersessions(
			[{ assertionId: "a1", formedAtMs: CHECKPOINT + 10, text: `already marked${SUFFIX}` }],
			CHECKPOINT,
		);
		expect(plan.supersede).toEqual([]);
		expect(plan.kept).toEqual(["a1"]);
	});

	test("skips malformed entries and keeps the earliest formation of a duplicate id", () => {
		const plan = planRollbackSupersessions(
			[
				{ assertionId: "dup", formedAtMs: CHECKPOINT + 50, text: "later copy" },
				{ assertionId: "", formedAtMs: CHECKPOINT + 60, text: "no id" },
				{ assertionId: "dup", formedAtMs: CHECKPOINT - 50, text: "earlier copy" },
				{ assertionId: "bad-time", formedAtMs: Number.NaN, text: "no time" },
				{ assertionId: "bad-text", formedAtMs: CHECKPOINT + 70, text: 42 as unknown as string },
			],
			CHECKPOINT,
		);
		expect(plan.kept).toEqual(["dup"]);
		expect(plan.supersede).toEqual([]);
	});

	test("a checkpoint that names no instant supersedes nothing", () => {
		const plan = planRollbackSupersessions(
			[{ assertionId: "a1", formedAtMs: CHECKPOINT + 1, text: "kept anyway" }],
			Number.NaN,
		);
		expect(plan.supersede).toEqual([]);
		expect(plan.kept).toEqual(["a1"]);
	});

	test("empty input plans empty", () => {
		expect(planRollbackSupersessions([], CHECKPOINT)).toEqual({
			checkpointAtMs: CHECKPOINT,
			supersede: [],
			kept: [],
		});
	});
});

describe("applyRollbackPlan (F16)", () => {
	const plan: RollbackPlan = {
		checkpointAtMs: CHECKPOINT,
		supersede: [
			{ assertionId: "ok-1", text: `one${SUFFIX}` },
			{ assertionId: "refused", text: `two${SUFFIX}` },
			{ assertionId: "throws", text: `three${SUFFIX}` },
			{ assertionId: "not-revised", text: `four${SUFFIX}` },
			{ assertionId: "ok-2", text: `five${SUFFIX}` },
		],
		kept: ["boundary"],
	};

	test("revises sequentially with rollback keys and lists every failure as pending, never throwing", async () => {
		const calls: ReviseInput[] = [];
		const port = fakeNexus(async (input) => {
			calls.push(input);
			if (input.assertionId === "refused") return { ok: false, reason: "unavailable" };
			if (input.assertionId === "throws") throw new Error("plane down");
			if (input.assertionId === "not-revised") return { ok: true, value: { revised: false } };
			return { ok: true, value: { revised: true } };
		});
		const result = await applyRollbackPlan(port, SPACE, plan);
		expect(calls.map((call) => call.assertionId)).toEqual(["ok-1", "refused", "throws", "not-revised", "ok-2"]);
		expect(calls[0]).toEqual({
			space: SPACE,
			assertionId: "ok-1",
			text: `one${SUFFIX}`,
			idempotencyKey: `rollback:ok-1:${CHECKPOINT}`,
		});
		expect(calls.every((call) => call.space === SPACE)).toBe(true);
		expect(result.applied).toEqual(["ok-1", "ok-2"]);
		expect(result.pending).toEqual(["refused", "throws", "not-revised"]);
		expect(result.results).toEqual([
			{ assertionId: "ok-1", ok: true, revised: true },
			{ assertionId: "refused", ok: false, reason: "unavailable" },
			{ assertionId: "throws", ok: false, reason: "unavailable" },
			{ assertionId: "not-revised", ok: false, revised: false },
			{ assertionId: "ok-2", ok: true, revised: true },
		]);
	});

	test("an empty space sends nothing and leaves every item pending", async () => {
		let calls = 0;
		const port = fakeNexus(async () => {
			calls += 1;
			return { ok: true, value: { revised: true } };
		});
		const result = await applyRollbackPlan(port, "  ", plan);
		expect(calls).toBe(0);
		expect(result.applied).toEqual([]);
		expect(result.pending).toEqual(["ok-1", "refused", "throws", "not-revised", "ok-2"]);
		expect(result.results.every((item) => item.reason === "space-refused")).toBe(true);
	});

	test("an empty plan makes no calls", async () => {
		let calls = 0;
		const port = fakeNexus(async () => {
			calls += 1;
			return { ok: true, value: { revised: true } };
		});
		const result = await applyRollbackPlan(port, SPACE, { checkpointAtMs: CHECKPOINT, supersede: [], kept: [] });
		expect(calls).toBe(0);
		expect(result).toEqual({ applied: [], pending: [], results: [] });
	});
});

describe("shared-space policy (F17)", () => {
	test("own space is readable and writable without the shared flag", () => {
		expect(canReadSpace("swarm", "sub-swarm", { sharedFlag: false })).toEqual({ allowed: true });
		expect(canWriteSpace("swarm", "sub-swarm", { sharedFlag: false })).toEqual({ allowed: true });
	});

	test("the shared space needs the flag for both read and write", () => {
		expect(canReadSpace("swarm", "sub-shared", { sharedFlag: true })).toEqual({ allowed: true });
		expect(canWriteSpace("swarm", "sub-shared", { sharedFlag: true })).toEqual({ allowed: true });
		expect(canReadSpace("swarm", "sub-shared", { sharedFlag: false })).toEqual({
			allowed: false,
			reason: "shared-not-enabled",
		});
		expect(canWriteSpace("swarm", "sub-shared", { sharedFlag: false })).toEqual({
			allowed: false,
			reason: "shared-not-enabled",
		});
	});

	test("another surface's space is foreign even with the flag", () => {
		expect(canReadSpace("swarm", "sub-memory-search", { sharedFlag: true })).toEqual({
			allowed: false,
			reason: "foreign-space",
		});
		expect(canWriteSpace("swarm", "sub-memory-search", { sharedFlag: true })).toEqual({
			allowed: false,
			reason: "foreign-space",
		});
	});

	test("invalid surfaces and spaces are named, surface first", () => {
		for (const surface of ["", "Bad Surface", "-swarm", "swarm_lane"]) {
			expect(canReadSpace(surface, "sub-swarm", { sharedFlag: true })).toEqual({
				allowed: false,
				reason: "invalid-surface",
			});
		}
		for (const space of ["", "shared", "sub-", "sub-Bad", "other", "sub-swarm "]) {
			expect(canReadSpace("swarm", space, { sharedFlag: true })).toEqual({
				allowed: false,
				reason: "invalid-space",
			});
		}
		expect(canReadSpace("Bad Surface", "not-a-space", { sharedFlag: true })).toEqual({
			allowed: false,
			reason: "invalid-surface",
		});
	});

	test("visibleSpaces lists own space first and the shared space only under the flag", () => {
		expect(visibleSpaces("swarm", false)).toEqual(["sub-swarm"]);
		expect(visibleSpaces("swarm", true)).toEqual(["sub-swarm", "sub-shared"]);
		expect(visibleSpaces("Bad Surface", true)).toEqual([]);
		expect(visibleSpaces("shared", false)).toEqual([]);
		expect(visibleSpaces("shared", true)).toEqual(["sub-shared"]);
	});
});

describe("nexusMetricRows (F18)", () => {
	test("emits one row per counter in fixed order with the given stamp and space", () => {
		const { rows, invalid } = nexusMetricRows(
			{ formed: 3, recalled: 5, probed: 7, probeHits: 2, sleeps: 1, selfTestFailures: 0 },
			CHECKPOINT_ISO,
			SPACE,
		);
		expect(invalid).toEqual([]);
		expect(rows).toEqual([
			{ metric: "anda.formed", value: 3, at: CHECKPOINT_ISO, space: SPACE },
			{ metric: "anda.recalled", value: 5, at: CHECKPOINT_ISO, space: SPACE },
			{ metric: "anda.probed", value: 7, at: CHECKPOINT_ISO, space: SPACE },
			{ metric: "anda.probe_hits", value: 2, at: CHECKPOINT_ISO, space: SPACE },
			{ metric: "anda.sleeps", value: 1, at: CHECKPOINT_ISO, space: SPACE },
			{ metric: "anda.self_test_failures", value: 0, at: CHECKPOINT_ISO, space: SPACE },
		]);
	});

	test("invalid counters emit zero and are named, never silently clamped", () => {
		const { rows, invalid } = nexusMetricRows(
			{ formed: -1, recalled: Number.NaN, probed: 4, probeHits: 1.5, sleeps: Number.POSITIVE_INFINITY, selfTestFailures: 2 },
			CHECKPOINT_ISO,
			SPACE,
		);
		expect(invalid).toEqual(["formed", "recalled", "probeHits", "sleeps"]);
		expect(rows.map((row) => row.value)).toEqual([0, 0, 4, 0, 0, 2]);
		expect(rows).toHaveLength(6);
	});

	test("absent counters are all invalid", () => {
		const { rows, invalid } = nexusMetricRows(null as unknown as NexusCounters, CHECKPOINT_ISO, SPACE);
		expect(invalid).toEqual(["formed", "recalled", "probed", "probeHits", "sleeps", "selfTestFailures"]);
		expect(rows.every((row) => row.value === 0)).toBe(true);
	});
});

describe("selfTestReencodeQueue (F18)", () => {
	function expectedKey(space: string, concept: string): string {
		const identity = JSON.stringify([space, concept]);
		return `selftest:${createHash("sha256").update(identity).digest("hex").slice(0, 16)}`;
	}

	test("builds deduped re-encode observations, first wins, per space", () => {
		const jobs = selfTestReencodeQueue([
			{ concept: "rollback", space: SPACE },
			{ concept: " rollback ", space: SPACE },
			{ concept: "rollback", space: "sub-shared" },
			{ concept: "", space: SPACE },
			{ concept: "orphan", space: " " },
		]);
		expect(jobs).toEqual([
			{
				space: SPACE,
				text: "re-encode rollback",
				actor: "selftest",
				idempotencyKey: expectedKey(SPACE, "rollback"),
			},
			{
				space: "sub-shared",
				text: "re-encode rollback",
				actor: "selftest",
				idempotencyKey: expectedKey("sub-shared", "rollback"),
			},
		]);
	});

	test("caps the queue at 50 jobs", () => {
		const failures = Array.from({ length: 60 }, (_, i) => ({ concept: `concept-${i}`, space: SPACE }));
		const jobs = selfTestReencodeQueue(failures);
		expect(jobs).toHaveLength(50);
		expect(jobs[0]?.text).toBe("re-encode concept-0");
		expect(jobs[49]?.text).toBe("re-encode concept-49");
	});
});

describe("swarm-lane cognition (F19)", () => {
	test("laneClaimRecall builds the claim query against the surface's own space", () => {
		expect(laneClaimRecall("swarm", "g1", "n1", "do  the\nthing")).toEqual({
			space: SPACE,
			query: "graph g1 node n1 do the thing",
		});
	});

	test("laneClaimRecall caps the query at 2000 chars and refuses space-less claims", () => {
		const recall = laneClaimRecall("swarm", "g1", "n1", "x".repeat(5_000));
		expect(recall?.query).toHaveLength(2_000);
		expect(recall?.query.startsWith("graph g1 node n1 ")).toBe(true);
		expect(laneClaimRecall("Bad Surface", "g1", "n1", "task")).toBeNull();
		expect(laneClaimRecall("swarm", "", "n1", "task")).toBeNull();
		expect(laneClaimRecall("swarm", "g1", "n1", "  ")).toBeNull();
	});

	test("laneOutcomeObserve keys the outcome and records it in the surface's own space", () => {
		expect(laneOutcomeObserve("swarm", "g1", "n1", "done", "shipped it")).toEqual({
			space: SPACE,
			text: "graph g1 node n1 outcome done: shipped it",
			actor: "swarm",
			idempotencyKey: "lane:g1:n1:done",
		});
		expect(laneOutcomeObserve("swarm", "g1", "n1", "failed", "broke")?.idempotencyKey).toBe("lane:g1:n1:failed");
		expect(laneOutcomeObserve("swarm", "g1", "n1", "blocked", "waiting")?.text).toBe(
			"graph g1 node n1 outcome blocked: waiting",
		);
	});

	test("laneOutcomeObserve refuses unknown outcomes, bad surfaces and empty summaries", () => {
		expect(laneOutcomeObserve("swarm", "g1", "n1", "skipped" as never, "nope")).toBeNull();
		expect(laneOutcomeObserve("Bad Surface", "g1", "n1", "done", "done")).toBeNull();
		expect(laneOutcomeObserve("swarm", "g1", "n1", "done", "")).toBeNull();
	});

	test("playbookProcedure turns one outcome into the tally increment", () => {
		expect(playbookProcedure(" deploy-check ", "done")).toEqual({ name: "deploy-check", successes: 1, failures: 0 });
		expect(playbookProcedure("deploy-check", "failed")).toEqual({ name: "deploy-check", successes: 0, failures: 1 });
		expect(playbookProcedure("deploy-check", "blocked")).toEqual({ name: "deploy-check", successes: 0, failures: 0 });
	});
});
