/**
 * The doc-refresh producer at the service seam (v1.17 phase 114, MF14). With SUBSTRATE_ANDA_DOCS on and an
 * ingest injected, one explicit poll cycle refreshes through the injected ingest and stores the cursor; with
 * the flag on but no injection, and with the flag off, no producer is wired and the cycle is a null. Runs
 * against the recording {@link AndaFake}, a stub Greptime client and a temp cursor file; no network.
 */
import { describe, expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AndaFake } from "./anda-fake.ts";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { loadCursor } from "./planes/doc-refresh.ts";
import { Substrate } from "./service.ts";

const ROW = { id: "evt-runbook", ts: 10, kind: "file.edit", ingested_at: 10, doc: "docs/runbook.md", repo: "substrate" };

function greptimeReturning(rows: Array<Record<string, unknown>>): GreptimeClient {
	// A stub ledger, not rows-for-any-statement: the poll reads `event_ingest`
	// for its window and anti-join before it fetches `agent_events` rows.
	const query = async (sql: string) => {
		if (sql.includes('"event_ingest"')) {
			if (sql.includes('"event_id" IN')) return [];
			return rows.map((r) => ({ event_id: r["id"], ingested_at: r["ingested_at"], event_ts: r["ts"] }));
		}
		return rows;
	};
	return {
		sql: query,
		docRefreshQuery: () => query,
	} as unknown as GreptimeClient;
}

function tempCursorPath(): string {
	return join(mkdtempSync(join(tmpdir(), "mf14-service-")), "doc-refresh-cursor.json");
}

describe("doc-refresh producer at the service seam (phase 114, MF14)", () => {
	test("flag on + injection: one cycle refreshes through the injected ingest and stores the cursor", async () => {
		const fake = new AndaFake();
		const cursorPath = tempCursorPath();
		const plans: Array<{ docKey: string; cursor: number }> = [];
		const substrate = new Substrate(
			loadConfig({ ANDA_NEXUS_URL: "http://127.0.0.1:8399", SUBSTRATE_ANDA: "shadow", SUBSTRATE_ANDA_DOCS: "on" }),
			{
				index: null,
				greptime: greptimeReturning([ROW]),
				andaFetch: fake.fetch,
				docRefreshIngest: async (plan) => {
					plans.push(plan);
				},
				docRefreshCursorPath: cursorPath,
			},
		);
		const outcome = await substrate.runDocRefreshPollOnce();
		expect(outcome).toEqual({ held: false, events: 1, refreshed: 1, deadLettered: 0, cursor: 10 });
		expect(plans).toEqual([{ docKey: "substrate:docs/runbook.md", cursor: 10 }]);
		expect(loadCursor(cursorPath)).toBe(10);
	});

	test("flag on without injection: no producer is wired, so the cycle is a null and nothing is polled", async () => {
		const fake = new AndaFake();
		const substrate = new Substrate(
			loadConfig({ ANDA_NEXUS_URL: "http://127.0.0.1:8399", SUBSTRATE_ANDA: "shadow", SUBSTRATE_ANDA_DOCS: "on" }),
			{ index: null, greptime: greptimeReturning([ROW]), andaFetch: fake.fetch, docRefreshCursorPath: tempCursorPath() },
		);
		expect(await substrate.runDocRefreshPollOnce()).toBeNull();
	});

	test("flag off with injection: no producer is wired either", async () => {
		const fake = new AndaFake();
		let ingestCalls = 0;
		const substrate = new Substrate(loadConfig({ ANDA_NEXUS_URL: "http://127.0.0.1:8399", SUBSTRATE_ANDA: "shadow" }), {
			index: null,
			greptime: greptimeReturning([ROW]),
			andaFetch: fake.fetch,
			docRefreshIngest: async () => {
				ingestCalls += 1;
			},
			docRefreshCursorPath: tempCursorPath(),
		});
		expect(await substrate.runDocRefreshPollOnce()).toBeNull();
		expect(ingestCalls).toBe(0);
	});
});
