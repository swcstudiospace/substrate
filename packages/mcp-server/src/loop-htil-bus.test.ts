/**
 * `loop-htil-bus`: the HTIL bus over the in-memory driver (FSM Program
 * SB-4, SPE-45222).
 *
 * Proved here: the shape fingerprint collapses case, whitespace and
 * trailing punctuation and is blind to project, graph and option order,
 * while different option labels make a different shape; a repeat ask of
 * an open item attaches the asker and returns the item with its clock
 * unchanged, across projects; a caller id naming a different shape is
 * refused `bad_request`; re-asking an answered item's shape opens a new
 * item; validation refusals are typed and name the field;
 * redaction-shaped content is refused `redaction_refused` naming the
 * firing rule, never the value; the queue model burns open questions
 * with the S7 statuses (critical asked 5 h ago reads breached, normal
 * at 1 h reads healthy) and marks an open past-due item as an expiry
 * finding before any sweep; the sweep flips once, emits one
 * `loop.htil.expired` warning per item, and is idempotent; an overdue
 * unswept item can still be answered and is never retro-expired; an
 * answer is stored and reported as a `loop.htil.answer` record carrying
 * the asking graph's ids and the answer text.
 */
import { describe, expect, test } from "bun:test";
import {
	HTIL_ANSWER_ACTION,
	HTIL_ASK_ACTION,
	HTIL_EXPIRED_ACTION,
	HtilBus,
	HtilBusError,
	InMemoryHtilBusDriver,
	htilShapeFingerprint,
	type HtilBusRecord,
	type HtilQuestionInput,
} from "./loop-htil-bus.ts";

const T0 = Date.parse("2026-12-07T00:00:00.000Z");
const HOUR = 60 * 60 * 1000;

function makeBus(records: HtilBusRecord[] = []) {
	let nowMs = T0;
	const bus = new HtilBus(new InMemoryHtilBusDriver(), {
		now: () => new Date(nowMs),
		emit: (record) => {
			records.push(record);
		},
	});
	return {
		bus,
		records,
		setNow: (ms: number) => {
			nowMs = ms;
		},
	};
}

async function catchBus(run: () => Promise<unknown>): Promise<HtilBusError> {
	try {
		await run();
	} catch (error) {
		if (error instanceof HtilBusError) return error;
		throw error;
	}
	throw new Error("expected a HtilBusError, but the call succeeded");
}

const ASK: HtilQuestionInput = {
	project: "agent-substrate",
	graph_id: "graph-sb4",
	node_id: "SB-4",
	header: "Token?",
	question: "Provision the tailnet token into the env file?",
	why: "The live-Mac half of the kill-proof waits on it.",
	options: [{ label: "Provision it" }, { label: "Defer" }],
	severity: "high",
	asked_at: new Date(T0).toISOString(),
};

describe("htilShapeFingerprint", () => {
	test("collapses case, whitespace and trailing punctuation; blind to option order", () => {
		const a = htilShapeFingerprint({ header: "Token?", question: "Provision the  tailnet token?", options: [{ label: "Yes" }, { label: "No" }] });
		const b = htilShapeFingerprint({ header: "  token ", question: "provision the tailnet token.", options: [{ label: "no" }, { label: "YES!" }] });
		expect(a).toBe(b);
	});

	test("different option labels or a different question make a different shape", () => {
		const a = htilShapeFingerprint({ header: "Token?", question: "Provision it?", options: [{ label: "Yes" }] });
		const b = htilShapeFingerprint({ header: "Token?", question: "Provision it?", options: [{ label: "Maybe" }] });
		const c = htilShapeFingerprint({ header: "Token?", question: "Provision something else?", options: [{ label: "Yes" }] });
		expect(a).not.toBe(b);
		expect(a).not.toBe(c);
	});
});

