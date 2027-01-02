/**
 * Phase 102 F3 proven against fakes: kind filtering, durable cursor
 * round-trip and restart resume, per-doc debounce/coalesce, F1-writer-only
 * re-ingest, bounded retries with backoff into the reused dead-letter store,
 * and fail-open polls. Fake-only — no live Greptime or LightRAG in tests.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DeadLetterStore } from "../event-dead-letter.ts";
import { outboxBackoffMs } from "../outbox-file.ts";
import {
	DebounceCoalescer,
	DEFAULT_DEBOUNCE_WINDOW_MS,
	DocRefresher,
	filterFileChangeKinds,
	loadCursor,
	pollAgentEvents,
	storeCursor,
	type DocRefreshEvent,
	type GreptimeQuery,
	type SingleDocRefreshPlan,
} from "./doc-refresh.ts";

const TRACER_ROW = { kind: "file-change", doc: "a.md", cursor: 42 };

function tempCursorPath(): string {
	return join(mkdtempSync(join(tmpdir(), "doc-refresh-")), "cursor.json");
}

interface FakeIngestRecord {
	event_id: string;
	ingested_at: number;
	event_ts: number;
}

/** The ids inside a statement's `IN (...)` list. Test ids carry no quotes, so a literal scan is exact. */
function quotedIds(sql: string): string[] {
	const open = sql.indexOf(" IN (");
	const close = sql.indexOf(")", open);
	return [...sql.slice(open + 5, close).matchAll(/'([^']*)'/g)].map((match) => match[1] ?? "");
}

/**
 * A fake two-table ledger — ingest records plus event rows — answering each
 * statement the way production Greptime would: the window read honours the
 * cursor and its LIMIT, the anti-join answers which listed ids hold a record
 * at or before the cursor, the fetch answers the listed event rows.
 */
function fakeLedger(
	ingest: FakeIngestRecord[],
	events: Array<Record<string, unknown>>,
	seen: { sql: string[]; since: number[] },
): GreptimeQuery {
	return async (sql: string, params: { since: number }) => {
		seen.sql.push(sql);
		seen.since.push(params.since);
		if (sql.includes('"event_ingest"')) {
			if (sql.includes('"event_id" IN')) {
				const ids = quotedIds(sql);
				return ingest
					.filter((record) => ids.includes(record.event_id) && record.ingested_at <= params.since)
					.map((record) => ({ event_id: record.event_id }));
			}
			const limit = Number(sql.match(/LIMIT (\d+)/)?.[1] ?? 500);
			const sorted = [...ingest].sort((a, b) => a.ingested_at - b.ingested_at || (a.event_id < b.event_id ? -1 : 1));
			const keyset = sql.match(/"event_id" > '([^']*)'/);
			const page =
				keyset === null
					? sorted.filter((record) => record.ingested_at > params.since)
					: sorted.filter((record) => {
							const at = Date.parse(sql.match(/"ingested_at" = '([^']*)'/)?.[1] ?? "");
							return record.ingested_at > at || (record.ingested_at === at && record.event_id > (keyset[1] ?? ""));
						});
			return page
				.slice(0, limit)
				.map((record) => ({ event_id: record.event_id, ingested_at: record.ingested_at, event_ts: record.event_ts }));
		}
		if (sql.includes('"agent_events"')) {
			const ids = quotedIds(sql);
			return events.filter((row) => ids.includes(String(row["id"])));
		}
		throw new Error(`fake ledger: unmodelled statement: ${sql}`);
	};
}

function setupClock(start = 0): { now: () => number; advance: (ms: number) => void } {
	let at = start;
	return { now: () => at, advance(ms: number): void { at += ms; } };
}

function setupIngest(failuresBeforeSuccess: number, calls: SingleDocRefreshPlan[]): {
	ingest: (plan: SingleDocRefreshPlan) => Promise<void>;
} {
	let failuresLeft = failuresBeforeSuccess;
	return {
		ingest: async (plan: SingleDocRefreshPlan) => {
			calls.push(plan);
			if (failuresLeft > 0) {
				failuresLeft -= 1;
				throw new Error("lightrag ingest unavailable");
			}
		},
	};
}

