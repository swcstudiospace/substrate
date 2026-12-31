/**
 * The doc-refresh producer (v1.17 phase 114, MF14): registration is inert when disabled, a cycle polls the
 * Greptime rows into refreshes through the injected ingest, a held poll leaves the cursor untouched, a spent
 * doc dead-letters with its replay fields while the cursor still advances, and the no-loss rule never stores
 * a cursor past an event still pending in the coalescer. Runs against recording fakes and a temp cursor file;
 * no Greptime, no network.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	DOC_REFRESH_JOB_NAME,
	DOC_REFRESH_POLL_INTERVAL_MS,
	registerDocRefreshProducer,
	runDocRefreshPollCycle,
	runDocRefreshPollOnce,
	type DocRefreshCycleDeps,
} from "./anda-docs-producer.ts";
import type { JobRegistration, JobScheduler } from "./anda-sleep.ts";
import { DeadLetterStore } from "./event-dead-letter.ts";
import {
	DebounceCoalescer,
	DocRefresher,
	loadCursor,
	storeCursor,
	type GreptimeQuery,
	type SingleDocRefreshPlan,
} from "./planes/doc-refresh.ts";

let rowSeq = 0;

function row(cursor: number, doc = "docs/runbook.md", repo: string | null = "substrate"): Record<string, unknown> {
	rowSeq += 1;
	return { id: `evt-row-${rowSeq}`, ts: cursor, kind: "file.edit", ingested_at: cursor, doc, ...(repo === null ? {} : { repo }) };
}

/** The ids inside a statement's `IN (...)` list. Test ids carry no quotes, so a literal scan is exact. */
function quotedIds(sql: string): string[] {
	const open = sql.indexOf(" IN (");
	const close = sql.indexOf(")", open);
	return [...sql.slice(open + 5, close).matchAll(/'([^']*)'/g)].map((match) => match[1] ?? "");
}

/**
 * The rows as a fake two-table ledger: each row's `ingested_at` becomes its
 * ingest record, and each statement is answered the way production Greptime
 * would — window by cursor + LIMIT, anti-join by listed ids, fetch by ids.
 * `seenSince` records each poll's starting cursor (consecutive duplicates
 * collapsed: one poll issues several statements at the same cursor).
 */
function queryOf(rows: Array<Record<string, unknown>>, seenSince?: number[]): GreptimeQuery {
	const ingest = rows.map((r) => ({
		event_id: String(r["id"]),
		ingested_at: Number(r["ingested_at"]),
		event_ts: Number(r["ts"]),
	}));
	return async (sql, params) => {
		if (seenSince !== undefined && seenSince[seenSince.length - 1] !== params.since) seenSince.push(params.since);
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
			return rows.filter((r) => ids.includes(String(r["id"])));
		}
		throw new Error(`fake ledger: unmodelled statement: ${sql}`);
	};
}

function fastRefresher(ingest: DocRefreshCycleDeps["ingest"], deadLetter: DeadLetterStore): DocRefresher {
	return new DocRefresher({ ingest, deadLetter, maxAttempts: 2, backoff: { base: 0, cap: 0 }, sleep: async () => {}, random: () => 0 });
}

function tempCursorPath(): string {
	return join(mkdtempSync(join(tmpdir(), "mf14-producer-")), "doc-refresh-cursor.json");
}

class FakeScheduler implements JobScheduler {
	readonly registrations: Array<{ name: string; intervalMs: number }> = [];
	register(name: string, intervalMs: number): JobRegistration {
		this.registrations.push({ name, intervalMs });
		return { cancel: () => {} };
	}
}

describe("doc-refresh producer registration (phase 114, MF14)", () => {
	test("disabled: no registration reaches the scheduler", () => {
		const scheduler = new FakeScheduler();
		const registration = registerDocRefreshProducer(false, {
			scheduler,
			query: queryOf([]),
			cursorPath: tempCursorPath(),
			ingest: async () => {},
			deadLetter: new DeadLetterStore(),
		});
		expect(registration).toBeNull();
		expect(scheduler.registrations).toEqual([]);
	});

	test("enabled: registers the named job at the poll interval", () => {
		const scheduler = new FakeScheduler();
		const registration = registerDocRefreshProducer(true, {
			scheduler,
			query: queryOf([]),
			cursorPath: tempCursorPath(),
			ingest: async () => {},
			deadLetter: new DeadLetterStore(),
		});
		expect(registration).not.toBeNull();
		expect(scheduler.registrations).toEqual([{ name: DOC_REFRESH_JOB_NAME, intervalMs: DOC_REFRESH_POLL_INTERVAL_MS }]);
	});
});

