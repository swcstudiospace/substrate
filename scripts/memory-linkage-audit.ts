#!/usr/bin/env bun
/**
 * W5-F7 linkage audit, run against the governed store (read-only).
 *
 *   SUBSTRATE_PG_URL=postgres://… bun scripts/memory-linkage-audit.ts [--since <ISO>]
 *
 * Prints the audit as JSON: totals plus every unlinked entry named (id,
 * scope, kind, writer, created). With --since, only entries created at or
 * after the instant are counted — the acceptance shape for new writes.
 */
import { SQL } from "bun";
import { LINKAGE_AUDIT_SQL, scopeLinkageRows, summarizeLinkage, type RawLinkageRow } from "../packages/mcp-server/src/memory-linkage-audit.ts";

const url = process.env.SUBSTRATE_PG_URL;
if (!url) {
	process.stderr.write("SUBSTRATE_PG_URL is not set\n");
	process.exit(2);
}
const sinceAt = process.argv.indexOf("--since");
let since: string | undefined;
if (sinceAt >= 0) {
	// ISO 8601 only, with an explicit offset when a time is given: Date.parse alone also takes free-form dates and reads offset-less times as local.
	// Normalized so the string comparison below matches instants, not spellings (`…00Z` vs `…00.000Z`).
	const arg = process.argv[sinceAt + 1] ?? "";
	const parsed = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/.test(arg) ? Date.parse(arg) : Number.NaN;
	if (Number.isNaN(parsed)) {
		process.stderr.write("--since needs an ISO 8601 instant: YYYY-MM-DD (UTC) or YYYY-MM-DDTHH:MM[:SS[.sss]] with Z or ±HH:MM\n");
		process.exit(2);
	}
	since = new Date(parsed).toISOString();
}

const sql = new SQL(url);
try {
	const raw = (await sql.unsafe(LINKAGE_AUDIT_SQL)) as RawLinkageRow[];
	// A row whose `created` is null or does not parse is named on stderr; under --since it is not counted, since it cannot be shown to fall after the instant.
	const { rows, undated } = scopeLinkageRows(raw, since);
	for (const row of undated) process.stderr.write(`entry ${row.id}: created ${row.reason === "null" ? "is null" : "does not parse as a date"}\n`);
	const audit = summarizeLinkage(rows);
	process.stdout.write(`${JSON.stringify({ since: since ?? null, ...audit }, null, 2)}\n`);
} finally {
	await sql.close().catch(() => undefined);
}
