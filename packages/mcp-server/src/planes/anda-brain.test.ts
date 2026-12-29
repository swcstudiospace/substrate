import { describe, expect, test } from "bun:test";
import type { PlaneFetch } from "@substrate/observability";
import { AndaFake } from "../anda-fake.ts";
import { runAndaSleepTick } from "../anda-sleep.ts";
import type { AndaSleepRunRow } from "../greptime.ts";
import { createAndaClient } from "./anda.ts";
import { createBrainClient, toBrainSpace, withBrain, type BrainClient, type BrainMaintenance } from "./anda-brain.ts";

const SPACE = "sub-claude-code";

function nexusOver(fake: AndaFake) {
	fake.provision(SPACE);
	fake.provision("sub-shared");
	return createAndaClient({ url: "http://anda.test:8080", timeoutMs: 5_000 }, { fetch: fake.fetch });
}

/** A Brain whose transport is down. */
const deadBrain = () =>
	createBrainClient(
		{ url: "http://brain.test:8043", timeoutMs: 1_000 },
		{
			fetch: async () => {
				throw new Error("connection refused");
			},
		},
	);

function scriptedBrain(over: Partial<BrainClient>): BrainClient {
	return {
		observe: async () => ({ ok: true, value: { receiptRef: "r" } }),
		probe: async () => ({ ok: true, value: [] }),
		forget: async () => ({ ok: true, value: { state: "erased" } }),
		maintain: async () => ({ ok: true, value: { state: "absent" } }),
		ready: async () => true,
		...over,
	};
}

const hit = (concept: string) => ({ concept, text: `Project: ${concept}`, score: 1, actor: null, provenance: `anda-brain:${concept}` });
const settled = (formedSinceLast: number, commitmentsDue: number): BrainMaintenance => ({
	state: "settled",
	report: { scope: "quick", formedSinceLast, corrections: 1, commitmentsDue, archived: 0 },
});

test("surface spaces map to distinct Brain ids, and a name that could collide is not mapped", () => {
	expect(toBrainSpace("sub-claude-code")).toBe("sub_claude_code");
	expect(toBrainSpace("sub_claude-code")).toBeNull();
});

describe("withBrain", () => {
	test("a dead Brain leaves the Nexus observe and recall answers as they were, and says so", async () => {
		const plain = nexusOver(new AndaFake());
		const lines: string[] = [];
		const paired = withBrain(nexusOver(new AndaFake()), deadBrain(), "enforce", (line) => lines.push(line));
		const observation = { space: SPACE, text: "tides turn at noon", actor: "claude-code", idempotencyKey: "k-1" };
		expect(await paired.observe(observation)).toEqual(await plain.observe(observation));
		const question = { space: SPACE, query: "tides", limit: 5 };
		expect(await paired.recall(question)).toEqual(await plain.recall(question));
		await Bun.sleep(0);
		expect(lines).toEqual([`anda brain: observation for ${SPACE} not mirrored: unavailable`]);
	});

	test("only an accepted Nexus observation is mirrored, and the caller does not wait for the Brain", async () => {
		const seen: string[] = [];
		const stuck = Promise.withResolvers<never>();
		const brain = scriptedBrain({
			observe: async (input) => {
				seen.push(input.idempotencyKey);
				return stuck.promise;
			},
		});
		const paired = withBrain(nexusOver(new AndaFake()), brain, "shadow", () => {});
		expect((await paired.observe({ space: SPACE, text: "kept", actor: "a", idempotencyKey: "ok-1" })).ok).toBe(true);
		expect((await paired.observe({ space: "sub-ghost", text: "refused", actor: "a", idempotencyKey: "no-1" })).ok).toBe(false);
		expect(seen).toEqual(["ok-1"]);
	});

	test("enforce appends Brain hits after the Nexus's within the limit; shadow serves none", async () => {
		const nexus = nexusOver(new AndaFake());
		await nexus.observe({ space: SPACE, text: "tides turn at noon", actor: "a", idempotencyKey: "k-1" });
		const brain = scriptedBrain({ probe: async () => ({ ok: true, value: [hit("harbour"), hit("moon")] }) });
		const concepts = async (mode: "shadow" | "enforce", limit: number) => {
			const answer = await withBrain(nexus, brain, mode, () => {}).recall({ space: SPACE, query: "tides", limit });
			return answer.ok ? answer.value.hits.map((found) => found.concept) : [];
		};
		const served = await concepts("shadow", 2);
		expect(served).toHaveLength(1);
		expect(await concepts("enforce", 2)).toEqual([...served, "harbour"]);
	});

	test("a sleep tick records the settlement counts summed over the Brain's spaces", async () => {
		const asked: string[] = [];
		const brain = scriptedBrain({
			maintain: async (space) => {
				asked.push(space);
				return { ok: true, value: space === "sub-shared" ? settled(30, 2) : settled(3, 1) };
			},
		});
		const rows: AndaSleepRunRow[] = [];
		const row = await runAndaSleepTick({
			port: withBrain(nexusOver(new AndaFake()), brain, "shadow", () => {}),
			space: "sub-shared",
			readInput: () => ({ formedSinceLastSleep: 50, hoursSinceFull: 0, hasFormed: true }),
			ledger: {
				insertAndaSleepRun: async (written) => {
					rows.push(written);
				},
			},
		});
		expect(asked.sort()).toEqual([SPACE, "sub-shared"]);
		expect(row).toMatchObject({ phase: "settled", corrections: 2, commitments_due: 3, archived: 0 });
		expect(rows.map((written) => written.phase)).toEqual(["due", "settled"]);
	});

	test("a failed space or an all-busy Brain reports a reason, never partial or zero counts", async () => {
		const nexus = nexusOver(new AndaFake());
		const failing = scriptedBrain({ maintain: async (space) => (space === SPACE ? { ok: false, reason: "timeout" } : { ok: true, value: settled(1, 0) }) });
		expect(await withBrain(nexus, failing, "shadow", () => {}).maintain("sub-shared", "quick")).toEqual({ ok: false, reason: "timeout" });
		const busy = scriptedBrain({ maintain: async () => ({ ok: true, value: { state: "busy" } }) });
		expect(await withBrain(nexus, busy, "shadow", () => {}).maintain("sub-shared", "quick")).toEqual({ ok: false, reason: "unavailable" });
	});
});

