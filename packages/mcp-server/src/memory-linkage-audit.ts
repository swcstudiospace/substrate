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
	/** An ISO instant; for an undated row, the raw string when the store returned one, else null (unset or an invalid Date). */
	created: string | null;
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

/** A row as the store returns it: the driver may hand `created` back as a Date, a string, or null. */
export type RawLinkageRow = Omit<LinkageRow, "created"> & { created: Date | string | null };

export interface ScopedLinkage {
	rows: LinkageRow[];
	/** Rows whose `created` is null or does not parse: named, never read as an instant, kept without `since` and excluded under one. */
	undated: Array<{ id: string; reason: "null" | "unparseable" }>;
}

/**
 * Normalizes every `created` to an ISO instant, so `since` (an ISO instant from `toISOString`) compares instants rather than
 * spellings, and keeps the rows created at or after `since`. A null `created` is undated like an unparseable one: `new Date(null)`
 * would read it as 1970. An undated row is always named in `undated`; it is counted only without `since`, because it cannot be
 * shown to fall at or after the instant.
 */
export function scopeLinkageRows(raw: readonly RawLinkageRow[], since?: string): ScopedLinkage {
	const undated: ScopedLinkage["undated"] = [];
	const rows: LinkageRow[] = [];
	for (const row of raw) {
		const at = row.created === null ? null : new Date(row.created);
		if (at !== null && !Number.isNaN(at.getTime())) {
			const created = at.toISOString();
			if (since === undefined || created >= since) rows.push({ ...row, created });
			continue;
		}
		undated.push({ id: row.id, reason: at === null ? "null" : "unparseable" });
		if (since === undefined) rows.push({ ...row, created: typeof row.created === "string" ? row.created : null });
	}
	return { rows, undated };
}
