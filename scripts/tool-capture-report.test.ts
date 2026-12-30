import { afterEach, describe, expect, test } from "bun:test";
import { SQL } from "bun";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SERVER_RECEIPT_MARK } from "../packages/mcp-server/src/dataplane/contracts.ts";
import { TOOL_RECEIPTS_TABLE_SQL } from "../packages/mcp-server/src/dataplane/receipts-migration.ts";
import { recordDrop } from "../packages/projector/src/tool-spool.ts";
import { coverageReport, renderCoverage } from "./tool-capture-report.ts";

const made: string[] = [];
afterEach(() => {
	for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function stateEnv(): Record<string, string> {
	const dir = mkdtempSync(join(tmpdir(), "capture-report-"));
	made.push(dir);
	return { XDG_STATE_HOME: dir };
}

describe("tool capture coverage", () => {
	test("a surface with no receipts is listed as uncovered, with what this host dropped", async () => {
		const env = stateEnv();
		recordDrop(env, "codex", "refused", 3);
		const sql = (async () => [{ surface: "omp", receipts: 7, server: 0 }, { surface: "muse", receipts: 0, server: 4 }]) as unknown as SQL;
		const report = await coverageReport(sql, env);
		const of = (surface: string) => report.find((row) => row.surface === surface);
		expect(of("omp")).toMatchObject({ captured: 7, dropped: 0, status: "covered" });
		expect(of("muse")).toMatchObject({ captured: 0, server: 4, status: "uncovered" });
		expect(of("codex")).toMatchObject({ captured: 0, dropped: 3, status: "uncovered" });
		expect(of("hermes")).toMatchObject({ status: "uncovered", note: "no capture hook" });
		const uncovered = renderCoverage(report).split("\n").find((line) => line.startsWith("uncovered:")) ?? "";
		expect(uncovered).toContain("claude-code");
		expect(uncovered).not.toContain("omp");
	});
});

const url = process.env.SUBSTRATE_TEST_PG_URL;

describe.skipIf(!url)("tool capture coverage in Postgres", () => {
	test("counts only the last day's receipts", async () => {
		// One connection, so the temporary table shadows any real one for the report's query.
		const sql = new SQL(url as string, { max: 1 });
		const now = Date.parse("2026-12-29T12:00:00.000Z");
		try {
			await sql.unsafe(TOOL_RECEIPTS_TABLE_SQL.replace("create table if not exists", "create temp table"));
			for (const [id, surface, startedAt] of [
				["r1", "muse", "2026-12-29T11:00:00.000Z"],
				["r2", "cursor", "2026-12-27T11:00:00.000Z"],
			]) {
				await sql`insert into tool_call_receipts (receipt_id, call_id, tool, outcome, started_at, duration_ms, args_digest, args_keys, surface, session_id, event_id, event_hash)
					values (${id}, ${id}, 'Read', 'ok', ${startedAt}::timestamptz, 1, 'd', '{}', ${surface}, 's', 'e', 'h')`;
			}
			await sql`insert into tool_call_receipts (receipt_id, call_id, tool, outcome, started_at, duration_ms, args_digest, args_keys, summary, surface, session_id, event_id, event_hash)
				values ('r3', 'r3', 'mcp__substrate__brief', 'ok', '2026-12-29T11:00:00.000Z'::timestamptz, 1, 'd', '{}', ${`brief ok in 1 ms${SERVER_RECEIPT_MARK}`}, 'grok-build', 's', 'e', 'h')`;
			const report = await coverageReport(sql, stateEnv(), now);
			expect(report.find((row) => row.surface === "muse")).toMatchObject({ captured: 1, server: 0, status: "covered" });
			expect(report.find((row) => row.surface === "grok-build")).toMatchObject({ captured: 0, server: 1, status: "uncovered" });
			expect(report.find((row) => row.surface === "cursor")).toMatchObject({ captured: 0, status: "uncovered" });
		} finally {
			await sql.end();
		}
	});
});
