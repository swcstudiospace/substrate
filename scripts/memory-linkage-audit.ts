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
const since = sinceAt >= 0 ? process.argv[sinceAt + 1] : undefined;

const sql = new SQL(url);
try {
	const raw = (await sql.unsafe(LINKAGE_AUDIT_SQL)) as Array<Omit<LinkageRow, "created"> & { created: Date | string }>;
	const rows: LinkageRow[] = raw.map((row) => ({ ...row, created: new Date(row.created).toISOString() }));
	const scoped = since ? rows.filter((row) => row.created >= since) : rows;
	const audit = summarizeLinkage(scoped);
	process.stdout.write(`${JSON.stringify({ since: since ?? null, ...audit }, null, 2)}\n`);
} finally {
	await sql.close().catch(() => undefined);
}