describe("filterFileChangeKinds", () => {
	test("keeps file/change kinds, drops everything else, sorts by cursor", () => {
		const events = filterFileChangeKinds([
			{ kind: "prompt", doc: "skip.md", cursor: 3 },
			{ kind: "file.edit", doc: "b.md", cursor: 9 },
			TRACER_ROW,
			{ kind: "session.start", doc: "skip2.md", cursor: 1 },
			{ kind: "file.edit", path: "c.md", repo: "r1", cursor: 7 },
		]);
		expect(events).toEqual([
			{ docKey: "r1:c.md", cursor: 7 },
			{ docKey: "b.md", cursor: 9 },
			{ docKey: "a.md", cursor: 42 },
		]);
	});

	test("reads the doc key from payload objects and JSON payload strings", () => {
		const events = filterFileChangeKinds([
			{ kind: "file.edit", cursor: 1, payload: { path: "p.md" } },
			{ kind: "file-change", cursor: 2, payload: JSON.stringify({ doc: "q.md" }) },
			{ kind: "file.edit", cursor: 3, payload: "not-json" },
			{ kind: "file.edit", cursor: 4 },
		]);
		expect(events).toEqual([
			{ docKey: "p.md", cursor: 1 },
			{ docKey: "q.md", cursor: 2 },
		]);
	});
});

