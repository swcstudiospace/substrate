/**
 * F36: the reverify backlog count, proven against a real Postgres.
 *
 * The predicate is server-clock work — `reverify_after <= now()` over the
 * `memory_reverify_idx` index — and a fake would only echo the SQL back. So
 * these tests skip unless a database is given, for the reason
 * `index-store.lease.test.ts` gives: mocking Postgres would mock the one thing
 * under test.
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test index-store.reverify
 *
 * Rows go in through the store's own claim/insert/finish primitives (the path
 * `recordDrillFact` uses); every row carries `MARKER` in its body and its
 * idempotency key, and `afterAll` removes them. The count is table-wide, so the
 * assertions are deltas against a baseline read, never absolute totals.
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IndexStore } from "./index-store.ts";
import type { NewMemoryEntry } from "./memory-write.ts";
import { defined } from "./test-support.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = Date.now().toString(36);
/** In every body and id this suite writes, so the cleanup can find them and nothing else. */
const MARKER = `ut-reverifytest-${RUN}`;

let store: IndexStore;
/** For the cleanup: what is in the tables, not what the API says. */
let raw: SQL;

const describeLive = PG_URL ? describe : describe.skip;

describeLive("reverify backlog against a live index", () => {
	beforeAll(async () => {
		store = new IndexStore(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		raw = new SQL(defined(PG_URL, "SUBSTRATE_TEST_PG_URL"));
		await store.migrate();
	});

	afterAll(async () => {
		if (!PG_URL) return;
		await raw`delete from memory_entries where body like ${`%${MARKER}%`}`.catch(() => undefined);
		await raw`delete from memory_writes where idempotency_key like ${`${MARKER}%`}`.catch(() => undefined);
		await raw.end().catch(() => undefined);
		await store.close().catch(() => undefined);
	});

	/** One memory row with the given reverify deadline, through the store's write primitives. */
	async function writeEntry(name: string, reverifyAfter: string): Promise<void> {
		const id = `${MARKER}-${name}`;
		const claim = await store.claimWrite({ key: id, explicit: true, entryHash: id, requestHash: id, entryId: id });
		expect(claim.claimed).toBe(true);
		if (!claim.claimed) return;
		const row: NewMemoryEntry = {
			id,
			scope: "global",
			kind: "fact",
			subject: null,
			text: `${MARKER} ${name}`,
			writer: "reverify-test",
			actor: "agent",
			trust: "agent-claimed",
			ttl: "permanent",
			source_event: null,
			session_id: null,
			graph_id: null,
			repo: null,
			conflict_key: null,
			version: 1,
			supersedes: null,
			entry_hash: id,
			reverify_after: reverifyAfter,
			idempotency_key: id,
		};
		const inserted = await store.insertEntry(row, { key: id, holder: claim.holder });
		expect(inserted.ok).toBe(true);
		await store.finishWrite(id, claim.holder, "accepted", id);
	}

	test("entries past reverify_after count; future deadlines and nulls do not", async () => {
		const baseline = await store.reverifyBacklogCount();
		await writeEntry("due-a", new Date(Date.now() - 3_600_000).toISOString());
		await writeEntry("due-b", new Date(Date.now() - 60_000).toISOString());
		expect(await store.reverifyBacklogCount()).toBe(baseline + 2);
		await writeEntry("future", new Date(Date.now() + 86_400_000).toISOString());
		expect(await store.reverifyBacklogCount()).toBe(baseline + 2);
		// A row with no deadline at all: written as due, then the column cleared.
		await writeEntry("cleared", new Date(Date.now() - 3_600_000).toISOString());
		expect(await store.reverifyBacklogCount()).toBe(baseline + 3);
		await raw`update memory_entries set reverify_after = null where id = ${`${MARKER}-cleared`}`;
		expect(await store.reverifyBacklogCount()).toBe(baseline + 2);
	});
});
