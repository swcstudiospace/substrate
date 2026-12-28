import { describe, expect, test } from "bun:test";
import { ledgerEvent, OMP, read, record, SUBJECT, OPERATOR, type World, world } from "./fixtures.testkit.ts";
import { SCHEMA, schemaModule, type SchemaData } from "./schema.ts";
import { UPCAST, upcastModule, type UpcastData } from "./upcast.ts";

interface Field {
	name: string;
	type: "string" | "number";
	required: boolean;
}

const make = () => world((broker) => [schemaModule(broker.source), upcastModule(broker.source)]);

async function publishSchema(w: World, version: number, fields: Field[], upcast?: { fields: { from: string; to: string }[]; defaults: Record<string, string> }) {
	const created = record(await w.h.create<SchemaData>(OPERATOR, SCHEMA, { subject: SUBJECT, version, fields, ...(upcast === undefined ? {} : { upcast }) }));
	record(await w.h.act(OPERATOR, SCHEMA, created.key, "propose"));
	return read<SchemaData>(w.h, SCHEMA, created.key);
}

const id: Field = { name: "id", type: "string", required: true };
const count: Field = { name: "count", type: "number", required: true };

describe("CF-EVENTS-01 schema registry", () => {
	test("Given a change that removes a required field, when proposed, then it is rejected with the consumers affected.", async () => {
		const w = make();
		w.broker.addConsumer("reader", { filter: SUBJECT });
		expect((await publishSchema(w, 1, [id, count])).state).toBe("active");
		const next = await publishSchema(w, 2, [id]);
		expect(next.state).toBe("rejected");
		expect(next.data.consumersAffected).toEqual(["reader"]);
	});

	test("Given an invalid payload, when published in shadow, then it is delivered and a violation is recorded.", async () => {
		const w = make();
		await publishSchema(w, 1, [id, count]);
		w.broker.addConsumer("reader", { filter: SUBJECT });
		w.broker.append(SUBJECT, { id: "e1", count: "three" }, "m1");
		await w.h.sweep();
		expect(await w.broker.pull("reader", SUBJECT, 10)).toHaveLength(1);
		expect(w.emitted.map((event) => event.payload)).toEqual([{ action: "events.schema.violated", subject: SUBJECT, version: 1, eventId: "e1", path: "count", problem: "expected number, got string" }]);
	});
});

describe("CF-EVENTS-07 upcasting", () => {
	test("Given a version one event, when replayed to a version three reader, then it is converted in order.", async () => {
		const w = make();
		await publishSchema(w, 1, [id]);
		await publishSchema(w, 2, [id], { fields: [{ from: "who", to: "actor" }], defaults: {} });
		await publishSchema(w, 3, [id, count], { fields: [{ from: "actor", to: "author" }], defaults: { count: "1" } });
		const seq = w.broker.append(SUBJECT, { id: "e1", who: "ann" }, "e1");
		const created = record(await w.h.create<UpcastData>(OPERATOR, UPCAST, { eventId: "e1", subject: SUBJECT, targetVersion: 3, source: { seq } }));
		const done = await read<UpcastData>(w.h, UPCAST, created.key);
		expect(done.state).toBe("current");
		expect(done.data.result).toEqual({ id: "e1", author: "ann", count: 1, schema_version: 3 });
	});

	test("Given a missing required value, when converting, then it is parked and not guessed.", async () => {
		const w = make();
		await publishSchema(w, 1, [id]);
		await publishSchema(w, 2, [id, count]);
		const seq = w.broker.append(SUBJECT, { id: "e1" }, "e1");
		const created = record(await w.h.create<UpcastData>(OPERATOR, UPCAST, { eventId: "e1", subject: SUBJECT, targetVersion: 2, source: { seq } }));
		const done = await read<UpcastData>(w.h, UPCAST, created.key);
		expect(done.state).toBe("unconvertible");
		expect(done.data.result).toBeNull();
		expect(done.data.failure?.reason).toContain("count");
		expect(w.broker.messages[0]?.payload).toBe(JSON.stringify({ id: "e1" }));
	});

	test("a surface converts only a ledger event of the repository it names, never a stream sequence", async () => {
		const stored = ledgerEvent("e9", 0, { repo: "acme/app", payload: { id: "e9" } });
		const w = world((broker) => [schemaModule(broker.source), upcastModule(broker.source)], [stored]);
		await publishSchema(w, 1, [id]);
		const input = { eventId: "e9", subject: SUBJECT, targetVersion: 1 };
		w.broker.append(SUBJECT, { id: "e9" }, "e9");
		expect(await w.h.create(OMP, UPCAST, { ...input, source: { seq: 1 } })).toMatchObject({ ok: false, code: "dataplane.refused" });
		expect(await w.h.create(OMP, UPCAST, { ...input, source: { sessionId: "s1" } })).toMatchObject({ ok: false, code: "dataplane.refused" });
		expect(await w.h.create(OMP, UPCAST, { ...input, repo: "acme/other", source: { sessionId: "s1" } })).toMatchObject({ ok: false, code: "dataplane.refused" });
		expect(record(await w.h.create(OMP, UPCAST, { ...input, repo: "acme/app", source: { sessionId: "s1" } })).repo).toBe("acme/app");
	});
});

