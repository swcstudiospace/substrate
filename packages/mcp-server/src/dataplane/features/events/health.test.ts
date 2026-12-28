import { describe, expect, test } from "bun:test";
import { EVENT_SUBJECT_PREFIX } from "../../../event-outbox.ts";
import { FABRIC_SUBJECT_PREFIX } from "../../../planes/nats.ts";
import { OutboxShedGate } from "../../../fabric/outbox-shed.ts";
import { PREFETCH_SUBJECT } from "../../../recall-prefetch.ts";
import { OPERATOR, read, record, START, SUBJECT, world } from "./fixtures.testkit.ts";
import { LAG, type LagAdmission, lagAdmission, lagModule, POLICY, type PolicyData, policyModule } from "./health.ts";

function setup() {
	const admission: LagAdmission = lagAdmission();
	const w = world((broker) => [policyModule(broker.source), lagModule(broker.source, admission)]);
	return { ...w, admission };
}

const policy = { stream: "FABRIC", subjects: [`${FABRIC_SUBJECT_PREFIX}>`], maxAgeSeconds: 604_800, duplicateWindowSeconds: 120, maxBytes: 1_073_741_824 };

describe("CF-EVENTS-05 policy audit", () => {
	test("Given retention shorter than the longest consumer outage budget, when audited, then it is flagged as data loss risk.", async () => {
		const w = setup();
		const created = record(await w.h.create(OPERATOR, POLICY, { ...policy, outageBudgetSeconds: 1_000_000 }));
		await w.h.sweep();
		const audited = await read<PolicyData>(w.h, POLICY, created.key);
		expect(audited.state).toBe("drifted");
		expect(audited.data.drift.map((entry) => [entry.field, entry.severity])).toEqual([["retention", "data_loss_risk"]]);
	});

	test("Given the broker is down, when audited, then the result is unreachable.", async () => {
		const w = setup();
		const created = record(await w.h.create(OPERATOR, POLICY, policy));
		await w.h.sweep();
		expect((await read(w.h, POLICY, created.key)).state).toBe("compliant");
		w.broker.down = true;
		expect(await w.h.query(OPERATOR, POLICY, "audit", { key: created.key })).toEqual({ ok: true, result: { result: "unreachable" } });
		await w.h.sweep();
		expect((await read(w.h, POLICY, created.key)).state).toBe("unreachable");
	});
});

async function behind(priority: "optional" | "essential") {
	const w = setup();
	w.broker.addConsumer("projection", { filter: SUBJECT });
	for (let i = 0; i < 10; i++) w.broker.append(SUBJECT, { id: `e${i}` }, `m${i}`);
	const created = record(await w.h.create(OPERATOR, LAG, { consumer: "projection", maxPending: 2, maxAgeSeconds: 3_600, priority, windowStart: new Date(START).toISOString() }));
	await w.h.sweep();
	expect((await read(w.h, LAG, created.key)).state).toBe("lagging");
	w.advance(180_000);
	await w.h.sweep();
	return { ...w, key: created.key };
}

const optional = `${FABRIC_SUBJECT_PREFIX}view.projection.note`;

describe("CF-EVENTS-08 lag budget", () => {
	test("Given an optional projection falls behind, when the budget is passed, then optional traffic is sampled and counted.", async () => {
		const w = await behind("optional");
		expect((await read(w.h, LAG, w.key)).state).toBe("shedding");
		let admitted = 0;
		for (let i = 0; i < 20; i++) if (await w.admission.admit(w.h.features, "projection", optional)) admitted += 1;
		expect(admitted).toBe(2);
		expect(w.admission.counts()).toEqual({ projection: 18 });
	});

	test("the relay's gate defers derived subjects a shedding consumer takes, and never authoritative ones", async () => {
		const w = setup();
		w.broker.addConsumer("warmer", { filter: `${FABRIC_SUBJECT_PREFIX}>` });
		for (let i = 0; i < 10; i++) w.broker.append(SUBJECT, { id: `e${i}` }, `m${i}`);
		record(await w.h.create(OPERATOR, LAG, { consumer: "warmer", maxPending: 2, maxAgeSeconds: 3_600, priority: "optional", sampleEvery: 5, windowStart: new Date(START).toISOString() }));
		const gate = new OutboxShedGate({ optional: (subject) => w.admission.admitSubject(subject) });
		expect(gate.admits(PREFETCH_SUBJECT)).toBe(true);
		await w.h.sweep();
		w.advance(180_000);
		await w.h.sweep();
		let admitted = 0;
		for (let i = 0; i < 10; i++) if (gate.admits(PREFETCH_SUBJECT)) admitted += 1;
		expect(admitted).toBe(2);
		expect(w.admission.counts()).toEqual({ warmer: 8 });
		expect(gate.admits("fabric.lease.claim")).toBe(true);
		expect(w.admission.admitSubject(`${EVENT_SUBJECT_PREFIX}note`)).toBe(true);
	});

	test("Given essential events, when shedding, then none is dropped.", async () => {
		const w = await behind("optional");
		for (let i = 0; i < 20; i++) expect(await w.admission.admit(w.h.features, "projection", `${EVENT_SUBJECT_PREFIX}note`)).toBe(true);
		const essential = await behind("essential");
		expect((await read(essential.h, LAG, essential.key)).state).toBe("lagging");
		for (let i = 0; i < 20; i++) expect(await essential.admission.admit(essential.h.features, "projection", optional)).toBe(true);
	});
});