describe("doc-refresh poll cycle (phase 114, MF14)", () => {
	test("events are coalesced, refreshed through the ingest, and the cursor is stored", async () => {
		const cursorPath = tempCursorPath();
		const plans: SingleDocRefreshPlan[] = [];
		const outcome = await runDocRefreshPollCycle({
			query: queryOf([row(10), row(11, "docs/adr.md")]),
			cursorPath,
			ingest: async (plan) => {
				plans.push(plan);
			},
			deadLetter: new DeadLetterStore(),
			coalescer: new DebounceCoalescer({ windowMs: 0 }),
		});
		expect(outcome).toEqual({ held: false, events: 2, refreshed: 2, deadLettered: 0, cursor: 11 });
		expect(plans.map((plan) => plan.docKey)).toEqual(["substrate:docs/runbook.md", "substrate:docs/adr.md"]);
		expect(loadCursor(cursorPath)).toBe(11);
	});

	test("a held poll leaves the cursor untouched and ingests nothing", async () => {
		const cursorPath = tempCursorPath();
		storeCursor(cursorPath, 7);
		let ingestCalls = 0;
		const outcome = await runDocRefreshPollCycle({
			query: async () => {
				throw new Error("greptime down");
			},
			cursorPath,
			ingest: async () => {
				ingestCalls += 1;
			},
			deadLetter: new DeadLetterStore(),
			coalescer: new DebounceCoalescer({ windowMs: 0 }),
		});
		expect(outcome).toEqual({ held: true, events: 0, refreshed: 0, deadLettered: 0, cursor: 7 });
		expect(ingestCalls).toBe(0);
		expect(loadCursor(cursorPath)).toBe(7);
	});

	test("a failing ingest dead-letters after its budget, the record carries the replay fields, and the cursor still advances", async () => {
		const cursorPath = tempCursorPath();
		const deadLetter = new DeadLetterStore();
		const failing = async (): Promise<void> => {
			throw new Error("plane refused");
		};
		const outcome = await runDocRefreshPollCycle({
			query: queryOf([row(10)]),
			cursorPath,
			ingest: failing,
			deadLetter,
			coalescer: new DebounceCoalescer({ windowMs: 0 }),
			refresher: fastRefresher(failing, deadLetter),
		});
		expect(outcome).toEqual({ held: false, events: 1, refreshed: 0, deadLettered: 1, cursor: 10 });
		expect(deadLetter.depth()).toBe(1);
		const record = deadLetter.records()[0];
		expect(record?.reason).toBe("exhausted");
		expect(record?.event.id).toBe("doc-refresh:substrate:docs/runbook.md:10");
		expect(record?.event.payload).toMatchObject({ docKey: "substrate:docs/runbook.md", cursor: 10, attempts: 2 });
		expect(loadCursor(cursorPath)).toBe(10);
	});

	test("no-loss: the stored cursor never passes an event still pending, and a later cycle delivers it", async () => {
		const cursorPath = tempCursorPath();
		storeCursor(cursorPath, 5);
		let at = 1_000_000;
		const coalescer = new DebounceCoalescer({ windowMs: 60_000, now: () => at });
		const plans: SingleDocRefreshPlan[] = [];
		const deps: DocRefreshCycleDeps = {
			query: queryOf([row(10)]),
			cursorPath,
			ingest: async (plan) => {
				plans.push(plan);
			},
			deadLetter: new DeadLetterStore(),
			coalescer,
		};
		const first = await runDocRefreshPollCycle(deps);
		expect(first.events).toBe(1);
		expect(first.refreshed).toBe(0);
		expect(loadCursor(cursorPath)).toBe(9);

		at += 61_000;
		const second = await runDocRefreshPollCycle({ ...deps, query: queryOf([]) });
		expect(second.refreshed).toBe(1);
		expect(plans.map((plan) => plan.docKey)).toEqual(["substrate:docs/runbook.md"]);
		expect(loadCursor(cursorPath)).toBe(10);
	});

	test("a restart resumes from the stored cursor: the next poll is asked from it", async () => {
		const cursorPath = tempCursorPath();
		const seenSince: number[] = [];
		const deps: DocRefreshCycleDeps = {
			query: queryOf([row(10)], seenSince),
			cursorPath,
			ingest: async () => {},
			deadLetter: new DeadLetterStore(),
			coalescer: new DebounceCoalescer({ windowMs: 0 }),
		};
		await runDocRefreshPollCycle(deps);
		await runDocRefreshPollCycle({ ...deps, query: queryOf([], seenSince) });
		expect(seenSince).toEqual([0, 10]);
	});

	test("the one-shot form drains the pending window: one call refreshes", async () => {
		const cursorPath = tempCursorPath();
		const plans: SingleDocRefreshPlan[] = [];
		const outcome = await runDocRefreshPollOnce({
			query: queryOf([row(10)]),
			cursorPath,
			ingest: async (plan) => {
				plans.push(plan);
			},
			deadLetter: new DeadLetterStore(),
		});
		expect(outcome).toEqual({ held: false, events: 1, refreshed: 1, deadLettered: 0, cursor: 10 });
		expect(plans.map((plan) => plan.docKey)).toEqual(["substrate:docs/runbook.md"]);
		expect(loadCursor(cursorPath)).toBe(10);
	});
});
