/**
 * The HTIL bus's Postgres driver, proven against a real Postgres with the
 * same behaviours the in-memory driver passes (`loop-htil-bus.test.ts`).
 * These skip unless a database is given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test loop-htil-bus.pg
 *
 * The table is the real migration (step 58). Question ids are namespaced
 * to one run by a marker, so a shared database keeps the rows the cases
 * wrote; point the variable at a disposable database.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IndexStore } from "./index-store.ts";
import { HtilBusError, type HtilBus } from "./loop-htil-bus.ts";
import { defined } from "./test-support.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const MARKER = `ut-htil-${Date.now().toString(36)}`;
const T0 = Date.parse("2026-12-07T00:00:00.000Z");
const HOUR = 60 * 60 * 1000;

const describeLive = PG_URL ? describe : describe.skip;

describeLive("the HTIL bus against a live index", () => {
	let index: IndexStore;
	let bus: HtilBus;

	beforeAll(async () => {
		index = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await index.migrate();
		bus = index.htilBus();
	});

	afterAll(async () => {
		await index.close().catch(() => undefined);
	});

	test("ask, dedup, burn, answer and expiry hold over SQL", async () => {
		const ask = {
			project: "agent-substrate",
			graph_id: `${MARKER}-graph`,
			header: "Token?",
			question: `Provision the ${MARKER} token into the env file?`,
			options: [{ label: "Provision it" }, { label: "Defer" }],
			severity: "critical" as const,
			asked_at: new Date(T0).toISOString(),
		};
		const first = await bus.ask(ask);
		expect(first.deduped).toBe(false);
		expect(first.item.status).toBe("open");
		expect(Date.parse(first.item.due_at) - T0).toBe(4 * HOUR);

		const second = await bus.ask({ ...ask, project: "agent-swarm", graph_id: `${MARKER}-graph-2`, asked_at: new Date(T0 + HOUR).toISOString() });
		expect(second.deduped).toBe(true);
		expect(second.item.question_id).toBe(first.item.question_id);
		expect(second.item.askers).toHaveLength(2);

		const queue = await bus.queue(T0 + 5 * HOUR);
		const mine = queue.items.find((i) => i.question.question_id === first.item.question_id);
		expect(mine?.burn?.status).toBe("breached");
		expect(mine?.expiry).toBe("overdue");

		const answered = await bus.answer({ question_id: first.item.question_id, answer: "Provisioned.", answered_by: "operator" });
		expect(answered.status).toBe("answered");
		const reread = await bus.get(first.item.question_id);
		expect(reread?.answer).toBe("Provisioned.");

		const other = await bus.ask({ ...ask, question: `A second ${MARKER} question, left to expire?`, question_id: `${MARKER}-q2` });
		expect(other.deduped).toBe(false);
		const flipped = await bus.expireOverdue(T0 + 5 * HOUR);
		expect(flipped.map((r) => r.question_id)).toContain(`${MARKER}-q2`);
		const after = await bus.get(`${MARKER}-q2`);
		expect(after?.status).toBe("expired");
	});

	test("a caller id naming a different shape is refused over SQL too", async () => {
		const id = `${MARKER}-fixed`;
		await bus.ask({ project: "agent-realm", graph_id: `${MARKER}-g`, header: "H", question: `First ${MARKER} shape?`, question_id: id });
		const error = await bus
			.ask({ project: "agent-realm", graph_id: `${MARKER}-g`, header: "H", question: `Second ${MARKER} shape?`, question_id: id })
			.then(() => null, (e: unknown) => e);
		expect(error).toBeInstanceOf(HtilBusError);
		expect((error as HtilBusError).rule).toBe("bad_request");
	});
});
