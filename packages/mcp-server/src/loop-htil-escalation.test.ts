/**
 * HTIL escalation fabric (F19, SPE-51527) at the bus: routing recorded on the first ask, the answer lock, escalation (severity,
 * clock, widened answerers, one finding), and the escalating sweep that never applies a default. Pure in-memory driver; no network.
 */
import { describe, expect, test } from "bun:test";
import { askersFromJsonb, HTIL_ESCALATED_ACTION, HtilBus, htilEventInput, HtilBusError, InMemoryHtilBusDriver, nextSeverity, routeMembers, type HtilBusRecord, type HtilQuestionInput } from "./loop-htil-bus.ts";

const T0 = Date.parse("2026-12-07T00:00:00.000Z");
const HOUR = 60 * 60 * 1000;

function makeBus() {
	let nowMs = T0;
	const records: HtilBusRecord[] = [];
	const bus = new HtilBus(new InMemoryHtilBusDriver(), { now: () => new Date(nowMs), emit: (record) => void records.push(record) });
	return {
		bus,
		records,
		setNow: (ms: number) => {
			nowMs = ms;
		},
	};
}

const ASK: HtilQuestionInput = { project: "agent-substrate", graph_id: "g1", header: "Token?", question: "Provision the tailnet token?", severity: "normal", default: "Defer", asked_at: new Date(T0).toISOString() };

async function refused(run: () => Promise<unknown>): Promise<HtilBusError> {
	try {
		await run();
	} catch (error) {
		if (error instanceof HtilBusError) return error;
		throw error;
	}
	throw new Error("expected a HtilBusError");
}

describe("routing", () => {
	test("route_to is recorded on the first ask, deduplicated and bounded; a repeat ask does not change it", async () => {
		const { bus } = makeBus();
		const { item } = await bus.ask({ ...ASK, route_to: ["muse", "omp", "muse"] });
		expect(item.askers[0]?.route).toEqual({ route_to: ["muse", "omp"], escalated_to: [], level: 0, escalated_at: null, reason: null });
		const again = await bus.ask({ ...ASK, project: "other", graph_id: "g2", route_to: ["hermes"] });
		expect(again.deduped).toBe(true);
		expect(routeMembers((await bus.get(item.question_id)) ?? item)).toEqual(["muse", "omp"]);
		expect((await refused(() => bus.ask({ ...ASK, header: "Other?", route_to: Array.from({ length: 9 }, (_, i) => `s${i}`) }))).rule).toBe("bad_request");
	});

	test("the route survives the jsonb round trip, and a question without one has none", () => {
		const stored = JSON.stringify([{ project: "p", graph_id: "g", node_id: "", question_id: "q", asked_at: "t", route: { route_to: ["muse"], escalated_to: ["omp"], level: 2, escalated_at: "t2", reason: "r" } }]);
		expect(askersFromJsonb(stored)[0]?.route).toEqual({ route_to: ["muse"], escalated_to: ["omp"], level: 2, escalated_at: "t2", reason: "r" });
		expect(askersFromJsonb(JSON.stringify([{ project: "p", graph_id: "g", question_id: "q", asked_at: "t" }]))[0]?.route).toBeUndefined();
	});
});

describe("answer lock (routing on)", () => {
	test("an operator or a routed surface may answer; any other surface is refused and nothing changes", async () => {
		const { bus } = makeBus();
		const { item } = await bus.ask({ ...ASK, route_to: ["muse"] });
		expect((await refused(() => bus.answer({ question_id: item.question_id, answer: "Provision", answered_by: "hermes" }, { lock: { isOperator: false } }))).rule).toBe("forbidden");
		expect((await bus.get(item.question_id))?.status).toBe("open");
		const answered = await bus.answer({ question_id: item.question_id, answer: "Provision", answered_by: "muse" }, { lock: { isOperator: false } });
		expect(answered.status).toBe("answered");
	});

	test("an unrouted question is operator-only under the lock", async () => {
		const { bus } = makeBus();
		const { item } = await bus.ask(ASK);
		expect((await refused(() => bus.answer({ question_id: item.question_id, answer: "x", answered_by: "muse" }, { lock: { isOperator: false } }))).rule).toBe("forbidden");
		expect((await bus.answer({ question_id: item.question_id, answer: "x", answered_by: "omp" }, { lock: { isOperator: true } })).status).toBe("answered");
	});

	test("without the lock the answer rule is today's: any answerer", async () => {
		const { bus } = makeBus();
		const { item } = await bus.ask({ ...ASK, route_to: ["muse"] });
		expect((await bus.answer({ question_id: item.question_id, answer: "x", answered_by: "hermes" })).status).toBe("answered");
	});
});