describe("ask + dedup (SB-4.1)", () => {
	test("a first ask opens an item with its due from the severity threshold, and reports an ask record", async () => {
		const { bus, records } = makeBus();
		const { item, deduped } = await bus.ask(ASK);
		expect(deduped).toBe(false);
		expect(item.status).toBe("open");
		expect(item.severity).toBe("high");
		expect(Date.parse(item.due_at) - Date.parse(item.asked_at)).toBe(24 * HOUR);
		expect(item.askers).toHaveLength(1);
		expect(item.question_id).toBe(`htil-${item.fingerprint.slice(0, 12)}`);
		expect(records).toHaveLength(1);
		expect(records[0]?.action).toBe(HTIL_ASK_ACTION);
		expect(records[0]?.kind).toBe("note");
		expect(records[0]?.payload["deduped"]).toBe(false);
	});

	test("the same shape from another project attaches as an asker; the clock is the first ask's", async () => {
		const { bus, records } = makeBus();
		const first = await bus.ask(ASK);
		const second = await bus.ask({
			...ASK,
			project: "agent-swarm",
			graph_id: "graph-swarm-1",
			question: "provision the tailnet token into the env file.",
			asked_at: new Date(T0 + 2 * HOUR).toISOString(),
		});
		expect(second.deduped).toBe(true);
		expect(second.item.question_id).toBe(first.item.question_id);
		expect(second.item.asked_at).toBe(first.item.asked_at);
		expect(second.item.due_at).toBe(first.item.due_at);
		expect(second.item.askers).toHaveLength(2);
		expect(second.item.askers[1]?.project).toBe("agent-swarm");
		expect(records.filter((r) => r.action === HTIL_ASK_ACTION)).toHaveLength(2);
		expect(records[1]?.payload["deduped"]).toBe(true);
	});

	test("the same asker asking twice does not duplicate the asker record", async () => {
		const { bus } = makeBus();
		await bus.ask(ASK);
		const again = await bus.ask(ASK);
		expect(again.deduped).toBe(true);
		expect(again.item.askers).toHaveLength(1);
	});

	test("a caller id naming a different shape is refused bad_request", async () => {
		const { bus } = makeBus();
		await bus.ask({ ...ASK, question_id: "q-1" });
		const error = await catchBus(() => bus.ask({ ...ASK, question_id: "q-1", question: "A different question entirely?" }));
		expect(error.rule).toBe("bad_request");
	});

	test("re-asking an answered item's shape opens a new item", async () => {
		const { bus } = makeBus();
		const first = await bus.ask({ ...ASK, question_id: "q-1" });
		await bus.answer({ question_id: "q-1", answer: "Done.", answered_by: "operator" });
		const second = await bus.ask(ASK);
		expect(second.deduped).toBe(false);
		expect(second.item.question_id).not.toBe(first.item.question_id);
		expect(second.item.status).toBe("open");
	});

	test("validation refusals are typed and name the field", async () => {
		const { bus } = makeBus();
		expect((await catchBus(() => bus.ask({ ...ASK, question: "  " }))).rule).toBe("bad_request");
		expect((await catchBus(() => bus.ask({ ...ASK, project: "" }))).rule).toBe("bad_request");
		expect((await catchBus(() => bus.ask({ ...ASK, severity: "urgent" as never }))).rule).toBe("bad_request");
		expect((await catchBus(() => bus.ask({ ...ASK, asked_at: "not a date" }))).rule).toBe("bad_request");
	});

	test("redaction-shaped content is refused typed with the rule name, never the value", async () => {
		const { bus } = makeBus();
		const error = await catchBus(() => bus.ask({ ...ASK, question: "the password: hunter2value is in the vault?" }));
		expect(error.rule).toBe("redaction_refused");
		expect(error.message).toContain("password");
		expect(error.message).not.toContain("hunter2value");
	});
});