describe("pollAgentEvents + durable cursor", () => {
	const TRACER_INGEST: FakeIngestRecord[] = [{ event_id: "evt-tracer", ingested_at: 42, event_ts: 40 }];
	const TRACER_EVENT_ROW = { id: "evt-tracer", ts: 40, kind: "file-change", payload: { doc: "a.md" } };

	test("tracer: one fake ledger event flows poll -> filter -> storeCursor", async () => {
		const seen = { sql: [] as string[], since: [] as number[] };
		const result = await pollAgentEvents(fakeLedger(TRACER_INGEST, [TRACER_EVENT_ROW], seen), { since: 0 });
		expect(result.held).toBe(false);
		expect(result.events).toEqual([{ docKey: "a.md", cursor: 42 }]);
		expect(result.cursor).toBe(42);
		expect(seen.sql.some((sql) => sql.includes('"event_ingest"'))).toBe(true);
		expect(seen.sql.some((sql) => sql.includes('"agent_events"'))).toBe(true);
		expect(seen.since).toEqual([0, 0, 0]);

		const path = tempCursorPath();
		storeCursor(path, result.cursor);
		expect(loadCursor(path)).toBe(42);
	});

	test("restart resumes from the stored cursor with no re-delivery", async () => {
		const path = tempCursorPath();
		storeCursor(path, 42);
		const resumed = loadCursor(path);
		const seen = { sql: [] as string[], since: [] as number[] };
		const result = await pollAgentEvents(
			fakeLedger(
				[...TRACER_INGEST, { event_id: "evt-b", ingested_at: 43, event_ts: 41 }],
				[TRACER_EVENT_ROW, { id: "evt-b", ts: 41, kind: "file.edit", payload: { doc: "b.md" } }],
				seen,
			),
			{ since: resumed },
		);
		expect(result.events).toEqual([{ docKey: "b.md", cursor: 43 }]);
		expect(result.cursor).toBe(43);
		expect(seen.since[0]).toBe(42);
	});

	test("missing or malformed cursor files fall back fail-open", () => {
		expect(loadCursor(join(tmpdir(), "doc-refresh-no-such-dir", "cursor.json"))).toBe(0);
		expect(loadCursor(tempCursorPath(), 7)).toBe(7);
	});

	test("query failure resolves held: cursor not advanced, no ingest call", async () => {
		const query: GreptimeQuery = async () => {
			throw new Error("greptime unreachable");
		};
		const result = await pollAgentEvents(query, { since: 42 });
		expect(result).toEqual({ events: [], cursor: 42, held: true });
	});

	test("a backdated event (old ts, fresh ingested_at) is delivered: the cursor rides ingestion order, not ts", async () => {
		const seen = { sql: [] as string[], since: [] as number[] };
		const result = await pollAgentEvents(
			fakeLedger(
				[{ event_id: "evt-old", ingested_at: 5_000, event_ts: 10 }],
				[{ id: "evt-old", ts: 10, kind: "file.edit", payload: { path: "old.md" } }],
				seen,
			),
			{ since: 100 },
		);
		expect(result).toEqual({ events: [{ docKey: "old.md", cursor: 5_000 }], cursor: 5_000, held: false });
	});

	test("a retry record after the cursor never re-delivers an event first ingested before it", async () => {
		const seen = { sql: [] as string[], since: [] as number[] };
		const result = await pollAgentEvents(
			fakeLedger(
				[
					{ event_id: "evt-retry", ingested_at: 10, event_ts: 9 },
					{ event_id: "evt-retry", ingested_at: 99, event_ts: 9 },
				],
				[{ id: "evt-retry", ts: 9, kind: "file.edit", payload: { doc: "retry.md" } }],
				seen,
			),
			{ since: 42 },
		);
		expect(result.events).toEqual([]);
		// The dropped retry still advances the cursor: it was SEEN in the window.
		expect(result.cursor).toBe(99);
		expect(result.held).toBe(false);
	});

	test("non-file records advance the cursor with zero events", async () => {
		const seen = { sql: [] as string[], since: [] as number[] };
		const result = await pollAgentEvents(
			fakeLedger(
				[{ event_id: "evt-note", ingested_at: 77, event_ts: 70 }],
				[{ id: "evt-note", ts: 70, kind: "note", payload: { doc: "n.md" } }],
				seen,
			),
			{ since: 0 },
		);
		expect(result).toEqual({ events: [], cursor: 77, held: false });
	});

	test("a window larger than one page is read through by keyset paging, and the cursor lands on maxSeen", async () => {
		const ingest: FakeIngestRecord[] = Array.from({ length: 600 }, (_, i) => ({
			event_id: `evt-${i}`,
			ingested_at: 1_000 + i,
			event_ts: 900 + i,
		}));
		const seen = { sql: [] as string[], since: [] as number[] };
		const result = await pollAgentEvents(fakeLedger(ingest, [], seen), { since: 0 });
		expect(result.events).toEqual([]);
		expect(result.cursor).toBe(1_599);
		const windows = seen.sql.filter((sql) => sql.includes('"event_ingest"') && !sql.includes('"event_id" IN'));
		expect(windows.length).toBe(2);
	});

	test("a single millisecond beyond the per-poll bound leaves the cursor at maxSeen - 1: delivered every cycle, pinned until the burst passes", async () => {
		const ingest: FakeIngestRecord[] = Array.from({ length: 5_001 }, (_, i) => ({
			event_id: `evt-${String(i).padStart(4, "0")}`,
			ingested_at: 2_000,
			event_ts: 1_500,
		}));
		const seen = { sql: [] as string[], since: [] as number[] };
		const result = await pollAgentEvents(fakeLedger(ingest, [], seen), { since: 0 });
		expect(result.held).toBe(false);
		expect(result.cursor).toBe(1_999);
	});

	test("events inside one millisecond are delivered in id order, whatever order the fetch returns", async () => {
		const seen = { sql: [] as string[], since: [] as number[] };
		const result = await pollAgentEvents(
			fakeLedger(
				[
					{ event_id: "evt-a", ingested_at: 30, event_ts: 20 },
					{ event_id: "evt-b", ingested_at: 30, event_ts: 21 },
				],
				[
					{ id: "evt-b", ts: 21, kind: "file.edit", payload: { doc: "b.md" } },
					{ id: "evt-a", ts: 20, kind: "file.edit", payload: { doc: "a.md" } },
				],
				seen,
			),
			{ since: 0 },
		);
		expect(result.events).toEqual([
			{ docKey: "a.md", cursor: 30 },
			{ docKey: "b.md", cursor: 30 },
		]);
	});

	test("an invalid cursor value fails open as held instead of throwing out of the poll", async () => {
		const seen = { sql: [] as string[], since: [] as number[] };
		const result = await pollAgentEvents(fakeLedger([], [], seen), { since: Number.NaN });
		expect(result.held).toBe(true);
		expect(result.events).toEqual([]);
	});

	test("a malformed row between pages is skipped while the window reads through", async () => {
		const ingest: FakeIngestRecord[] = [
			...Array.from({ length: 500 }, (_, i) => ({
				event_id: `evt-${String(i).padStart(4, "0")}`,
				ingested_at: 2_000,
				event_ts: 1_900,
			})),
			{ event_id: 42 as unknown as string, ingested_at: 2_001, event_ts: 1_901 },
			{ event_id: "evt-late", ingested_at: 2_002, event_ts: 1_902 },
		];
		const seen = { sql: [] as string[], since: [] as number[] };
		const result = await pollAgentEvents(
			fakeLedger(ingest, [{ id: "evt-late", ts: 1_902, kind: "file.edit", payload: { doc: "late.md" } }], seen),
			{ since: 0 },
		);
		expect(result).toEqual({ events: [{ docKey: "late.md", cursor: 2_002 }], cursor: 2_002, held: false });
	});

	test("a window row with no readable event_id is skipped and counted as seen; the poll is not held", async () => {
		const seen = { sql: [] as string[], since: [] as number[] };
		const malformed = { event_id: null, ingested_at: 55, event_ts: 50 } as unknown as FakeIngestRecord;
		const result = await pollAgentEvents(
			fakeLedger(
				[malformed, { event_id: "evt-ok", ingested_at: 56, event_ts: 51 }],
				[{ id: "evt-ok", ts: 51, kind: "file.edit", payload: { doc: "ok.md" } }],
				seen,
			),
			{ since: 0 },
		);
		expect(result).toEqual({ events: [{ docKey: "ok.md", cursor: 56 }], cursor: 56, held: false });
	});
});