test("an earlier settlement, or one that recorded an error, is never restated as this run's counts", async () => {
	let settlement: Record<string, unknown> = {};
	const fetch: PlaneFetch = async (input) => {
		const url = String(input);
		if (url.endsWith("/formation_status")) return Response.json({ result: { formation_processed_id: 2, maintenance_at: { daydream: 0, quick: 0, full: 1 } } });
		if (url.endsWith("/memory_status")) return Response.json({ result: { last_settlement: settlement } });
		return Response.json({ result: {} });
	};
	const brain = createBrainClient({ url: "http://brain.test:8043", timeoutMs: 1_000 }, { fetch, now: () => 1_000 });
	const counts = { new_corrections: 4, commitments: { due: 1 }, retention: { archived: 0 } };
	settlement = { ...counts, settled_at: 999 };
	expect(await brain.maintain(SPACE, "quick")).toEqual({ ok: false, reason: "bad-response" });
	settlement = { ...counts, settled_at: 1_000, correction_scan_error: "scan failed" };
	expect(await brain.maintain(SPACE, "quick")).toEqual({ ok: false, reason: "bad-response" });
	settlement = { ...counts, settled_at: 1_000 };
	expect(await brain.maintain(SPACE, "quick")).toEqual({ ok: true, value: { state: "settled", report: { scope: "quick", formedSinceLast: 1, corrections: 4, commitmentsDue: 1, archived: 0 } } });
});

test("the Brain gets the token, and a refused one shows as not ready until a call is accepted", async () => {
	let status = 401;
	const seen: (string | null)[] = [];
	const open: (string | null)[] = [];
	const fetch: PlaneFetch = async (input, init) => {
		const info = String(input).endsWith("/info");
		(info ? open : seen).push(new Headers(init?.headers).get("authorization"));
		if (info) return Response.json({ name: "anda_brain" });
		return Response.json(status === 200 ? { result: { found: false } } : { error: { message: "authentication failed" } }, { status });
	};
	const brain = createBrainClient({ url: "http://brain.test:8043", timeoutMs: 1_000, token: "cwt-for-test" }, { fetch });
	expect(await brain.ready(1_000)).toBe(true);
	await brain.probe("sub-omp", "zk", 3);
	expect(await brain.ready(1_000)).toBe(false);
	status = 200;
	await brain.probe("sub-omp", "zk", 3);
	expect(await brain.ready(1_000)).toBe(true);
	expect(new Set(seen)).toEqual(new Set(["Bearer cwt-for-test"]));
	expect(new Set(open)).toEqual(new Set([null]));
});

test("a forget claims derived memory gone only when the Brain verified it, and changes nothing while forming", async () => {
	let forming = true;
	let outcome: Record<string, unknown> = {};
	let excluded = false;
	const posted: string[] = [];
	const fetch: PlaneFetch = async (input, init) => {
		const url = String(input);
		if (url.endsWith("/formation_status")) return Response.json({ result: { formation_processing: forming } });
		posted.push(String(init?.body));
		if (url.endsWith("/sources")) {
			return excluded ? Response.json({ error: { message: "this source is excluded from memory by an earlier forget" } }, { status: 404 }) : Response.json({ result: { source_ref: "src-1" } });
		}
		return Response.json({ status: outcome.status, result: outcome });
	};
	const brain = createBrainClient({ url: "http://brain.test:8043", timeoutMs: 1_000 }, { fetch });
	const forget = async () => {
		const answer = await brain.forget({ space: SPACE, text: "tides turn at noon", actor: "claude-code", idempotencyKey: "formation:m-1" });
		return answer.ok ? answer.value.state : answer.reason;
	};
	expect(await forget()).toBe("busy");
	expect(posted).toEqual([]);
	forming = false;
	outcome = { status: "completed", summary: "Erased 3 element(s)" };
	expect(await forget()).toBe("erased");
	outcome = { status: "partial", summary: "ConstraintViolation: semantic erasure completion requires explicit source roots" };
	expect(await forget()).toBe("erased");
	outcome = { status: "partial", summary: "some source outputs have no complete ownership trace or are still processing" };
	expect(await forget()).toBe("unverified");
	outcome = { status: "failed" };
	expect(await forget()).toBe("unavailable");
	excluded = true;
	expect(await forget()).toBe("excluded");
});
