import { describe, expect, test } from "bun:test";
import { routeEvent, routeMemory, routeReceipt } from "./bank-router.ts";
import { event, receiptEvent } from "./fixtures.testkit.ts";

describe("bank routing", () => {
	test("a receipt goes to its member's leaf and to tools", () => {
		expect(routeReceipt("swarm")).toEqual(["swarm", "tools"]);
		expect(routeEvent(receiptEvent())).toEqual(["substrate", "tools"]);
		expect(routeEvent(receiptEvent({}, { tool: "bash" }))).toEqual(["tools"]);
	});

	test("an invalid capture is routed nowhere", () => {
		expect(routeEvent(receiptEvent({}, { args_digest: "nope" }))).toEqual([]);
	});

	test("memory is routed by kind", () => {
		expect(routeMemory({ kind: "decision" })).toBe("decisions");
		expect(routeMemory({ kind: "warning" })).toBe("warnings");
		expect(routeMemory({ kind: "handoff" })).toBe("handoffs");
		expect(routeMemory({ kind: "todo" })).toBe("plans");
		expect(routeMemory({ kind: "fact" })).toBe("facts");
		expect(routeMemory({ kind: "fact", subject: "ci:cache" })).toBe("facts");
	});

	test("a subject prefix overrides the kind", () => {
		expect(routeMemory({ kind: "fact", subject: "lessons:ci:cache" })).toBe("lessons-learnt");
		expect(routeMemory({ kind: "warning", subject: "teachable:leases" })).toBe("teachable-moments");
		expect(routeMemory({ kind: "decision", subject: "research:recall" })).toBe("research");
		expect(routeMemory({ kind: "todo", subject: "docs:banks" })).toBe("docs");
	});

	test("a warning event also goes to observability", () => {
		expect(routeEvent(event({ kind: "warning" }))).toEqual(["observability"]);
		expect(routeEvent(event({ kind: "warning", payload: { action: "steering.queued" } }))).toEqual(["steering", "observability"]);
	});

	test("events are routed by action", () => {
		const route = (action: string) => routeEvent(event({ payload: { action } }));
		expect(route("steering.queued")).toEqual(["steering"]);
		expect(route("huddle.closed")).toEqual(["threads"]);
		expect(route("room.post")).toEqual(["threads"]);
		expect(route("loop.transition")).toEqual(["continuums"]);
		expect(route("gpc.verdict")).toEqual(["continuums"]);
		expect(route("anchor.reanchor")).toEqual(["ledger"]);
		expect(route("skills.sync")).toEqual(["skills"]);
		expect(route("memory.write")).toEqual([]);
		expect(routeEvent(event())).toEqual([]);
	});
});