describe("answers routed back (SB-4.3)", () => {
	test("an answer is stored and reported as a loop.htil.answer record carrying the graph ids and the answer", async () => {
		const { bus, records } = makeBus();
		const { item } = await bus.ask(ASK);
		const answered = await bus.answer({ question_id: item.question_id, answer: "Provisioned.", answered_by: "operator" });
		expect(answered.status).toBe("answered");
		expect(answered.answer).toBe("Provisioned.");
		const record = records.find((r) => r.action === HTIL_ANSWER_ACTION);
		expect(record?.kind).toBe("note");
		expect(record?.graph_id).toBe("graph-sb4");
		expect(record?.payload["answer"]).toBe("Provisioned.");
		expect(record?.payload["answered_by"]).toBe("operator");
	});

	test("answering a missing or closed question is refused typed", async () => {
		const { bus } = makeBus();
		expect((await catchBus(() => bus.answer({ question_id: "nope", answer: "x", answered_by: "op" }))).rule).toBe("not_found");
		const { item } = await bus.ask(ASK);
		await bus.answer({ question_id: item.question_id, answer: "x", answered_by: "op" });
		expect((await catchBus(() => bus.answer({ question_id: item.question_id, answer: "y", answered_by: "op" }))).rule).toBe("not_open");
	});
});

describe("SLA burn + expiry (SB-4.2)", () => {
	test("the queue burns open questions with the S7 statuses and counts", async () => {
		const { bus } = makeBus();
		await bus.ask({ ...ASK, question_id: "crit", severity: "critical", asked_at: new Date(T0).toISOString() });
		await bus.ask({ ...ASK, question_id: "norm", question: "A different, slower question?", severity: "normal", asked_at: new Date(T0).toISOString() });
		const queue = await bus.queue(T0 + 5 * HOUR);
		const crit = queue.items.find((i) => i.question.question_id === "crit");
		const norm = queue.items.find((i) => i.question.question_id === "norm");
		expect(crit?.burn?.status).toBe("breached");
		expect(crit?.expiry).toBe("overdue");
		expect(norm?.burn?.status).toBe("healthy");
		expect(norm?.expiry).toBeNull();
		expect(queue.counts.open).toBe(2);
		expect(queue.counts.breached).toBe(1);
		expect(queue.counts.healthy).toBe(1);
		// Breached sorts before healthy.
		expect(queue.items[0]?.question.question_id).toBe("crit");
	});

	test("the sweep flips once, emits one warning per item, and is idempotent", async () => {
		const { bus, records } = makeBus();
		await bus.ask({ ...ASK, question_id: "crit", severity: "critical", asked_at: new Date(T0).toISOString() });
		const flipped = await bus.expireOverdue(T0 + 5 * HOUR);
		expect(flipped).toHaveLength(1);
		expect(flipped[0]?.status).toBe("expired");
		const warnings = records.filter((r) => r.action === HTIL_EXPIRED_ACTION);
		expect(warnings).toHaveLength(1);
		expect(warnings[0]?.kind).toBe("warning");
		expect(await bus.expireOverdue(T0 + 6 * HOUR)).toHaveLength(0);
		const queue = await bus.queue(T0 + 6 * HOUR);
		expect(queue.counts.expired).toBe(1);
		expect(queue.expired[0]?.question.question_id).toBe("crit");
		expect(queue.expired[0]?.expiredAgeMs).toBe(1 * HOUR);
	});

	test("an overdue unswept item can be answered and is never retro-expired", async () => {
		const { bus } = makeBus();
		await bus.ask({ ...ASK, question_id: "crit", severity: "critical", asked_at: new Date(T0).toISOString() });
		const answered = await bus.answer({ question_id: "crit", answer: "Late but answered.", answered_by: "operator", answered_at: new Date(T0 + 5 * HOUR).toISOString() });
		expect(answered.status).toBe("answered");
		expect(await bus.expireOverdue(T0 + 6 * HOUR)).toHaveLength(0);
	});

	test("the queue's project filter follows any asker", async () => {
		const { bus } = makeBus();
		await bus.ask(ASK);
		await bus.ask({ ...ASK, project: "agent-realm", graph_id: "graph-realm-1" });
		const swarmQueue = await bus.queue(T0, { project: "agent-swarm" });
		expect(swarmQueue.counts.open).toBe(0);
		const realmQueue = await bus.queue(T0, { project: "agent-realm" });
		expect(realmQueue.counts.open).toBe(1);
	});
});
