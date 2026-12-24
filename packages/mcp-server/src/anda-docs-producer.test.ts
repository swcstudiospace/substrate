/**
 * The doc-refresh producer (v1.17 phase 114, MF14): registration is inert when disabled, a cycle polls the
 * Greptime rows into refreshes through the injected ingest, a held poll leaves the cursor untouched, a spent
 * doc is held durably (and retried on demand) before the cursor advances, and the no-loss rule never stores
 * a cursor past an event still pending in the coalescer. Runs against recording fakes and a temp cursor file;
 * no Greptime, no network.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	DOC_REFRESH_JOB_NAME,
	DOC_REFRESH_POLL_INTERVAL_MS,
	registerDocRefreshProducer,
	retryHeldDocs,
	runDocRefreshPollCycle,
	runDocRefreshPollOnce,
	type DocRefreshCycleDeps,
} from "./anda-docs-producer.ts";
import type { JobRegistration, JobScheduler } from "./anda-sleep.ts";
import {
	DebounceCoalescer,
	DocRefresher,
	HeldDocStore,
	loadCursor,
	storeCursor,
	type GreptimeQuery,
	type SingleDocRefreshPlan,
} from "./planes/doc-refresh.ts";

function row(cursor: number, doc = "docs/runbook.md", repo: string | null = "substrate"): Record<string, unknown> {
	return { kind: "file.edit", ingested_at: cursor, doc, ...(repo === null ? {} : { repo }) };
}

function queryOf(rows: Array<Record<string, unknown>>, seenSince?: number[]): GreptimeQuery {
	return async (_sql, params) => {
		seenSince?.push(params.since);
		return rows;
	};
}

function tempHeld(): HeldDocStore {
	return new HeldDocStore(join(mkdtempSync(join(tmpdir(), "mf14-held-")), "held.json"));
}

function fastRefresher(ingest: DocRefreshCycleDeps["ingest"], held: HeldDocStore): DocRefresher {
	return new DocRefresher({ ingest, held, maxAttempts: 2, backoff: { base: 0, cap: 0 }, sleep: async () => {}, random: () => 0 });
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
			held: tempHeld(),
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
			held: tempHeld(),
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
			held: tempHeld(),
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
			held: tempHeld(),
			coalescer: new DebounceCoalescer({ windowMs: 0 }),
		});
		expect(outcome).toEqual({ held: true, events: 0, refreshed: 0, deadLettered: 0, cursor: 7 });
		expect(ingestCalls).toBe(0);
		expect(loadCursor(cursorPath)).toBe(7);
	});

	test("a failing ingest holds the doc, the cursor advances past it, and a retry releases it", async () => {
		const cursorPath = tempCursorPath();
		const held = tempHeld();
		let down = true;
		const ingest = async (): Promise<void> => {
			if (down) throw new Error("plane refused");
		};
		const deps: DocRefreshCycleDeps = {
			query: queryOf([row(10)]),
			cursorPath,
			ingest,
			held,
			coalescer: new DebounceCoalescer({ windowMs: 0 }),
			refresher: fastRefresher(ingest, held),
		};
		const outcome = await runDocRefreshPollCycle(deps);
		expect(outcome).toEqual({ held: false, events: 1, refreshed: 0, deadLettered: 1, cursor: 10 });
		expect(held.list()).toMatchObject([{ docKey: "substrate:docs/runbook.md", cursor: 10, attempts: 2 }]);
		expect(loadCursor(cursorPath)).toBe(10);

		down = false;
		expect(await retryHeldDocs(deps)).toMatchObject([{ docKey: "substrate:docs/runbook.md", outcome: "refreshed" }]);
		expect(held.list()).toEqual([]);
	});

	test("a doc that cannot be held keeps the cursor where it was", async () => {
		const cursorPath = tempCursorPath();
		storeCursor(cursorPath, 5);
		const held = tempHeld();
		writeFileSync(held.path, "not json");
		const failing = async (): Promise<void> => {
			throw new Error("plane refused");
		};
		const outcome = await runDocRefreshPollCycle({
			query: queryOf([row(10)]),
			cursorPath,
			ingest: failing,
			held,
			coalescer: new DebounceCoalescer({ windowMs: 0 }),
			refresher: fastRefresher(failing, held),
			report: () => {},
		});
		expect(outcome).toEqual({ held: true, events: 0, refreshed: 0, deadLettered: 0, cursor: 5 });
		expect(loadCursor(cursorPath)).toBe(5);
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
			held: tempHeld(),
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
			held: tempHeld(),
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
			held: tempHeld(),
		});
		expect(outcome).toEqual({ held: false, events: 1, refreshed: 1, deadLettered: 0, cursor: 10 });
		expect(plans.map((plan) => plan.docKey)).toEqual(["substrate:docs/runbook.md"]);
		expect(loadCursor(cursorPath)).toBe(10);
	});
});
