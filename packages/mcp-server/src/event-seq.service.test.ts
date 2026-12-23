/**
 * Per-aggregate sequence numbers (G5) through the emit path and `events_verify`, over a fake ledger: each event of a session carries its own
 * position, a caller cannot set it, a new process continues the count, an unnumbered tip starts a new run, and a skipped number fails the verdict.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const GRAPH = "ut-seq-graph-1";

class VerifyLedger extends FakeLedger {
	async readEvents() {
		return this.events.map((event) => ({ ...event, ts: Date.parse(event.ts), payload: JSON.stringify(event.payload) }));
	}
	async graphIngest() {
		return [];
	}
	async firstIngestMs() {
		return null;
	}
	async graphChainLeafHours() {
		return [];
	}
}

function world(flag: string | undefined, ledger: VerifyLedger = new VerifyLedger()) {
	const substrate = new Substrate(loadConfig(flag === undefined ? {} : { SUBSTRATE_EVENT_SEQ: flag }), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}

const note = (session: string, summary: string, payload: Record<string, unknown> = {}) => ({ surface: "omp" as const, kind: "note" as const, summary, session_id: session, graph_id: GRAPH, payload });
const seqs = (ledger: VerifyLedger, session: string) => ledger.events.filter((event) => event.session_id === session).map((event) => event.payload["_seq"]);

describe("numbering", () => {
	test("off: no _seq is added and a caller's own _seq is left alone", async () => {
		const { substrate, ledger } = world(undefined);
		await substrate.emit(note("s-one-0001", "first", { _seq: 99 }));
		await substrate.emit(note("s-one-0001", "second"));
		expect(seqs(ledger, "s-one-0001")).toEqual([99, undefined]);
	});

	test("on: a session counts from 0, another session counts on its own, and a caller can never set the number", async () => {
		const { substrate, ledger } = world("on");
		await substrate.emit(note("s-one-0001", "a", { _seq: 99 }));
		await substrate.emit(note("s-two-0002", "b"));
		await substrate.emit(note("s-one-0001", "c"));
		await substrate.emit(note("s-one-0001", "d"));
		expect(seqs(ledger, "s-one-0001")).toEqual([0, 1, 2]);
		expect(seqs(ledger, "s-two-0002")).toEqual([0]);
	});

	test("an event with no session is not numbered", async () => {
		const { substrate, ledger } = world("on");
		await substrate.emit({ surface: "omp", kind: "note", summary: "loose", payload: {} });
		expect(ledger.events[0]?.payload["_seq"]).toBeUndefined();
	});

	test("a new process over the same ledger continues the count from the stored tip", async () => {
		const first = world("on");
		await first.substrate.emit(note("s-one-0001", "a"));
		await first.substrate.emit(note("s-one-0001", "b"));
		const second = world("on", first.ledger);
		await second.substrate.emit(note("s-one-0001", "c"));
		expect(seqs(first.ledger, "s-one-0001")).toEqual([0, 1, 2]);
	});

	test("an unnumbered tip (written with the flag off) begins a new run at 0", async () => {
		const off = world(undefined);
		await off.substrate.emit(note("s-one-0001", "legacy a"));
		await off.substrate.emit(note("s-one-0001", "legacy b"));
		const on = world("on", off.ledger);
		await on.substrate.emit(note("s-one-0001", "numbered a"));
		await on.substrate.emit(note("s-one-0001", "numbered b"));
		expect(seqs(off.ledger, "s-one-0001")).toEqual([undefined, undefined, 0, 1]);
		const verdict = await on.substrate.verifyGraph(GRAPH, { anchors: false });
		expect(verdict.ok).toBe(true);
		expect(verdict.chain.seq?.sessions).toEqual([{ session_id: "s-one-0001", numbered: 2, first: 0, last: 1, runs: 1, gaps: 0 }]);
	});

	test("a tip whose number cannot be read refuses the emit and stores nothing, rather than restart the count", async () => {
		const first = world("on");
		await first.substrate.emit(note("s-one-0001", "a"));
		const second = world("on", first.ledger);
		first.ledger.tipSeq = async () => {
			throw new Error("ledger read timed out");
		};
		const result = await second.substrate.emit(note("s-one-0001", "b"));
		expect(result.stored).toBe(false);
		expect(result.error).toContain("sequence unreadable");
		expect(first.ledger.events).toHaveLength(1);
	});
});

describe("events_verify", () => {
	test("an unbroken numbering verifies and reports each session's head", async () => {
		const { substrate } = world("on");
		for (const summary of ["a", "b", "c"]) await substrate.emit(note("s-one-0001", summary));
		const verdict = await substrate.verifyGraph(GRAPH, { anchors: false });
		expect(verdict.ok).toBe(true);
		expect(verdict.chain.seq).toEqual({ sessions: [{ session_id: "s-one-0001", numbered: 3, first: 0, last: 2, runs: 1, gaps: 0 }], gaps: 0 });
	});

	test("a skipped number on a chain that still links fails the verdict, naming the event that proves it", async () => {
		const { substrate, ledger } = world("on");
		for (const summary of ["a", "b"]) await substrate.emit(note("s-one-0001", summary));
		const tip = ledger.events.at(-1);
		(substrate as unknown as { seqTips: Map<string, { hash: string; seq: number }> }).seqTips.set("s-one-0001", { hash: tip?.hash ?? "", seq: 10 });
		const jumped = await substrate.emit(note("s-one-0001", "c"));
		const verdict = await substrate.verifyGraph(GRAPH, { anchors: false });
		expect(verdict.ok).toBe(false);
		expect(verdict.chain).toMatchObject({ ok: false, brokenAt: jumped.event.id, reason: "sequence gap: expected 2, got 11" });
	});

	test("a graph with no numbered event carries no seq section", async () => {
		const { substrate } = world(undefined);
		await substrate.emit(note("s-one-0001", "a"));
		const verdict = await substrate.verifyGraph(GRAPH, { anchors: false });
		expect(verdict.ok).toBe(true);
		expect(verdict.chain.seq).toBeUndefined();
	});
});
