/** The STATE reflect queue: what the docs plane cannot take yet waits, and every drop is logged. */
import { describe, expect, test } from "bun:test";
import type { StateIngestOutcome, StateReflectDocument } from "./state-ingest.ts";
import { STATE_REFLECT_MAX_ATTEMPTS, STATE_REFLECT_QUEUE_MAX, STATE_REFLECT_RETRY_MS, StateReflectQueue, stateReflectDocumentName } from "./state-reflect-queue.ts";

function doc(name: string, content = "body"): StateReflectDocument {
	return {
		name,
		content,
		source_url: `file:///wt/${name}`,
		commit: "c".repeat(64),
		graph_id: "g",
		phase: "1",
		provenance: { worktree: "/wt", project: "p", agent: "substrate", session: "planning-refresh", event: "planning-changed", content_hash: "c".repeat(64) },
	};
}

const OK: StateIngestOutcome = { ok: true, track_id: "t", doc_ids: ["d"] };
const BUSY: StateIngestOutcome = { ok: false, reason: "lightrag delete busy", last_good: null, retryable: true, busy: true };
const STALLED: StateIngestOutcome = { ok: false, reason: "old copy not gone yet", last_good: null, retryable: true };
const REFUSED: StateIngestOutcome = { ok: false, reason: "state-ingest refused", last_good: null };

describe("StateReflectQueue", () => {
	test("a busy plane keeps every document and the next flush delivers them", async () => {
		const sent: string[] = [];
		let busy = true;
		let clock = 0;
		const queue = new StateReflectQueue(async (d) => {
			sent.push(d.name);
			return busy ? BUSY : OK;
		}, () => {}, () => clock);
		queue.add(doc("a"));
		queue.add(doc("b"));
		await queue.flush();
		expect(sent).toEqual(["a"]);
		expect(queue.size).toBe(2);
		busy = false;
		clock = STATE_REFLECT_RETRY_MS;
		await queue.flush();
		expect(sent).toEqual(["a", "a", "b"]);
		expect(queue.size).toBe(0);
	});

	test("a stall on one document does not hold up the rest, and it is not offered again within the retry gap", async () => {
		const sent: string[] = [];
		const queue = new StateReflectQueue(async (d) => {
			sent.push(d.name);
			return d.name === "a" ? STALLED : OK;
		}, () => {}, () => 0);
		queue.add(doc("a"));
		queue.add(doc("b"));
		await queue.flush();
		await queue.flush();
		expect(sent).toEqual(["a", "b"]);
		expect(queue.size).toBe(1);
	});

	test("adding a waiting document again keeps its retry gap, and a changed one is sent once it is due", async () => {
		const sent: string[] = [];
		let clock = 0;
		const queue = new StateReflectQueue(async (d) => {
			sent.push(d.content);
			return STALLED;
		}, () => {}, () => clock);
		queue.add(doc("a", "one"));
		await queue.flush();
		queue.add(doc("a", "one"));
		queue.add(doc("a", "two"));
		await queue.flush();
		expect(sent).toEqual(["one"]);
		clock = STATE_REFLECT_RETRY_MS;
		await queue.flush();
		expect(sent).toEqual(["one", "two"]);
	});

	test("a version replaced while in flight is not charged to the newer one", async () => {
		const lines: string[] = [];
		const sent: string[] = [];
		const queue: StateReflectQueue = new StateReflectQueue(async (d) => {
			sent.push(d.content);
			if (d.content === "old") {
				queue.add(doc("a", "new"));
				return STALLED;
			}
			return OK;
		}, (line) => lines.push(line));
		queue.add(doc("a", "old"));
		expect(await queue.flush()).toBe(false);
		expect(await queue.flush()).toBe(true);
		expect(sent).toEqual(["old", "new"]);
		expect(lines).toEqual([]);
	});

	test("a path cannot start a log line of its own", async () => {
		const lines: string[] = [];
		const queue = new StateReflectQueue(async () => ({ ok: false, reason: "no\r\nforged", last_good: null }), (line) => lines.push(line));
		queue.add(doc("a\n[substrate] forged"));
		await queue.flush();
		expect(lines).toEqual(["[substrate] state reflect failed a [substrate] forged — no forged\n"]);
	});

	test("paths that flatten alike still have different document names", () => {
		expect(stateReflectDocumentName("c:.planning/phases/a/b/1-SUMMARY.md")).not.toBe(stateReflectDocumentName("c:.planning/phases/a__b/1-SUMMARY.md"));
		expect(stateReflectDocumentName("c:.planning/STATE.md")).toMatch(/^state-reflect:c:\.planning__STATE\.md:[0-9a-f]{16}$/);
	});

	test("a newer version replaces the one waiting", async () => {
		const contents: string[] = [];
		const queue = new StateReflectQueue(async (d) => {
			contents.push(d.content);
			return OK;
		}, () => {});
		queue.add(doc("a", "old"));
		queue.add(doc("a", "new"));
		await queue.flush();
		expect(contents).toEqual(["new"]);
	});

	test("a refusal that cannot succeed is dropped, logged and does not hold up the rest", async () => {
		const lines: string[] = [];
		const queue = new StateReflectQueue(async (d) => (d.name === "a" ? REFUSED : OK), (line) => lines.push(line));
		queue.add(doc("a"));
		queue.add(doc("b"));
		await queue.flush();
		expect(queue.size).toBe(0);
		expect(lines).toEqual(["[substrate] state reflect failed a — state-ingest refused\n"]);
	});

	test("attempts and size are bounded, and each drop is logged", async () => {
		const lines: string[] = [];
		let clock = 0;
		const queue = new StateReflectQueue(async () => BUSY, (line) => lines.push(line), () => clock);
		queue.add(doc("a"));
		for (let pass = 0; pass < STATE_REFLECT_MAX_ATTEMPTS; pass++) {
			clock = pass * STATE_REFLECT_RETRY_MS;
			await queue.flush();
		}
		expect(queue.size).toBe(0);
		expect(lines.at(-1)).toContain("failed a");
		for (let index = 0; index <= STATE_REFLECT_QUEUE_MAX; index++) queue.add(doc(`d${index}`));
		expect(queue.size).toBe(STATE_REFLECT_QUEUE_MAX);
		expect(lines.at(-1)).toContain("dropped d0 — queue full");
	});
});
