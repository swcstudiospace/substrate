import { describe, expect, test } from "bun:test";
import { EVENT_SUBJECT_PREFIX } from "../../../event-outbox.ts";
import { ledgerEvent, OPERATOR, record, world } from "./fixtures.testkit.ts";
import { lagAdmission } from "./health.ts";
import { VIEW, viewModule, viewSubject } from "./views.ts";

async function granted() {
	const w = world((broker) => [viewModule(broker.source, lagAdmission())]);
	const created = record(await w.h.create(OPERATOR, VIEW, { principal: "cursor", subjects: [`${EVENT_SUBJECT_PREFIX}>`], graphIds: ["g1"], fields: ["id", "status"], lifetimeSeconds: 3_600 }));
	record(await w.h.act({ ...OPERATOR, surface: "codex" }, VIEW, created.key, "approve"));
	return { ...w, key: created.key };
}

const event = (id: string, graph: string) => ledgerEvent(id, 0, { graph_id: graph, payload: { status: "done", secret_note: "internal" } });

describe("CF-EVENTS-09 scoped fan-out", () => {
	test("Given a grant for one graph, when another graph emits, then the subscriber receives nothing.", async () => {
		const w = await granted();
		await w.h.observe(event("other", "g2"));
		expect(w.broker.messages).toHaveLength(0);
		await w.h.observe(event("mine", "g1"));
		expect(w.broker.messages.map((message) => [message.subject, JSON.parse(message.payload).payload])).toEqual([[viewSubject("cursor", "note"), { id: "mine", status: "done" }]]);
	});

	test("Given a grant is revoked, when the next event is projected, then it is withheld.", async () => {
		const w = await granted();
		record(await w.h.act(OPERATOR, VIEW, w.key, "revoke"));
		await w.h.observe(event("after", "g1"));
		expect(w.broker.messages).toHaveLength(0);
	});
});
