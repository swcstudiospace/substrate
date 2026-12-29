/** The claude-mem collector's data plane duties: CF-COLLECTORS-11 to 14. All fail-open. */
import { createHash } from "node:crypto";
import type { MemoryWriteRequest, Surface } from "../../mcp-server/src/types.ts";
import type { ClaudeMemDb, RowHead } from "./claude-mem-db.ts";
import { type FeedName, forwardingSurfaces, mapRow, parseRow, PLATFORM_SURFACES, repoFor, surfaceOfPlatform } from "./claude-mem-map.ts";
import { backfillOpen, flagSensitive, reportGone, syncIdentities, syncMappings, trackForwarded, type Plane } from "./plane.ts";

export type PlaneFor = (surface: Surface) => Plane | null;

const FEEDS: readonly FeedName[] = ["observations", "summaries"];
const BATCH = 200;
const MAX_FORWARDED = 2000;

/** The database identity as a record key part. */
export const databaseName = (identity: string): string => identity.replace(/[^A-Za-z0-9._:/@-]/g, "-").slice(0, 128);

const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export const platformSurface = (head: RowHead): Surface | null => surfaceOfPlatform(textOf(head.record["platform_source"])) ?? null;

/** After a write the server accepted: follow the row, and report a later revision of it. */
export async function followWrite(planes: PlaneFor, database: string, surface: Surface, repo: string, head: RowHead, request: MemoryWriteRequest): Promise<void> {
	const plane = planes(surface);
	if (plane === null || request.source_event === undefined || request.idempotency_key === undefined) return;
	await trackForwarded(plane, { database: databaseName(database), sourceEvent: request.source_event, revision: head.rev, bodyDigest: request.idempotency_key, repo });
	// A platform outside the built-in table was written under an approved mapping: that mapping is now applied.
	const platform = textOf(head.record["platform_source"]).toLowerCase();
	if (platform !== "" && !Object.hasOwn(PLATFORM_SURFACES, platform)) {
		const key = `claude-mem-platform|${createHash("sha256").update(platform).digest("hex").slice(0, 24)}`;
		await plane.act("CF-COLLECTORS-14", key, "applied", { sourceEvents: [request.source_event] });
	}
}

/** Flags the session of a withheld observation. False: not recorded yet, so the row is kept and tried again. */
export async function flagWithheld(planes: PlaneFor, database: string, head: RowHead): Promise<boolean> {
	const surface = platformSurface(head);
	const session = textOf(head.record["content_session_id"]);
	const plane = surface === null ? null : planes(surface);
	return plane === null || session === "" ? true : flagSensitive(plane, databaseName(database), session, head.id);
}

export interface PassFacts {
	readonly database: string;
	readonly skippedProjects: ReadonlySet<string>;
	readonly unknownPlatforms: ReadonlyMap<string, number>;
}

/** After a readable pass: rows now gone or moved, unmapped names, and approved platform mappings (returned). */
export async function reconcileClaudeMem(planes: PlaneFor, collector: Surface, db: ClaudeMemDb, projects: ReadonlyMap<string, string>, facts: PassFacts): Promise<Map<string, string> | null> {
	const plane = planes(collector);
	if (plane === null) return null;
	const present = (sourceEvents: readonly string[]): Map<string, { repo: string | null }> => {
		const found = new Map<string, { repo: string | null }>();
		for (const feed of FEEDS) {
			const ids = sourceEvents.flatMap((source) => (source.startsWith(`claude-mem:${feed}:`) ? [Number(source.slice(source.lastIndexOf(":") + 1))] : []));
			for (const head of db.headsByIds(feed, ids)) {
				const project = textOf(head.record["merged_into_project"]) || textOf(head.record["project"]);
				found.set(`claude-mem:${feed}:${head.id}`, { repo: repoFor(project, projects) });
			}
		}
		return found;
	};
	for (const surface of forwardingSurfaces()) {
		const own = planes(surface);
		if (own !== null) await reportGone(own, databaseName(facts.database), present);
	}
	await syncMappings(plane, facts.skippedProjects);
	return syncIdentities(plane, "claude-mem-platform", facts.unknownPlatforms);
}

/**
 * Sends the history of each approved project and no other row, without touching the feeds' cursors. `write` sends
 * one request and says whether the server stored it.
 */
export async function backfillProjects(planes: PlaneFor, collector: Surface, db: ClaudeMemDb, database: string, write: (surface: Surface, request: MemoryWriteRequest) => Promise<boolean>): Promise<void> {
	const plane = planes(collector);
	if (plane === null) return;
	const records = await plane.list("CF-COLLECTORS-13", { state: ["approved", "backfilling"] });
	for (const record of records ?? []) {
		const project = String(record.data["project"]);
		const repo = String(record.data["repo"]);
		let toRow = Number(record.data["backfillToRow"]);
		if (record.state === "approved") {
			toRow = Math.max(db.maxId("observations"), db.maxId("summaries"));
			if ((await plane.act("CF-COLLECTORS-13", record.key, "claim", { database: databaseName(database), fromRow: 0, toRow }))?.ok !== true) continue;
		}
		const only = new Map([[project.toLowerCase(), repo]]);
		const forwarded: string[] = [];
		let skipped = 0;
		let complete = true;
		for (const feed of FEEDS) {
			for (let after = 0; complete; ) {
				const heads = db.snapshot(() => db.headsAfter(feed, after, BATCH));
				const last = heads.at(-1);
				if (last === undefined || after >= toRow) break;
				if (!(await backfillOpen(plane, record.key))) return;
				const mine = heads.filter((head) => head.id <= toRow && repoFor(textOf(head.record["project"]), only) !== null);
				const content = db.content(feed, mine.map((head) => head.id));
				for (const head of mine) {
					const row = parseRow(feed, { ...head.record, ...content.get(head.id) });
					const sensitive = row !== null && feed === "summaries" && (row.sessionId === null || db.hasSensitive(row.sessionId, textOf(head.record["memory_session_id"])));
					const mapped = row === null || sensitive ? null : mapRow(row, only);
					if (mapped?.kind !== "write") {
						skipped += 1;
					} else if (await write(mapped.surface, mapped.request)) {
						if (forwarded.length < MAX_FORWARDED) forwarded.push(`claude-mem:${feed}:${head.id}`);
						await followWrite(planes, database, mapped.surface, repo, head, mapped.request);
					} else complete = false;
				}
				after = last.id;
			}
		}
		if (complete) await plane.act("CF-COLLECTORS-13", record.key, "complete", { cursor: toRow, forwarded, skipped });
	}
}
