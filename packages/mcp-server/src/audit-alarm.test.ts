import { describe, expect, test } from "bun:test";
import { AUDIT_ALARM_TOOL_MAX, createAuditUnwrittenAlarm } from "./audit-alarm.ts";
import type { OutboxMessage } from "./fabric-outbox.ts";

function harness(enqueue: ((message: OutboxMessage) => Promise<boolean>) | null = async () => true) {
	const messages: OutboxMessage[] = [];
	const lines: string[] = [];
	let clock = 1_000_000;
	const alarm = createAuditUnwrittenAlarm({
		enqueue:
			enqueue === null
				? null
				: async (message) => {
						messages.push(message);
						return enqueue(message);
					},
		now: () => clock,
		windowMs: 600_000,
		stderr: (line) => void lines.push(line),
	});
	return {
		alarm,
		messages,
		lines,
		advance: (ms: number) => {
			clock += ms;
		},
	};
}

describe("createAuditUnwrittenAlarm", () => {
	test("the first unwritten record in a window alarms on stderr and the outbox", async () => {
		const h = harness();
		h.alarm.report({ tool: "memory_search", surface: "muse" });
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(h.lines).toHaveLength(1);
		expect(h.lines[0]).toContain("memory_search");
		expect(h.messages).toHaveLength(1);
		expect(h.messages[0]?.subject).toBe("fabric.alert.audit.unwritten");
		expect(h.messages[0]?.payload).toMatchObject({ suppressed_since_last: 0 });
	});

	test("further records inside the window are counted, not alarmed, and the count rides the next alarm", async () => {
		const h = harness();
		h.alarm.report({ tool: "memory_search", surface: "muse" });
		h.alarm.report({ tool: "events_query", surface: "muse" });
		h.alarm.report({ tool: "events_query", surface: "omp" });
		expect(h.messages).toHaveLength(1);
		h.advance(600_001);
		h.alarm.report({ tool: "graph_get", surface: "muse" });
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(h.messages).toHaveLength(2);
		expect(h.messages[1]?.payload).toMatchObject({ suppressed_since_last: 2 });
		expect(h.lines[1]).toContain("2 further unwritten");
	});

	test("without an outbox the stderr alarm still fires", () => {
		const h = harness(null);
		h.alarm.report({ tool: "memory_search", surface: "muse" });
		expect(h.lines).toHaveLength(1);
		expect(h.lines[0]).toContain("no fabric alert sent");
		expect(h.messages).toHaveLength(0);
	});

	test("a failing outbox never throws and does not re-alarm at call rate", async () => {
		const h = harness(async () => {
			throw new Error("outbox down");
		});
		expect(() => h.alarm.report({ tool: "memory_search", surface: "muse" })).not.toThrow();
		await new Promise((resolve) => setTimeout(resolve, 0));
		h.alarm.report({ tool: "memory_search", surface: "muse" });
		expect(h.messages).toHaveLength(1);
		h.advance(600_001);
		h.alarm.report({ tool: "graph_get", surface: "muse" });
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(h.messages).toHaveLength(2);
		// The failed alert's own record and the one counted after it ride the next alarm.
		expect(h.messages[1]?.payload).toMatchObject({ suppressed_since_last: 2 });
	});

	test("an enqueue that throws synchronously never throws out of report and keeps its count", async () => {
		const messages: OutboxMessage[] = [];
		let clock = 1_000_000;
		let fail = true;
		const alarm = createAuditUnwrittenAlarm({
			enqueue: (message) => {
				if (fail) throw new Error("transaction refused");
				messages.push(message);
				return Promise.resolve(true);
			},
			now: () => clock,
			windowMs: 600_000,
			stderr: () => undefined,
		});
		expect(() => alarm.report({ tool: "memory_search", surface: "muse" })).not.toThrow();
		fail = false;
		clock += 600_001;
		alarm.report({ tool: "graph_get", surface: "muse" });
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(messages).toHaveLength(1);
		expect(messages[0]?.payload).toMatchObject({ suppressed_since_last: 1 });
	});

	test("an enqueue that returns synchronously is counted once, not carried into the next alarm", () => {
		const messages: OutboxMessage[] = [];
		let clock = 1_000_000;
		const alarm = createAuditUnwrittenAlarm({
			enqueue: (message) => {
				messages.push(message);
				return true;
			},
			now: () => clock,
			windowMs: 600_000,
			stderr: () => undefined,
		});
		alarm.report({ tool: "memory_search", surface: "muse" });
		clock += 600_001;
		alarm.report({ tool: "graph_get", surface: "muse" });
		expect(messages).toHaveLength(2);
		expect(messages[1]?.payload).toMatchObject({ suppressed_since_last: 0 });
	});

	test("a tool name with control characters cannot forge extra journal lines", () => {
		const h = harness(null);
		h.alarm.report({ tool: "x\n[substrate] forged line\r", surface: "muse\n[substrate] forged surface\r" });
		expect(h.lines).toHaveLength(1);
		expect(h.lines[0]?.slice(0, -1)).not.toMatch(/[\r\n]/);
	});

	test("a lone surrogate in a tool or surface name is replaced, so the outbox insert is not refused", () => {
		const h = harness();
		h.alarm.report({ tool: "x\ud800y", surface: "muse\udc00" });
		expect(h.messages[0]?.payload).toMatchObject({ tool: "x?y", surface: "muse?" });
	});

	test("an enqueue that resolves false keeps its count, and an unwired outbox is named on stderr", async () => {
		const sent: OutboxMessage[] = [];
		const lines: string[] = [];
		let clock = 1_000_000;
		let outcome: boolean | null = false;
		const alarm = createAuditUnwrittenAlarm({
			enqueue: (message) => {
				if (outcome === true) sent.push(message);
				return outcome;
			},
			now: () => clock,
			windowMs: 600_000,
			stderr: (line) => void lines.push(line),
		});
		alarm.report({ tool: "memory_search", surface: "muse" });
		await new Promise((resolve) => setTimeout(resolve, 0));
		outcome = true;
		clock += 600_001;
		alarm.report({ tool: "graph_get", surface: "muse" });
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(sent).toHaveLength(1);
		expect(sent[0]?.payload).toMatchObject({ suppressed_since_last: 1 });
		outcome = null;
		clock += 600_001;
		alarm.report({ tool: "graph_get", surface: "muse" });
		expect(lines[2]).toContain("fabric outbox not wired");
	});

	test("a rejection that lands after a later window began is journalled, not folded into that window", async () => {
		let reject: (error: Error) => void = () => undefined;
		const pending = new Promise<boolean>((_, fail) => {
			reject = fail;
		});
		let first = true;
		const messages: OutboxMessage[] = [];
		const lines: string[] = [];
		let clock = 1_000_000;
		const alarm = createAuditUnwrittenAlarm({
			enqueue: (message) => {
				messages.push(message);
				if (first) {
					first = false;
					return pending;
				}
				return true;
			},
			now: () => clock,
			windowMs: 600_000,
			stderr: (line) => void lines.push(line),
		});
		alarm.report({ tool: "memory_search", surface: "muse" });
		clock += 600_001;
		alarm.report({ tool: "graph_get", surface: "muse" });
		reject(new Error("outbox down"));
		await new Promise((resolve) => setTimeout(resolve, 0));
		expect(lines.at(-1)).toContain("was not delivered; 1 unwritten record(s)");
		clock += 600_001;
		alarm.report({ tool: "graph_get", surface: "muse" });
		expect(messages[2]?.payload).toMatchObject({ suppressed_since_last: 0 });
	});

	test("a throwing stderr never escapes report nor the enqueue failure handler", async () => {
		const { promise: pending, reject } = Promise.withResolvers<boolean>();
		let first = true;
		let clock = 1_000_000;
		const alarm = createAuditUnwrittenAlarm({
			enqueue: () => {
				if (first) {
					first = false;
					return pending;
				}
				throw new Error("transaction refused");
			},
			now: () => clock,
			windowMs: 600_000,
			stderr: () => {
				throw new Error("EPIPE");
			},
		});
		const unhandled: unknown[] = [];
		const onUnhandled = (reason: unknown) => void unhandled.push(reason);
		process.on("unhandledRejection", onUnhandled);
		try {
			expect(() => alarm.report({ tool: "memory_search", surface: "muse" })).not.toThrow();
			clock += 600_001;
			expect(() => alarm.report({ tool: "graph_get", surface: "muse" })).not.toThrow();
			reject(new Error("outbox down"));
			// A macrotask turn, not a guessed delay: unhandledRejection is only emitted after the microtask queue drains.
			await new Promise((resolve) => setTimeout(resolve, 0));
			expect(unhandled).toHaveLength(0);
		} finally {
			process.off("unhandledRejection", onUnhandled);
		}
	});

	test("an oversized tool name is bounded in the alert payload", async () => {
		const h = harness();
		h.alarm.report({ tool: "t".repeat(10_000), surface: "muse" });
		await new Promise((resolve) => setTimeout(resolve, 0));
		const payload = h.messages[0]?.payload as { tool: string } | undefined;
		expect(payload?.tool.length).toBe(AUDIT_ALARM_TOOL_MAX + 1);
		expect(h.lines[0]?.length).toBeLessThan(400);
	});
});