describe("DebounceCoalescer", () => {
	test("5 rapid events for one doc collapse to a single due item with the latest cursor", () => {
		const clock = setupClock();
		const coalescer = new DebounceCoalescer({ windowMs: DEFAULT_DEBOUNCE_WINDOW_MS, now: clock.now });
		for (let cursor = 1; cursor <= 5; cursor += 1) {
			clock.advance(1_000);
			coalescer.observe({ docKey: "a.md", cursor });
		}
		expect(coalescer.due()).toEqual([]);
		clock.advance(DEFAULT_DEBOUNCE_WINDOW_MS);
		expect(coalescer.due()).toEqual([{ docKey: "a.md", cursor: 5 }]);
		expect(coalescer.size()).toBe(0);
	});

	test("distinct docs go due independently; window expiry allows a second call", () => {
		const clock = setupClock();
		const coalescer = new DebounceCoalescer({ windowMs: 60_000, now: clock.now });
		coalescer.observe({ docKey: "a.md", cursor: 1 });
		coalescer.observe({ docKey: "b.md", cursor: 2 });
		clock.advance(60_000);
		const due = coalescer.due().sort((a, b) => (a.docKey < b.docKey ? -1 : 1));
		expect(due).toEqual([
			{ docKey: "a.md", cursor: 1 },
			{ docKey: "b.md", cursor: 2 },
		]);
		coalescer.observe({ docKey: "a.md", cursor: 3 });
		clock.advance(60_000);
		expect(coalescer.due()).toEqual([{ docKey: "a.md", cursor: 3 }]);
	});
});

