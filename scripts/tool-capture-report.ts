#!/usr/bin/env bun
/**
 * Coverage of harness tool capture over the last day, one line per surface (docs/tool-capture.md, "Coverage").
 *
 *   SUBSTRATE_PG_URL=... bun scripts/tool-capture-report.ts [--json]
 *
 * `captured` counts the harness's `tool_call_receipts` rows (the server needs `SUBSTRATE_TOOL_RECEIPTS` on); `server`
 * counts those the server made for its own MCP and REST calls. `dropped` and `spooled` are what the hooks of the host
 * this runs on gave up on or still hold; other hosts keep their own. A surface with no harness receipt is `uncovered`.
 * Read-only. Exit 0 report, 1 unreadable receipts, 2 usage or configuration.
 */
import { SQL } from "bun";
import type { Env } from "../packages/projector/src/dataplane/client.ts";
import { droppedBySurface, pendingBySurface } from "../packages/projector/src/tool-spool.ts";
import { redact } from "../packages/mcp-server/src/redact.ts";
import { SERVER_RECEIPT_MARK } from "../packages/mcp-server/src/dataplane/contracts.ts";

const DAY_MS = 24 * 3_600_000;

/** Every surface an operator runs an agent on, with why one cannot be captured. */
const SURFACES: ReadonlyArray<{ surface: string; cannot?: string }> = [
	{ surface: "claude-code" },
	{ surface: "codex" },
	{ surface: "omp" },
	{ surface: "cursor" },
	{ surface: "muse" },
	{ surface: "grok-build" },
	{ surface: "grok-bot", cannot: "no host hooks: the seat reaches the substrate through the desk gateway" },
	{ surface: "hermes", cannot: "no capture hook" },
	{ surface: "zcode", cannot: "no capture hook" },
];

export interface SurfaceCoverage {
	surface: string;
	captured: number;
	/** Receipts the server made itself: not evidence that the surface's harness captures. */
	server: number;
	dropped: number;
	spooled: number;
	status: "covered" | "uncovered";
	/** Why the surface cannot report, when it cannot. */
	note: string | null;
}

/** Joins the day's receipts to the expected surfaces; a surface that reported without being expected is listed too. */
export async function coverageReport(sql: SQL, env: Env, now: number = Date.now()): Promise<SurfaceCoverage[]> {
	const since = now - DAY_MS;
	const serverMade = `%${SERVER_RECEIPT_MARK}`;
	const rows = (await sql`
		select surface,
			count(*) filter (where coalesce(summary, '') not like ${serverMade})::int as receipts,
			count(*) filter (where summary like ${serverMade})::int as server
		from tool_call_receipts
		where started_at > ${new Date(since).toISOString()}::timestamptz group by surface`) as Array<{ surface: string; receipts: number; server: number }>;
	const captured = new Map(rows.map((row) => [row.surface, row.receipts]));
	const server = new Map(rows.map((row) => [row.surface, row.server]));
	const dropped = droppedBySurface(env, since);
	const spooled = pendingBySurface(env);
	const cannot = new Map(SURFACES.map((entry) => [entry.surface, entry.cannot ?? null]));
	const surfaces = new Set([...cannot.keys(), ...captured.keys(), ...dropped.keys(), ...spooled.keys()]);
	return [...surfaces].map((surface) => {
		const count = captured.get(surface) ?? 0;
		return {
			surface,
			captured: count,
			server: server.get(surface) ?? 0,
			dropped: dropped.get(surface) ?? 0,
			spooled: spooled.get(surface) ?? 0,
			status: count > 0 ? "covered" : "uncovered",
			note: cannot.get(surface) ?? null,
		};
	});
}

export function renderCoverage(report: readonly SurfaceCoverage[]): string {
	const lines = report.map((row) =>
		[row.surface.padEnd(20), String(row.captured).padStart(8), String(row.server).padStart(8), String(row.dropped).padStart(8), String(row.spooled).padStart(8), ` ${row.status}`, row.note === null ? "" : ` (${row.note})`].join(""),
	);
	const uncovered = report.filter((row) => row.status === "uncovered").map((row) => row.surface);
	return [
		"surface             captured  server dropped spooled  status",
		...lines,
		`uncovered: ${uncovered.length === 0 ? "none" : uncovered.join(", ")}`,
		"",
	].join("\n");
}

if (import.meta.main) {
	const args = process.argv.slice(2);
	const url = process.env.SUBSTRATE_PG_URL?.trim();
	if (args.some((arg) => arg !== "--json") || !url) {
		process.stderr.write("usage: SUBSTRATE_PG_URL=... bun scripts/tool-capture-report.ts [--json]\n");
		process.exit(2);
	}
	const sql = new SQL(url);
	try {
		const report = await coverageReport(sql, process.env);
		await Bun.write(Bun.stdout, args.includes("--json") ? `${JSON.stringify(report)}\n` : renderCoverage(report));
	} catch (cause) {
		process.stderr.write(`tool capture report: receipts unreadable (is SUBSTRATE_TOOL_RECEIPTS on?): ${redact(String(cause))}\n`);
		process.exitCode = 1;
	} finally {
		await sql.end();
	}
}
