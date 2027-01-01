import { expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { planningModules } from "./planning.ts";
import { gitRepoSource } from "./repo.ts";
import type { Actor, TestHarness } from "../../engine/types.ts";
import { codex, fakeRepo, omp, operator } from "./test-support.ts";

const PROJECT = "acme/app";
const VERIFICATION = ".planning/phases/05-core/05-VERIFICATION.md";

function setup() {
	const repo = fakeRepo(PROJECT);
	repo.state.files[".planning/ROADMAP.md"] = "# Roadmap\n\n## Phases\n\n- [x] **Phase 5: Core** - done\n\n### Phase 5: Core\n**Status**: Complete\n";
	repo.state.files[VERIFICATION] = "---\nstatus: human_needed\n---\n";
	const harness = testHarness(planningModules(gitRepoSource(repo.run)), { config: repo.config });
	return { harness, repo };
}

const ask = (sessionId: string, title: string) => ({ repo: PROJECT, sessionId, title });

async function nextNumber(harness: TestHarness, actor: Actor, input: ReturnType<typeof ask>): Promise<number> {
	const reply = await harness.query(actor, "CF-CORE-06", "next", input);
	return reply.ok ? (reply.result as { phaseNumber: number }).phaseNumber : 0;
}

/** Asks and reserves until the number is this session's. */
async function reserve(harness: TestHarness, actor: Actor, input: ReturnType<typeof ask>): Promise<number> {
	for (let attempt = 0; attempt < 4; attempt += 1) {
		const phaseNumber = await nextNumber(harness, actor, input);
		if ((await harness.create(actor, "CF-CORE-06", { ...input, phaseNumber })).ok) return phaseNumber;
	}
	return 0;
}

test("Given two sessions ask for the next phase, When served, Then they receive different numbers.", async () => {
	const { harness } = setup();
	const numbers = await Promise.all([reserve(harness, omp, ask("s1", "Alpha")), reserve(harness, codex, ask("s2", "Beta"))]);
	expect(numbers.sort()).toEqual([6, 7]);
});

test("Given a retried request from one session, When served, Then it returns the same reservation.", async () => {
	const { harness } = setup();
	expect(await reserve(harness, omp, ask("s1", "Alpha"))).toBe(6);
	expect(await reserve(harness, omp, ask("s1", "Alpha"))).toBe(6);
	expect(await harness.features.list("CF-CORE-06")).toHaveLength(1);
});

const disputed = { repo: PROJECT, phase: 5 };

/** Checks the phase and opens its drift record; the record's key. */
async function open(harness: TestHarness): Promise<string> {
	const checked = await harness.query(omp, "CF-CORE-07", "check", disputed);
	const claimsDigest = checked.ok ? (checked.result as { claimsDigest: string }).claimsDigest : "";
	const made = await harness.create(omp, "CF-CORE-07", { ...disputed, claimsDigest });
	return made.ok ? made.record.key : "";
}

test("Given a roadmap says complete and verification says human_needed, When checked, Then the phase is divergent.", async () => {
	const { harness } = setup();
	const checked = await harness.query(omp, "CF-CORE-07", "check", disputed);
	expect(checked.ok && checked.result).toMatchObject({ status: "divergent" });
	expect(await harness.features.list("CF-CORE-07")).toHaveLength(0);
});

test("Given one side changes after a proposal, When accepted, Then the stale patch is refused.", async () => {
	const { harness, repo } = setup();
	const key = await open(harness);
	await harness.act(omp, "CF-CORE-07", key, "propose", {});
	repo.state.files[VERIFICATION] = "---\nstatus: gaps_found\n---\n";
	const accepted = await harness.act(operator, "CF-CORE-07", key, "accept", {});
	expect(accepted.ok).toBe(false);
	expect((await harness.features.get("CF-CORE-07", key))?.state).toBe("proposed");
});

const seed = { repo: PROJECT, text: "Cache the roadmap parse" };

test("Given two triagers claim one seed, When resolved, Then one claim succeeds.", async () => {
	const { harness } = setup();
	const made = await harness.create(omp, "CF-CORE-08", seed);
	const key = made.ok ? made.record.key : "";
	const claims = await Promise.all([harness.act(omp, "CF-CORE-08", key, "claim", {}), harness.act(codex, "CF-CORE-08", key, "claim", {})]);
	expect(claims.filter((claim) => claim.ok)).toHaveLength(1);
});

test("Given a promoted seed is captured again, When stored, Then it links to the original.", async () => {
	const { harness } = setup();
	const made = await harness.create(omp, "CF-CORE-08", seed);
	const key = made.ok ? made.record.key : "";
	await harness.act(omp, "CF-CORE-08", key, "claim", {});
	await harness.act(operator, "CF-CORE-08", key, "promote", { planRef: "phase-6" });
	const again = await harness.create(codex, "CF-CORE-08", seed);
	expect(again.ok && again.replayed && again.record.key).toBe(key);
	const reworded = await harness.create(codex, "CF-CORE-08", { ...seed, text: "cache  the roadmap parse" });
	const twin = reworded.ok ? await harness.features.get("CF-CORE-08", reworded.record.key) : null;
	expect(twin).toMatchObject({ state: "duplicate", data: { of: key } });
});
