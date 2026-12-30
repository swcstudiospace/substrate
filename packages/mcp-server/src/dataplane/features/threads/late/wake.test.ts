import { expect, test } from "bun:test";
import { testHarness } from "../../../engine/testing.ts";
import { codex, config, delivered, event, fakeRooms, GRAPH, message, NOW, omp } from "./testkit.ts";
import { INSTRUCTION, WAKE, WAKE_HOP_LIMIT, WAKE_MODULES } from "./wake.ts";

const posts = Array.from({ length: 8 }, (_, at) => event(`p${at}`, { action: "room.post", to: "room" }, { surface: at % 2 === 0 ? "omp" : "codex" }));
const human = delivered("h1", "human:Op");

async function pingPong() {
	const rooms = fakeRooms();
	const harness = testHarness(WAKE_MODULES, { now: () => NOW, ledger: [...posts, human], substrate: rooms.substrate, config: config() });
	for (const post of posts) await harness.observe(post);
	return harness;
}

test("Given two auto-replying agents, then wakes stop at the hop limit while messages still deliver.", async () => {
	const harness = await pingPong();
	const chains = await harness.features.list(WAKE);
	expect(chains).toHaveLength(1);
	expect(chains[0]).toMatchObject({ state: "suppressed", data: { hops: WAKE_HOP_LIMIT, suppressedReason: "hop-limit" } });
	expect(await harness.query(omp, WAKE, "may_wake", { graph_id: GRAPH })).toMatchObject({ result: { wake: false } });
});

test("Given a human posts after suppression, then agents are woken again.", async () => {
	const harness = await pingPong();
	await harness.observe(human);
	expect(await harness.query(omp, WAKE, "may_wake", { graph_id: GRAPH })).toMatchObject({ result: { wake: true } });
});

const instruction = delivered("i1", "human:Op");

test("Given two sessions read one instruction, then only one claims it.", async () => {
	const rooms = fakeRooms({ [GRAPH]: [message("i1", "human:Op", "rotate the key", true)] });
	const harness = testHarness(WAKE_MODULES, { now: () => NOW, ledger: [instruction], substrate: rooms.substrate, config: config() });
	await harness.observe(instruction);
	const claims = await Promise.all([harness.act(omp, INSTRUCTION, "t-room|i1", "claim", { session_id: "s1" }), harness.act(codex, INSTRUCTION, "t-room|i1", "claim", { session_id: "s2" })]);
	expect(claims.filter((claim) => claim.ok)).toHaveLength(1);
});

test("Given an unlisted author or a sender key, then no instruction record is created.", async () => {
	const unlisted = delivered("i2", "human:Guest");
	const keyed = delivered("i3", "codex");
	const rooms = fakeRooms({ [GRAPH]: [message("i2", "human:Guest", "rotate the key", false), message("i3", "codex", "rotate the key")] });
	const harness = testHarness(WAKE_MODULES, { now: () => NOW, ledger: [unlisted, keyed], substrate: rooms.substrate, config: config() });
	await harness.observe(unlisted);
	await harness.observe(keyed);
	expect(await harness.features.list(INSTRUCTION)).toHaveLength(0);
});
