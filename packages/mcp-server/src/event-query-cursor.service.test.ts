/**
 * Server-side filter lists and the (ts, id) cursor on the event query (G9, SPE-52826): a consumer fetches only its own kinds, surfaces and
 * repositories, and tails the ledger page by page without a repeat or a gap, including events that share a millisecond.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { EventQuery, GreptimeClient } from "./greptime.ts";
import { REPO_REGISTRY_ENV, REPO_SCOPES_ENV } from "./repo-scope.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

/** FakeLedger plus the two query features G9 adds: `IN` lists and the keyset cursor, applied the way the SQL does. */
class CursorLedger extends FakeLedger {
	override async queryEvents(query: EventQuery): Promise<Array<Record<string, unknown>>> {
		const { matchIn, after, ...rest } = query;
		const all = await super.queryEvents({ ...rest, limit: 10_000 });
		const direction = query.order === "asc" ? 1 : -1;
		const kept = all.filter((row) => {
			for (const column of ["surface", "kind", "repo"] as const) {
				const values = matchIn?.[column];
				if (values !== undefined && values.length > 0 && !values.includes(String(row[column]))) return false;
			}
			if (after !== undefined) {
				const ts = Number(row.ts);
				const bound = Date.parse(after.ts);
				const id = String(row.id);
				const ahead = direction === 1 ? ts > bound || (ts === bound && id > after.id) : ts < bound || (ts === bound && id < after.id);
				if (!ahead) return false;
			}
			return true;
		});
		kept.sort((a, b) => direction * (Number(a.ts) - Number(b.ts) || (String(a.id) < String(b.id) ? -1 : 1)));
		return kept.slice(0, query.limit ?? 50);
	}
}

function world(env: Record<string, string> = {}) {
	const ledger = new CursorLedger();
	return { substrate: new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } }), ledger };
}

const at = (second: number) => `2026-12-20T00:00:0${second}.000Z`;
async function seed(substrate: Substrate) {
	const plan: Array<[string, "note" | "warning" | "commit", "omp" | "muse", string, string]> = [
		["a", "note", "omp", "owner/a", at(1)],
		["b", "warning", "muse", "owner/a", at(2)],
		["c", "commit", "omp", "owner/b", at(2)],
		["d", "note", "muse", "owner/b", at(2)],
		["e", "note", "omp", "owner/a", at(3)],
	];
	for (const [summary, kind, surface, repo, ts] of plan) await substrate.emit({ surface, kind, summary, repo, ts, payload: {} });
}

describe("list filters", () => {
	test("kind_in, surface_in and repo_in narrow inside the store, alone and together", async () => {
		const { substrate } = world();
		await seed(substrate);
		// Events sharing a millisecond order by their random ids, so only the set is asserted.
		const summaries = async (input: Record<string, unknown>) => (await substrate.queryEvents({ order: "asc", ...input })).events.map((event) => event.summary).sort();
		expect(await summaries({ kind_in: ["note", "warning"] })).toEqual(["a", "b", "d", "e"]);
		expect(await summaries({ surface_in: ["muse"] })).toEqual(["b", "d"]);
		expect(await summaries({ repo_in: ["owner/a"], kind_in: ["note"] })).toEqual(["a", "e"]);
	});

	test("a list and the single filter of the same name together, a bad member, an empty list and more than 12 are refused", async () => {
		const { substrate } = world();
		await expect(substrate.queryEvents({ kind: "note", kind_in: ["note"] })).rejects.toThrow(/single value or as a list/);
		await expect(substrate.queryEvents({ kind_in: ["nope"] })).rejects.toThrow(/unknown kind_in/);
		await expect(substrate.queryEvents({ surface_in: [] })).rejects.toThrow(/1 to 12/);
		await expect(substrate.queryEvents({ repo_in: Array.from({ length: 13 }, (_, i) => `o/r${i}`) })).rejects.toThrow(/1 to 12/);
		await expect(substrate.queryEvents({ kind_in: "note" as unknown as string[] })).rejects.toThrow(/1 to 12/);
	});
});

describe("cursor paging", () => {
	test("pages of 2 in asc order cover every event once, across a shared millisecond, and a later tail picks up only what is new", async () => {
		const { substrate } = world();
		await seed(substrate);
		const seen: string[] = [];
		let after: string | undefined;
		for (let page = 0; page < 5; page++) {
			const result = await substrate.queryEvents({ order: "asc", limit: 2, ...(after === undefined ? {} : { after }) });
			if (result.events.length === 0) break;
			seen.push(...result.events.map((event) => event.summary));
			after = result.next_cursor;
		}
		expect(seen.sort()).toEqual(["a", "b", "c", "d", "e"]);
		expect(new Set(seen).size).toBe(5);
		await substrate.emit({ surface: "omp", kind: "note", summary: "f", ts: "2026-12-20T00:00:09.000Z", payload: {} });
		const tail = await substrate.queryEvents({ order: "asc", after: after as string });
		expect(tail.events.map((event) => event.summary)).toEqual(["f"]);
	});

	test("the cursor names the last event the store returned, and a read that returns nothing has none", async () => {
		const { substrate } = world();
		await seed(substrate);
		const page = await substrate.queryEvents({ order: "asc", limit: 1 });
		expect(page.next_cursor).toBe(`${page.events[0]?.ts}|${page.events[0]?.id}`);
		expect((await substrate.queryEvents({ order: "asc", after: page.next_cursor as string, kind_in: ["pr"] })).next_cursor).toBeUndefined();
	});

	test("a cursor that is not one is refused", async () => {
		const { substrate } = world();
		for (const bad of ["", "nope", "|evt_x", "2026-12-20T00:00:00.000Z|", "not-a-date|evt_x", "2026-12-20T00:00:00.000Z|evt x"]) {
			await expect(substrate.queryEvents({ after: bad })).rejects.toThrow(/after/);
		}
	});
});

describe("repo scope", () => {
	test("a repo_in naming a repository outside the grant is refused and the ledger is not read", async () => {
		const env = { [REPO_REGISTRY_ENV]: JSON.stringify({ "owner/a": { checkouts: ["/tmp/a"], worktrees: [] }, "owner/b": { checkouts: ["/tmp/b"], worktrees: [] } }), [REPO_SCOPES_ENV]: JSON.stringify({ "claude-code": ["owner/a"] }) };
		const { substrate, ledger } = world(env);
		const outcome = await substrate.queryEventsFor({ repo_in: ["owner/a", "owner/b"] }, "claude-code");
		expect(outcome).toMatchObject({ ok: false, body: { error: "repo-not-granted" } });
		expect(ledger.queries).toHaveLength(0);
		expect((await substrate.queryEventsFor({ repo_in: ["owner/a"] }, "claude-code")).ok).toBe(true);
	});
});
