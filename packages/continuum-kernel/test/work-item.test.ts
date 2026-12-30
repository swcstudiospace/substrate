import { describe, expect, test } from "bun:test";
import { advanceWorkItem, type WorkItemEvent, type WorkItemState } from "../src/index.ts";

const run = (events: WorkItemEvent[], from: WorkItemState = "pending") => events.reduce(advanceWorkItem, from);
const report = (status: "pending" | "in_progress" | "completed" | "blocked", changed = true): WorkItemEvent => ({ type: "PUBLISH", status, changed });
const tick = (stalled: boolean, redirectDue = true): WorkItemEvent => ({ type: "TICK", stalled, redirectDue });

describe("work item lifecycle", () => {
	test("stalls, is steered, and returns to in_progress only on a changed report", () => {
		const steered = run([report("in_progress"), tick(true), { type: "STEERED" }]);
		expect(steered).toBe("steered");
		expect(run([report("in_progress", false)], steered)).toBe("steered");
		expect(run([report("in_progress")], steered)).toBe("in_progress");
		expect(run([report("completed")], steered)).toBe("completed");
	});

	test("only an in_progress item drifts, and a steered one drifts again only when a redirect is due", () => {
		for (const status of ["pending", "completed", "blocked"] as const) expect(run([report(status), tick(true)])).toBe(status);
		expect(run([tick(true, false)], "steered")).toBe("steered");
		expect(run([tick(true)], "steered")).toBe("drifting");
		expect(run([{ type: "STEERED" }], "in_progress")).toBe("in_progress");
	});

	test("a finished item can be reopened", () => {
		expect(run([report("completed"), report("in_progress")])).toBe("in_progress");
	});
});
