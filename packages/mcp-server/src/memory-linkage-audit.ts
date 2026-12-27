/**
 * W5-F7 linkage audit: which governed memory entries carry no session link.
 *
 * `memory_entries.session_id` is the lineage chain's first link — the session
 * that produced the entry. The W5 census found it populated on 0 of 6 entries.
 * The write path stores it whenever the caller supplies it (memory-write.ts);
 * this audit is the standing query that reports the unlinked remainder by
 * name, so a frozen or unlinked population is a visible list, not a suspicion.
 *
 * The classifier is pure; the query is one read. Run it with
 * `bun scripts/memory-linkage-audit.ts` (SUBSTRATE_PG_URL).
 */

export interface LinkageRow {
	id: string;
	scope: string;
	kind: string;
	writer: string;
	created: string;
	session_id: string | null;
	graph_id: string | null;
}

export interface LinkageAudit {
	total: number;
	linked: number;
	unlinked: LinkageRow[];
}

export const LINKAGE_AUDIT_SQL = `
	select id, scope, kind, writer, created, session_id, graph_id
	from memory_entries
	order by created asc, id asc`;

/** An entry is linked when its session_id is present and non-blank. */
export function summarizeLinkage(rows: readonly LinkageRow[]): LinkageAudit {
	const unlinked = rows.filter((row) => row.session_id === null || row.session_id.trim() === "");
	return { total: rows.length, linked: rows.length - unlinked.length, unlinked };
}
