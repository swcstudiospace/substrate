import { expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import type { SubstrateEvent } from "../../../types.ts";
import { combinationOf, deliveryModules } from "./delivery.ts";
import { gitRepoSource } from "./repo.ts";
import { codex, fakeRepo, ledgerEvent, omp, operator, sha } from "./test-support.ts";

const REPO = "acme/app";
const BASE = sha("a");

function setup() {
	const repo = fakeRepo(REPO);
	const ledger: SubstrateEvent[] = [];
	const harness = testHarness(deliveryModules(gitRepoSource(repo.run)), { config: repo.config, ledger });
	return { harness, repo, ledger };
}

const ci = (combination: string, outcome: string) => ledgerEvent({ writer: "server", payload: { action: "pin.combination", repo: REPO, combination, outcome } });
const bump = (submodule: string, toSha: string) => ({ repo: REPO, submodule, fromSha: sha("1"), toSha });
const key = (submodule: string, toSha: string) => `${REPO}|${submodule}|${toSha}`;

/** Two bumps proposed on one base, both tested and green. */
async function twoGreen(world: ReturnType<typeof setup>) {
	const { harness, repo, ledger } = world;
	const pins = { "libs/a": sha("1"), "libs/b": sha("1") };
	repo.state.pins[BASE] = pins;
	const combinations = { a: combinationOf(new Map(Object.entries({ ...pins, "libs/a": sha("2") }))), b: combinationOf(new Map(Object.entries({ ...pins, "libs/b": sha("3") }))) };
	for (const combination of Object.values(combinations)) ledger.push(ci(combination, "checked_out"), ci(combination, "passed"));
	for (const [submodule, toSha] of [["libs/a", sha("2")], ["libs/b", sha("3")]] as const) {
		await harness.create(omp, "CF-CORE-11", bump(submodule, toSha));
		await harness.act(omp, "CF-CORE-11", key(submodule, toSha), "test", {});
		await harness.act(omp, "CF-CORE-11", key(submodule, toSha), "pass", {});
	}
}

/** The maintainer merges the first bump: the base branch moves to a commit holding it. */
function mergeFirst(world: ReturnType<typeof setup>): string {
	const { repo } = world;
	const merged = sha("c");
	repo.state.pins[merged] = { "libs/a": sha("2"), "libs/b": sha("1") };
	repo.state.parents[merged] = BASE;
	repo.state.ancestors.add(merged);
	repo.state.head = merged;
	return merged;
}

test("Given two submodules bump at once, When tested, Then the merged combination is one that passed.", async () => {
	const world = setup();
	await twoGreen(world);
	const merged = mergeFirst(world);
	const first = await world.harness.act(operator, "CF-CORE-11", key("libs/a", sha("2")), "merge", { commit: merged });
	expect(first.ok).toBe(true);
	const both = sha("d");
	world.repo.state.pins[both] = { "libs/a": sha("2"), "libs/b": sha("3") };
	world.repo.state.parents[both] = merged;
	world.repo.state.ancestors.add(both);
	world.repo.state.head = both;
	const second = await world.harness.act(operator, "CF-CORE-11", key("libs/b", sha("3")), "merge", { commit: both });
	expect(second.ok).toBe(false);
});

test("Given the base moves after green, When merging, Then it is retested.", async () => {
	const world = setup();
	await twoGreen(world);
	mergeFirst(world);
	const superseded = await world.harness.act(omp, "CF-CORE-11", key("libs/b", sha("3")), "supersede", {});
	expect(superseded.ok).toBe(true);
	expect((await world.harness.features.get("CF-CORE-11", `${key("libs/b", sha("3"))}#2`))?.state).toBe("proposed");
});

const HEAD_1 = sha("4");
const HEAD_2 = sha("5");
const train = (branch: string, head: string) => ({ repo: REPO, branch, head });
const trainKey = (branch: string, head: string) => `${REPO}|${branch}|${head}`;

async function twoSpeculating(world: ReturnType<typeof setup>) {
	const { harness, repo } = world;
	repo.state.branches = { one: HEAD_1, two: HEAD_2 };
	for (const [branch, head] of [["one", HEAD_1], ["two", HEAD_2]] as const) {
		await harness.create(codex, "CF-CORE-12", train(branch, head));
		await harness.act(codex, "CF-CORE-12", trainKey(branch, head), "speculate", {});
	}
}

async function stackDigest(world: ReturnType<typeof setup>, branch: string, head: string): Promise<string> {
	const reply = await world.harness.query(omp, "CF-CORE-12", "stack", train(branch, head));
	return reply.ok ? (reply.result as { digest: string }).digest : "";
}

const check = (head: string, stack: string, outcome: string) => ledgerEvent({ writer: "server", payload: { action: "train.check", repo: REPO, head, stack, outcome } });

test("Given entry 1 fails, When ejected, Then entry 2 is retested without it.", async () => {
	const world = setup();
	await twoSpeculating(world);
	const stacked = await stackDigest(world, "two", HEAD_2);
	world.ledger.push(check(HEAD_1, await stackDigest(world, "one", HEAD_1), "failed"), check(HEAD_2, stacked, "passed"));
	expect((await world.harness.act(codex, "CF-CORE-12", trainKey("one", HEAD_1), "eject", {})).ok).toBe(true);
	expect((await world.harness.act(codex, "CF-CORE-12", trainKey("two", HEAD_2), "pass", {})).ok).toBe(false);
	const alone = await stackDigest(world, "two", HEAD_2);
	expect(alone).not.toBe(stacked);
	world.ledger.push(check(HEAD_2, alone, "passed"));
	expect((await world.harness.act(codex, "CF-CORE-12", trainKey("two", HEAD_2), "pass", {})).ok).toBe(true);
});

test("Given a push during testing, When results arrive, Then they are discarded for the old head.", async () => {
	const world = setup();
	await twoSpeculating(world);
	world.ledger.push(check(HEAD_1, await stackDigest(world, "one", HEAD_1), "passed"));
	world.repo.state.branches["one"] = sha("6");
	expect((await world.harness.act(codex, "CF-CORE-12", trainKey("one", HEAD_1), "pass", {})).ok).toBe(false);
});

test("a check result no trusted runner wrote does not pass an entry", async () => {
	const world = setup();
	await twoSpeculating(world);
	const stack = await stackDigest(world, "one", HEAD_1);
	world.ledger.push(ledgerEvent({ payload: { action: "train.check", repo: REPO, head: HEAD_1, stack, outcome: "passed" } }));
	expect((await world.harness.act(codex, "CF-CORE-12", trainKey("one", HEAD_1), "pass", {})).ok).toBe(false);
});
