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
import { LINKAGE_AUDIT_SQL, summarizeLinkage, type LinkageRow } from "../packages/mcp-server/src/memory-linkage-audit.ts";

const url = process.env.SUBSTRATE_PG_URL;
if (!url) {
	process.stderr.write("SUBSTRATE_PG_URL is not set\n");
	process.exit(2);
}
const sinceAt = process.argv.indexOf("--since");
let since: string | undefined;
if (sinceAt >= 0) {
	// Normalized so the string comparison below matches instants, not spellings (`…00Z` vs `…00.000Z`).
	const parsed = Date.parse(process.argv[sinceAt + 1] ?? "");
	if (Number.isNaN(parsed)) {
		process.stderr.write("--since needs an ISO instant\n");
		process.exit(2);
	}
	since = new Date(parsed).toISOString();
}

const sql = new SQL(url);
try {
	const raw = (await sql.unsafe(LINKAGE_AUDIT_SQL)) as Array<Omit<LinkageRow, "created"> & { created: Date | string }>;
	// A row whose `created` does not parse is named on stderr and kept (raw value) under any --since, so it stays visible.
	const undated = new Set<string>();
	const rows: LinkageRow[] = raw.map((row) => {
		const at = new Date(row.created);
		if (!Number.isNaN(at.getTime())) return { ...row, created: at.toISOString() };
		process.stderr.write(`entry ${row.id}: created does not parse as a date\n`);
		undated.add(row.id);
		return { ...row, created: String(row.created) };
	});
	const scoped = since ? rows.filter((row) => undated.has(row.id) || row.created >= since) : rows;
	const audit = summarizeLinkage(scoped);
	process.stdout.write(`${JSON.stringify({ since: since ?? null, ...audit }, null, 2)}\n`);
} finally {
	await sql.close().catch(() => undefined);
}
