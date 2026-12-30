import { expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { leaseModules } from "./lease.ts";
import { gitRepoSource } from "./repo.ts";
import { claude, clock, codex, fakeRepo, ledgerEvent, omp, registry, sha } from "./test-support.ts";

const RUN = "ut-core-00000002";
const DIGEST = "d".repeat(64);
const HANDOFF_KEY = `${RUN}|${DIGEST}`;
const LEASE_RUN = `handoff:${RUN}:${DIGEST}`;

function setup() {
	const time = clock();
	const repo = fakeRepo();
	const harness = testHarness(leaseModules(gitRepoSource(repo.run)), {
		now: time.now,
		config: repo.config,
		substrate: registry("omp"),
		ledger: [ledgerEvent({ surface: "codex", session_id: "session-b", graph_id: RUN }), ledgerEvent({ surface: "claude-code", session_id: "session-c", graph_id: RUN })],
	});
	return { harness, time };
}

const lease = { runId: RUN, sessionId: "session-a" };

async function goSilent({ harness, time }: ReturnType<typeof setup>): Promise<void> {
	time.advance(200);
	await harness.sweep();
}

test("Given the old driver wakes after transfer, When it writes with the old fence, Then the write is refused.", async () => {
	const world = setup();
	const { harness } = world;
	await harness.create(omp, "CF-CORE-02", lease);
	await goSilent(world);
	await harness.act(codex, "CF-CORE-02", `${RUN}|1`, "request-takeover", { sessionId: "session-b" });
	await goSilent(world);
	const late = await harness.act(omp, "CF-CORE-02", `${RUN}|1`, "heartbeat", { sessionId: "session-a", fence: 1 });
	expect(late.ok).toBe(false);
	const write = await harness.query(omp, "CF-CORE-02", "authorize-write", { runId: RUN, fence: 1 });
	expect(write.ok && write.result).toMatchObject({ allowed: false });
});

test("Given two challengers, When resolved, Then one receives the next fence.", async () => {
	const world = setup();
	const { harness } = world;
	await harness.create(omp, "CF-CORE-02", lease);
	await goSilent(world);
	const first = await harness.act(codex, "CF-CORE-02", `${RUN}|1`, "request-takeover", { sessionId: "session-b" });
	const second = await harness.act(claude, "CF-CORE-02", `${RUN}|1`, "request-takeover", { sessionId: "session-c" });
	expect(first.ok).toBe(true);
	expect(second.ok).toBe(false);
	await goSilent(world);
	const next = await harness.features.get("CF-CORE-02", `${RUN}|2`);
	expect(next?.data).toMatchObject({ fence: 2, holder: { surface: "codex", sessionId: "session-b" } });
	expect(await harness.features.get("CF-CORE-02", `${RUN}|3`)).toBeNull();
});

const offer = { runId: RUN, packetDigest: DIGEST, repo: "acme/app", toRole: "reviewer", members: ["codex", "claude-code"], artefacts: [{ path: "docs/plan.txt", commit: sha("b") }] };

test("Given two sessions claim, When resolved, Then one holds the fence.", async () => {
	const { harness } = setup();
	await harness.create(omp, "CF-CORE-16", offer);
	const first = await harness.act(codex, "CF-CORE-16", HANDOFF_KEY, "claim", { sessionId: "session-b", role: "reviewer" });
	const second = await harness.act(claude, "CF-CORE-16", HANDOFF_KEY, "claim", { sessionId: "session-c", role: "reviewer" });
	expect(first.ok).toBe(true);
	expect(second.ok).toBe(false);
	const fence = await harness.query(omp, "CF-CORE-16", "fence", { runId: RUN, packetDigest: DIGEST });
	expect(fence.ok && fence.result).toMatchObject({ fence: 1, holder: { sessionId: "session-b" } });
});

test("Given the receiver crashes after claiming, When the claim lapses, Then another may claim with a higher fence.", async () => {
	const world = setup();
	const { harness } = world;
	await harness.create(omp, "CF-CORE-16", offer);
	await harness.act(codex, "CF-CORE-16", HANDOFF_KEY, "claim", { sessionId: "session-b2", role: "reviewer" });
	await goSilent(world);
	const takeover = await harness.act(claude, "CF-CORE-02", `${LEASE_RUN}|1`, "request-takeover", { sessionId: "session-c" });
	expect(takeover.ok).toBe(true);
	await goSilent(world);
	const fence = await harness.query(omp, "CF-CORE-16", "fence", { runId: RUN, packetDigest: DIGEST });
	expect(fence.ok && fence.result).toMatchObject({ fence: 2, holder: { sessionId: "session-c" } });
	const stale = await harness.act(codex, "CF-CORE-16", HANDOFF_KEY, "accept", { sessionId: "session-b2" });
	expect(stale.ok).toBe(false);
});

test("a surface that neither registered the run nor holds a claim cannot lease it", async () => {
	const { harness } = setup();
	const squat = await harness.create(codex, "CF-CORE-02", { runId: RUN, sessionId: "session-b" });
	expect(squat).toMatchObject({ ok: false, error: expect.stringContaining("registrant") });
	expect((await harness.create(omp, "CF-CORE-02", lease)).ok).toBe(true);
});

test("a create of a fence another surface holds is refused, not replayed", async () => {
	const { harness } = setup();
	await harness.create(omp, "CF-CORE-02", lease);
	expect(await harness.create(codex, "CF-CORE-02", { runId: RUN, sessionId: "session-b" })).toMatchObject({ ok: false, code: "dataplane.conflict" });
});
