import { describe, expect, test } from "bun:test";
import { testHarness } from "../../engine/testing.ts";
import { fairShare } from "./admission.ts";
import { agent, clock, operator } from "./testkit.ts";

const ID = "CF-SWARM-22";
const host = agent("omp");
const ticket = (ticketId: string, project: string) => ({ ticketId, project, host: "alpha", provider: "p", ttlSeconds: 60 });

async function setup(ceiling: number) {
	const time = clock();
	const h = testHarness([fairShare], { now: time.now });
	await h.create(operator("claude-code"), ID, { ...ticket("policy", "ops"), policy: { ceiling } });
	const add = async (ticketId: string, project: string, ttlSeconds = 60) => {
		time.advance(1);
		await h.create(host, ID, { ...ticket(ticketId, project), ttlSeconds });
	};
	const granted = async () => (await h.features.list(ID, { state: "granted" })).map((record) => record.key).sort();
	return { h, time, add, granted };
}

describe(ID, () => {
	test("Given two projects contend with equal weights, when slots free, then grants alternate within one ticket.", async () => {
		const { h, time, add, granted } = await setup(1);
		for (const name of ["a1", "a2", "a3"]) await add(name, "a");
		for (const name of ["b1", "b2"]) await add(name, "b");
		const order: string[] = [];
		for (let turn = 0; turn < 5; turn++) {
			const [current] = await granted();
			if (current === undefined) break;
			order.push(current);
			time.advance(1);
			await h.act(host, ID, current, "return");
		}
		expect(order).toEqual(["a1", "b1", "a2", "b2", "a3"]);
	});

	test("a queued ticket past its ttl leaves the queue, whether waiting or refused, and an unexpired one stays", async () => {
		const { h, time, add } = await setup(4);
		const stateOf = async (key: string) => (await h.features.get(ID, key))?.state;
		await add("b1", "b", 600);
		for (const name of ["a1", "a2"]) await add(name, "a", 600);
		/* Over the project's share with the ceiling not reached: these wait. */
		await add("late", "a");
		await add("kept", "a", 600);
		/* The last slot goes to b, so what follows is refused. */
		await add("b2", "b", 600);
		await add("turned-away", "a");
		expect([await stateOf("late"), await stateOf("kept"), await stateOf("turned-away")]).toEqual(["waiting", "waiting", "refused"]);

		time.advance(61_000);
		await h.sweep();

		expect([await stateOf("late"), await stateOf("turned-away")]).toEqual(["returned", "returned"]);
		expect(await stateOf("kept")).toBe("waiting");
	});

	test("the operator ceiling and a host's owner still hold after more than a page of later tickets", async () => {
		const { h, add, granted } = await setup(1);
		for (let n = 0; n <= 501; n += 1) await add(`a${n}`, "a");
		expect(await granted()).toEqual(["a0"]);
		expect((await h.create(agent("codex"), ID, ticket("other", "b"))).ok).toBe(false);
		// It has to create more than one listing page of tickets, one at a time.
	}, 30_000);

	test("Given a host dies holding tickets, when they expire, then capacity returns once.", async () => {
		const { h, time, add, granted } = await setup(2);
		for (const name of ["a1", "a2"]) await add(name, "a");
		for (const name of ["a3", "a4", "a5"]) await add(name, "a", 600);
		expect(await granted()).toEqual(["a1", "a2"]);
		time.advance(61_000);
		await h.sweep();
		await h.sweep();
		expect(await granted()).toEqual(["a3", "a4"]);
		/* The keyed policy and host-claim records rest in "returned" too; they are not tickets that held a slot. */
		expect((await h.features.list(ID, { state: "returned" })).map((record) => record.key).filter((key) => !key.includes(":")).sort()).toEqual(["a1", "a2"]);
		expect((await h.features.get(ID, "a1"))?.version).toBe(3);
	});
});
