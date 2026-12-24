/** The STATE reflect queue: what the docs plane cannot take yet waits, and every drop is logged. */
import { describe, expect, test } from "bun:test";
import type { StateIngestOutcome, StateReflectDocument } from "./state-ingest.ts";
import { STATE_REFLECT_MAX_ATTEMPTS, STATE_REFLECT_QUEUE_MAX, StateReflectQueue } from "./state-reflect-queue.ts";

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
const BUSY: StateIngestOutcome = { ok: false, reason: "lightrag delete busy", last_good: null, retryable: true };
const REFUSED: StateIngestOutcome = { ok: false, reason: "state-ingest refused", last_good: null };

describe("StateReflectQueue", () => {
	test("a busy plane keeps every document, does not block later ones, and the next flush delivers them", async () => {
		const sent: string[] = [];
		let busy = true;
		const queue = new StateReflectQueue(async (d) => {
			sent.push(d.name);
			return busy ? BUSY : OK;
		}, () => {});
		queue.add(doc("a"));
		queue.add(doc("b"));
		await queue.flush();
		expect(sent).toEqual(["a", "b"]);
		expect(queue.size).toBe(2);
		busy = false;
		await queue.flush();
		expect(sent).toEqual(["a", "b", "a", "b"]);
		expect(queue.size).toBe(0);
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
		const queue = new StateReflectQueue(async () => BUSY, (line) => lines.push(line));
		queue.add(doc("a"));
		for (let pass = 0; pass < STATE_REFLECT_MAX_ATTEMPTS; pass++) await queue.flush();
		expect(queue.size).toBe(0);
		expect(lines.at(-1)).toContain("failed a");
		for (let index = 0; index <= STATE_REFLECT_QUEUE_MAX; index++) queue.add(doc(`d${index}`));
		expect(queue.size).toBe(STATE_REFLECT_QUEUE_MAX);
		expect(lines.at(-1)).toContain("dropped d0 — queue full");
	});
});
