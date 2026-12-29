import { describe, expect, test } from "bun:test";
import { PresenceBoard, type WorkItemInput } from "./presence.ts";
import { evaluate, restoreUnqueued, WORK_DIRECTIVE_MAX, type WorkDriftMemory, workDriftFromEnv } from "./work-drift.ts";

const MINUTE = 60_000;
const settings = workDriftFromEnv({});
const item = (over: Partial<WorkItemInput> = {}): WorkItemInput => ({ id: "t1", text: "port the parser", status: "in_progress", ...over });

function session() {
	let now = 0;
	let memory: WorkDriftMemory = new Map();
	const board = new PresenceBoard(() => now);
	return {
		publish(...items: WorkItemInput[]) {
			board.publish("omp", { repo: "o/r", session_id: "s1", files: [], intent: "", items }, 86_400);
		},
		at(minutes: number) {
			now = minutes * MINUTE;
			const result = evaluate(board.who({}), now, settings, memory);
			memory = result.memory;
			return result.findings;
		},
	};
}

describe("work drift", () => {
	test("an unchanged in_progress item is redirected at the stall time, then once every two hours", () => {
		const s = session();
		s.publish(item());
		expect(s.at(44)).toEqual([]);
		const [finding] = s.at(45);
		expect(finding).toMatchObject({ surface: "omp", session_id: "s1", item_id: "t1" });
		expect(finding?.directive).toContain("mark the item done");
		s.publish(item());
		expect(s.at(46)).toEqual([]);
		expect(s.at(164)).toEqual([]);
		expect(s.at(165)).toHaveLength(1);
	});

	test("an updated item that stalls again waits out the two hours", () => {
		const s = session();
		s.publish(item());
		s.at(0);
		expect(s.at(45)).toHaveLength(1);
		s.publish(item({ text: "port the lexer" }));
		expect(s.at(100)).toEqual([]);
		expect(s.at(165)).toHaveLength(1);
	});

	test("removing and re-adding an item does not reset its rate limit", () => {
		const s = session();
		s.publish(item());
		expect(s.at(45)).toHaveLength(1);
		s.publish();
		s.at(46);
		s.publish(item());
		expect(s.at(100)).toEqual([]);
	});

	test("finished, blocked and pending items never drift", () => {
		const s = session();
		s.publish(item({ id: "a", status: "completed" }), item({ id: "b", status: "blocked" }), item({ id: "c", status: "pending" }));
		expect(s.at(600)).toEqual([]);
	});

	test("a directive that was not queued comes due again on the next pass", () => {
		const board = new PresenceBoard(() => 0);
		board.publish("omp", { repo: "o/r", session_id: "s1", files: [], intent: "", items: [item()], steering_session_id: "ls_x" }, 86_400);
		const first = evaluate(board.who({}), 45 * MINUTE, settings);
		expect(first.findings[0]?.steering_session_id).toBe("ls_x");
		const memory = restoreUnqueued(first.memory, new Map(), first.findings);
		const second = evaluate(board.who({}), 46 * MINUTE, settings, memory);
		expect(second.findings).toHaveLength(1);
		expect(evaluate(board.who({}), 47 * MINUTE, settings, second.memory).findings).toEqual([]);
	});

	test("the directive stays within its bound", () => {
		const s = session();
		s.publish(item({ text: "x".repeat(5000) }));
		expect(s.at(45)[0]?.directive.length).toBe(WORK_DIRECTIVE_MAX);
	});

	test("stall minutes: default 45, clamped, a bad value falls back", () => {
		expect(settings.stallMs).toBe(45 * MINUTE);
		expect(workDriftFromEnv({ SUBSTRATE_WORK_STALL_MINUTES: "10" }).stallMs).toBe(10 * MINUTE);
		expect(workDriftFromEnv({ SUBSTRATE_WORK_STALL_MINUTES: "soon" }).stallMs).toBe(45 * MINUTE);
		expect(workDriftFromEnv({ SUBSTRATE_WORK_STALL_MINUTES: "99999" }).stallMs).toBe(1440 * MINUTE);
	});
});