describe("escalate", () => {
	test("severity rises, the clock restarts at the new threshold, `to` may answer, and one finding is emitted", async () => {
		const { bus, records, setNow } = makeBus();
		const { item } = await bus.ask({ ...ASK, route_to: ["muse"] });
		setNow(T0 + 80 * HOUR);
		const escalated = await bus.escalate({ question_id: item.question_id, escalated_by: "muse", isOperator: false, to: ["hermes"], reason: "blocked a day" });
		expect(escalated.severity).toBe("high");
		expect(Date.parse(escalated.due_at)).toBe(T0 + 80 * HOUR + 24 * HOUR);
		expect(escalated.askers[0]?.route).toMatchObject({ route_to: ["muse"], escalated_to: ["hermes"], level: 1, reason: "blocked a day" });
		const finding = records.filter((record) => record.action === HTIL_ESCALATED_ACTION);
		expect(finding).toHaveLength(1);
		expect(finding[0]).toMatchObject({ kind: "warning", question_id: item.question_id, payload: { from_severity: "normal", to_severity: "high", level: 1, escalated_by: "muse" } });
		expect((await bus.answer({ question_id: item.question_id, answer: "ok", answered_by: "hermes" }, { lock: { isOperator: false } })).status).toBe("answered");
	});

	test("a surface the question is not routed to, and a closed question, are refused", async () => {
		const { bus } = makeBus();
		const { item } = await bus.ask({ ...ASK, route_to: ["muse"] });
		expect((await refused(() => bus.escalate({ question_id: item.question_id, escalated_by: "hermes", isOperator: false }))).rule).toBe("forbidden");
		await bus.answer({ question_id: item.question_id, answer: "x", answered_by: "muse" });
		expect((await refused(() => bus.escalate({ question_id: item.question_id, escalated_by: "omp", isOperator: true }))).rule).toBe("not_open");
		expect((await refused(() => bus.escalate({ question_id: "nope", escalated_by: "omp", isOperator: true }))).rule).toBe("not_found");
	});

	test("severity steps normal, high, critical and stays critical", async () => {
		expect(["normal", "high", "critical"].map((severity) => nextSeverity(severity as "normal"))).toEqual(["high", "critical", "critical"]);
	});
});

describe("sweepEscalating", () => {
	test("an overdue question escalates once per window; a critical overdue one expires; a default is never applied", async () => {
		const { bus, records, setNow } = makeBus();
		const normal = (await bus.ask({ ...ASK, route_to: ["muse"] })).item;
		const critical = (await bus.ask({ ...ASK, header: "Crit?", severity: "critical" })).item;
		setNow(T0 + 5 * HOUR);
		const first = await bus.sweepEscalating(T0 + 5 * HOUR);
		expect(first.escalated.map((item) => item.question_id)).toEqual([]);
		expect(first.expired.map((item) => item.question_id)).toEqual([critical.question_id]);
		setNow(T0 + 80 * HOUR);
		const second = await bus.sweepEscalating(T0 + 80 * HOUR);
		expect(second.escalated.map((item) => item.question_id)).toEqual([normal.question_id]);
		const again = await bus.sweepEscalating(T0 + 80 * HOUR);
		expect(again.escalated).toEqual([]);
		const row = await bus.get(normal.question_id);
		expect(row).toMatchObject({ status: "open", severity: "high", answer: null });
		expect(records.filter((record) => record.action === HTIL_ESCALATED_ACTION)).toHaveLength(1);
	});
});

describe("ledger events (SPE-51559)", () => {
	test("every record of a question lands in that question's own session, and different questions never share one", async () => {
		const { bus, records, setNow } = makeBus();
		const a = (await bus.ask({ ...ASK, route_to: ["muse"] })).item;
		const b = (await bus.ask({ ...ASK, header: "Other?" })).item;
		await bus.answer({ question_id: b.question_id, answer: "x", answered_by: "omp" });
		setNow(T0 + 80 * HOUR);
		await bus.escalate({ question_id: a.question_id, escalated_by: "muse", isOperator: false });
		const events = records.map((record) => htilEventInput("omp", record));
		expect(events.length).toBeGreaterThanOrEqual(4);
		for (const event of events) expect(event.session_id).toMatch(/^htil:/);
		expect(new Set(events.filter((event) => event.session_id === `htil:${a.question_id}`).map((event) => event.payload?.["action"]))).toEqual(new Set(["loop.htil.ask", HTIL_ESCALATED_ACTION]));
		expect(events.some((event) => event.session_id === `htil:${b.question_id}`)).toBe(true);
		expect(events[0]).toMatchObject({ surface: "omp", graph_id: "g1", payload: { runtime: "htil-bus" } });
	});
});