describe("DocRefresher", () => {
	test("coalesced burst reaches the F1 writer once as a single-doc plan", async () => {
		const clock = setupClock();
		const coalescer = new DebounceCoalescer({ windowMs: 60_000, now: clock.now });
		for (let cursor = 1; cursor <= 5; cursor += 1) coalescer.observe({ docKey: "a.md", cursor });
		clock.advance(60_000);

		const calls: SingleDocRefreshPlan[] = [];
		const refresher = new DocRefresher({ ingest: setupIngest(0, calls).ingest, deadLetter: new DeadLetterStore() });
		const outcomes = await refresher.refreshDue(coalescer.due());
		expect(calls).toEqual([{ docKey: "a.md", cursor: 5 }]);
		expect(outcomes).toEqual([{ docKey: "a.md", outcome: "refreshed", cursor: 5, attempts: 1 }]);
	});

	test("transient failures retry with the event-buffer backoff, then succeed", async () => {
		const delays: number[] = [];
		const calls: SingleDocRefreshPlan[] = [];
		const refresher = new DocRefresher({
			ingest: setupIngest(2, calls).ingest,
			deadLetter: new DeadLetterStore(),
			sleep: async (ms: number) => void delays.push(ms),
			random: () => 0.5,
		});
		const outcome = await refresher.refreshDoc("a.md", 42);
		expect(outcome).toEqual({ docKey: "a.md", outcome: "refreshed", cursor: 42, attempts: 3 });
		expect(calls).toHaveLength(3);
		expect(delays).toEqual([
			outboxBackoffMs(0, { base: 2_000, cap: 300_000 }, () => 0.5),
			outboxBackoffMs(1, { base: 2_000, cap: 300_000 }, () => 0.5),
		]);
	});

	test("exhausted retries record one replayable DLQ record and nothing is silently dropped", async () => {
		const deadLetter = new DeadLetterStore();
		const calls: SingleDocRefreshPlan[] = [];
		const refresher = new DocRefresher({
			ingest: setupIngest(Number.MAX_SAFE_INTEGER, calls).ingest,
			deadLetter,
			maxAttempts: 3,
			sleep: async () => undefined,
		});
		const outcome = await refresher.refreshDoc("a.md", 42);
		expect(outcome).toEqual({ docKey: "a.md", outcome: "dead-lettered", cursor: 42, attempts: 3 });
		expect(calls).toHaveLength(3);

		const records = deadLetter.records();
		expect(records).toHaveLength(1);
		const record = records[0];
		if (record === undefined) throw new Error("expected one DLQ record");
		expect(record.reason).toBe("exhausted");
		expect(record.attempts).toBe(3);
		expect(record.last_reason).toBe("lightrag ingest unavailable");
		const payload = record.event.payload as Record<string, unknown>;
		expect(payload["docKey"]).toBe("a.md");
		expect(payload["cursor"]).toBe(42);
		expect(record.event_hash).toBe(record.event.hash);
	});

	test("a hung ingest is aborted and dead-lettered, and later docs still refresh", async () => {
		const deadLetter = new DeadLetterStore();
		const signals: AbortSignal[] = [];
		const refresher = new DocRefresher({
			ingest: (plan, signal) => {
				if (plan.docKey !== "hung.md") return Promise.resolve();
				if (signal !== undefined) signals.push(signal);
				return new Promise<void>(() => {});
			},
			deadLetter,
			maxAttempts: 2,
			attemptTimeoutMs: 5,
			sleep: async () => undefined,
		});
		const outcomes = await refresher.refreshDue([
			{ docKey: "hung.md", cursor: 1 },
			{ docKey: "b.md", cursor: 2 },
		]);
		expect(outcomes).toEqual([
			{ docKey: "hung.md", outcome: "dead-lettered", cursor: 1, attempts: 2 },
			{ docKey: "b.md", outcome: "refreshed", cursor: 2, attempts: 1 },
		]);
		expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
		expect(deadLetter.records()[0]?.last_reason).toBe("ingest exceeded 5 ms");
	});

	test("refresh outcomes carry the F5 handoff fields", async () => {
		const calls: SingleDocRefreshPlan[] = [];
		const refresher = new DocRefresher({ ingest: setupIngest(0, calls).ingest, deadLetter: new DeadLetterStore() });
		const [outcome] = await refresher.refreshDue([{ docKey: "a.md", cursor: 42 } as DocRefreshEvent]);
		if (outcome === undefined) throw new Error("expected one outcome");
		expect(Object.keys(outcome).sort()).toEqual(["attempts", "cursor", "docKey", "outcome"]);
	});
});
