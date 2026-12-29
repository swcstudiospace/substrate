/** CF-COLLECTORS-11 to 14: forwarded claude-mem rows, late sensitivity, project mappings and harness identities. */
import { z } from "zod";
import { isForgetMarker } from "../../../memory-forget.ts";
import { isGuestSurface, SURFACES, type Surface } from "../../../types.ts";
import type { CollectorAgentIdentity, CollectorForwardedRow, CollectorProjectMapping, CollectorSensitiveRecall } from "../../catalogue/collectors.ts";
import { action, creation, feature, query, writerOf, type FeatureApi, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { all, Count, Empty, events, Name, Reason, RepoName, sha256 } from "./shared.ts";

const FORWARDED = "CF-COLLECTORS-11";
const SENSITIVE = "CF-COLLECTORS-12";
const MAPPING = "CF-COLLECTORS-13";
const IDENTITY = "CF-COLLECTORS-14";

export const SourceEvent = z.string().max(64).regex(/^claude-mem:(observations|summaries):\d{1,15}$/);

export interface IndexedEntry {
	readonly id: string;
	readonly writer: string;
	readonly repo: string | null;
	readonly sessionId: string | null;
	readonly sourceEvent: string | null;
	/** The write's idempotency key: the collector's digest of the row's text. */
	readonly key: string | null;
	readonly inForce: boolean;
	readonly forgotten: boolean;
}

interface Row {
	id: string;
	writer: string;
	repo: string | null;
	session_id: string | null;
	source_event: string | null;
	idempotency_key: string | null;
	superseded_by: string | null;
}

const entryOf = (row: Row): IndexedEntry => ({
	id: row.id,
	writer: row.writer,
	repo: row.repo,
	sessionId: row.session_id,
	sourceEvent: row.source_event,
	key: row.idempotency_key,
	inForce: row.superseded_by === null,
	forgotten: isForgetMarker(row.superseded_by),
});

function index(deps: FeatureDeps): NonNullable<FeatureDeps["sql"]> {
	if (deps.sql === null) throw new Error("the memory index is not configured");
	return deps.sql;
}

/** The entries of one claude-mem row, newest first. */
async function entriesOfSource(deps: FeatureDeps, sourceEvent: string): Promise<IndexedEntry[]> {
	const sql = index(deps);
	const rows = (await sql`select id, writer, repo, session_id, source_event, idempotency_key, superseded_by from memory_entries where source_event = ${sourceEvent} order by created desc, id desc limit 200`) as Row[];
	return rows.map(entryOf);
}

/** The forwarded summaries of one claude-mem session, newest first. */
async function summariesOfSession(deps: FeatureDeps, sessionId: string): Promise<IndexedEntry[]> {
	const sql = index(deps);
	const rows = (await sql`select id, writer, repo, session_id, source_event, idempotency_key, superseded_by from memory_entries where session_id = ${sessionId} and source_event like 'claude-mem:summaries:%' order by created desc, id desc limit 200`) as Row[];
	return rows.map(entryOf);
}

/** Governed forget, then proof from the index that each entry is out of force. Throws when any is not. */
async function forget(context: ServerContext, surface: Surface, ids: readonly string[], reread: () => Promise<IndexedEntry[]>): Promise<void> {
	if (ids.length === 0) return;
	await context.deps.substrate.memoryForget({ reason: "operator", entry_ids: [...ids].sort(), actor: "agent" }, { surface });
	const left = (await reread()).filter((entry) => entry.inForce && ids.includes(entry.id));
	if (left.length > 0) throw new Error(`${left.length} entries are still in force`);
}

// ── 11 source change reconciliation ──────────────────────────────────────────

export interface ForwardedData extends CollectorForwardedRow {
	readonly repo: string;
	readonly newRepo?: string | null;
	readonly reason?: string;
}

const ForwardInput = z.strictObject({ database: Name, sourceEvent: SourceEvent, revision: Name, bodyDigest: Name, repo: RepoName });
const ReportInput = z.strictObject({ revision: Name, bodyDigest: Name, change: z.enum(["revised", "deleted", "remapped"]), newRepo: RepoName.optional() });

const inForceIds = (entries: readonly IndexedEntry[]): string[] => entries.filter((entry) => entry.inForce).map((entry) => entry.id);
/**
 * The entries of one write, newest first. Row ids restart in every claude-mem database, so a source event alone names
 * rows of several; the write's key tells this record's entries from the others.
 */
const written = (entries: readonly IndexedEntry[], writer: string, bodyDigest: string): IndexedEntry[] => entries.filter((entry) => entry.writer === writer && entry.key === bodyDigest);

const forwarded = feature<ForwardedData>({
	id: FORWARDED,
	create: creation<ForwardedData, z.infer<typeof ForwardInput>>({
		role: "surface",
		input: ForwardInput,
		key: (input) => `${input.database}|${input.sourceEvent}`,
		async guard({ deps, input, actor }) {
			const own = written(await entriesOfSource(deps, input.sourceEvent), actor.surface, input.bodyDigest);
			return own.length > 0 ? null : "the index holds no entry of yours for this write of the source event";
		},
		async data({ deps, input, actor }) {
			const own = written(await entriesOfSource(deps, input.sourceEvent), actor.surface, input.bodyDigest);
			return { ...input, entryIds: inForceIds(own).slice(0, 1), change: "none" };
		},
	}),
	actions: {
		report: action<ForwardedData, z.infer<typeof ReportInput>>({
			from: ["current", "superseded", "changed"],
			to: "changed",
			role: "owner",
			input: ReportInput,
			event: "collectors.claudemem.changed",
			async guard(context) {
				const { record, input, actor } = context;
				if (actor.surface !== record.owner && !actor.isServer) return "only the forwarding surface reports changes to its rows";
				if (input.change === "revised") return input.bodyDigest === record.data.bodyDigest ? "the row's text has not changed" : null;
				return input.change === "remapped" && input.newRepo === undefined ? "a remapped row names its new repository" : null;
			},
			async data({ record, input, deps }) {
				// A change reported before the last revision was superseded keeps that revision's entry to forget.
				const pending = record.state === "changed" ? inForceIds(written(await entriesOfSource(deps, record.data.sourceEvent), record.owner, record.data.bodyDigest)) : [];
				return { ...record.data, entryIds: [...new Set([...record.data.entryIds, ...pending])], revision: input.revision, bodyDigest: input.bodyDigest, change: input.change, newRepo: input.newRepo ?? null };
			},
		}),
		supersede: action<ForwardedData, Record<string, never>>({
			from: ["changed"],
			to: "superseded",
			role: "owner",
			input: Empty,
			event: "collectors.claudemem.superseded",
			async guard({ deps, record }) {
				if (record.data.change !== "revised") return "only a revised row is superseded";
				return inForceIds(written(await entriesOfSource(deps, record.data.sourceEvent), record.owner, record.data.bodyDigest)).length === 0 ? "the index shows no newer entry of this source event" : null;
			},
			async data(context) {
				const { record, deps } = context;
				const source = record.data.sourceEvent;
				const entries = await entriesOfSource(deps, source);
				const newest = written(entries, record.owner, record.data.bodyDigest).find((entry) => entry.inForce);
				if (newest === undefined) throw new Error("the replacing entry is gone");
				const older = inForceIds(entries.filter((entry) => record.data.entryIds.includes(entry.id) && entry.id !== newest.id));
				await forget(context, record.owner, older, () => entriesOfSource(deps, source));
				return { ...record.data, entryIds: [newest.id] };
			},
		}),
		retract: action<ForwardedData, Record<string, never>>({
			from: ["changed"],
			to: "retracted",
			role: "operator",
			input: Empty,
			event: "collectors.claudemem.retracted",
			guard: ({ record }) => (record.data.change === "deleted" || record.data.change === "remapped" ? null : "only a deleted or remapped row is retracted"),
			async data(context) {
				const { record, deps } = context;
				const source = record.data.sourceEvent;
				const { change, entryIds, repo, newRepo } = record.data;
				const stale = inForceIds((await entriesOfSource(deps, source)).filter((entry) => entryIds.includes(entry.id) && (change === "deleted" ? entry.repo === repo : entry.repo !== newRepo)));
				await forget(context, context.actor.surface, stale, () => entriesOfSource(deps, source));
				return record.data;
			},
		}),
		keep: action<ForwardedData, { reason: string }>({
			from: ["changed"],
			to: "kept",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			data: ({ record, input }) => ({ ...record.data, reason: input.reason }),
		}),
	},
	queries: {
		/** The rows the server follows for one database, so the collector can see which are gone. */
		tracked: query<{ database: string }>({
			role: "surface",
			input: z.strictObject({ database: Name }),
			async run(context) {
				const records = await all<ForwardedData>(context, FORWARDED, { keyPrefix: `${context.input.database}|`, owner: context.actor.surface });
				return records.map((record) => ({ sourceEvent: record.data.sourceEvent, state: record.state, revision: record.data.revision, bodyDigest: record.data.bodyDigest, repo: record.data.repo }));
			},
		}),
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			for (const record of await all<ForwardedData>(context, FORWARDED, { state: "changed" })) {
				if (record.data.change === "revised") await context.features.act(FORWARDED, record.key, "supersede", {});
			}
		},
	},
});

// ── 12 late sensitivity recall ───────────────────────────────────────────────

export interface SensitiveData extends CollectorSensitiveRecall {
	readonly database: string;
	/** How many sensitive observations the collector has seen in the session. */
	readonly observations: number;
	readonly reason?: string;
}

const FlagInput = z.strictObject({ database: Name, contentSessionId: Name, observations: Count.min(1) });
const HELD_STATES = ["flagged", "quarantined"];

const forwardedOf = async (deps: FeatureDeps, record: FeatureRecord<SensitiveData>): Promise<IndexedEntry[]> =>
	(await summariesOfSession(deps, record.data.contentSessionId)).filter((entry) => entry.writer === record.owner);

const sensitive = feature<SensitiveData>({
	id: SENSITIVE,
	create: creation<SensitiveData, z.infer<typeof FlagInput>>({
		role: "surface",
		input: FlagInput,
		key: (input) => `${input.database}|${input.contentSessionId}`,
		data: ({ input, deps }) => ({ ...input, entryIds: [], reportedAt: deps.now().toISOString(), disposition: "pending" }),
		effect: async (context) => {
			await context.features.act(SENSITIVE, context.record.key, "quarantine", {});
		},
	}),
	actions: {
		quarantine: action<SensitiveData, Record<string, never>>({
			from: ["flagged"],
			to: "quarantined",
			role: "owner",
			input: Empty,
			event: "collectors.sensitive.quarantined",
			guard: async ({ deps, record }) => (inForceIds(await forwardedOf(deps, record)).length > 0 ? null : "the index holds no forwarded entry for the session yet"),
			data: async ({ deps, record }) => ({ ...record.data, entryIds: inForceIds(await forwardedOf(deps, record)) }),
		}),
		forget: action<SensitiveData, Record<string, never>>({
			from: ["quarantined"],
			to: "forgotten",
			role: "operator",
			input: Empty,
			event: "collectors.sensitive.forgotten",
			async data(context) {
				const { record, deps } = context;
				const ids = inForceIds(await forwardedOf(deps, record));
				await forget(context, context.actor.surface, ids, () => forwardedOf(deps, record));
				return { ...record.data, entryIds: [...new Set([...record.data.entryIds, ...ids])], disposition: "forgotten" };
			},
		}),
		release: action<SensitiveData, { reason: string }>({
			from: ["quarantined"],
			to: "released",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			event: "collectors.sensitive.released",
			data: ({ record, input }) => ({ ...record.data, disposition: "released", reason: input.reason }),
		}),
		reflag: action<SensitiveData, { observations: number }>({
			from: ["released"],
			to: "flagged",
			role: "owner",
			input: z.strictObject({ observations: Count }),
			guard: ({ record, input }) => (input.observations > record.data.observations ? null : "no further sensitive observation is reported"),
			data: ({ record, input, deps }) => ({ ...record.data, observations: input.observations, disposition: "pending", reportedAt: deps.now().toISOString() }),
			effect: async (context) => {
				await context.features.act(SENSITIVE, context.moved.key, "quarantine", {});
			},
		}),
	},
	sweep: {
		everySeconds: 30,
		async run(context) {
			for (const record of await all<SensitiveData>(context, SENSITIVE, { state: "flagged" })) await context.features.act(SENSITIVE, record.key, "quarantine", {});
		},
	},
});

/**
 * The entries no recall may return: every listed id of a held record, and the forwarded summaries of its session,
 * so a summary written after the flag is held from the start.
 */
export async function recallHold(features: Pick<FeatureApi, "list">): Promise<(entry: { readonly id: string; readonly session_id?: string | null | undefined; readonly source_event?: string | null | undefined; readonly writer: string }) => boolean> {
	const ids = new Set<string>();
	const sessions = new Set<string>();
	let after: Pick<FeatureRecord, "updatedAt" | "key"> | undefined;
	for (;;) {
		const page = await features.list<SensitiveData>(SENSITIVE, { state: HELD_STATES, limit: 500, ...(after === undefined ? {} : { after }) });
		for (const record of page) {
			for (const id of record.data.entryIds) ids.add(id);
			sessions.add(`${record.owner}|${record.data.contentSessionId}`);
		}
		if (page.length < 500) break;
		after = page.at(-1);
	}
	return (entry) => ids.has(entry.id) || (entry.source_event?.startsWith("claude-mem:summaries:") === true && sessions.has(`${entry.writer}|${entry.session_id}`));
}

// ── 13 project mappings ──────────────────────────────────────────────────────

export interface MappingData extends CollectorProjectMapping {
	readonly database?: string;
	readonly collectorSurface?: Surface;
}

/** The surface the claude-mem collector reports as. */
const CLAUDE_MEM_SURFACE: Surface = "claude-code";
const Project = z.string().min(1).max(200).regex(/^[^|\n]+$/);
/** `-`: a skipped project the collector names; an operator proposes it again with a repository. */
const MappingInput = z.strictObject({ project: Project, repo: z.union([RepoName, z.literal("-")]) });
const ClaimInput = z.strictObject({ database: Name, fromRow: Count, toRow: Count });
const CompleteInput = z.strictObject({ cursor: Count, forwarded: z.array(SourceEvent).max(2000), skipped: Count });

const mappings = feature<MappingData>({
	id: MAPPING,
	read: "surface",
	create: creation<MappingData, z.infer<typeof MappingInput>>({
		role: "surface",
		input: MappingInput,
		key: (input) => `${input.project}|${input.repo}`,
		data: ({ input }) => ({ ...input, backfillFromRow: 0, backfillToRow: 0, forwarded: 0, skipped: 0 }),
	}),
	actions: {
		approve: action<MappingData, Record<string, never>>({
			from: ["proposed", "revoked"],
			to: "approved",
			role: "operator",
			input: Empty,
			event: "collectors.mapping.approved",
			async guard({ deps, record }) {
				if (record.data.repo === "-") return "propose the project with the repository it belongs to";
				return (await deps.ledger({ repo: record.data.repo, limit: 1 })).length > 0 ? null : "the gate knows nothing of this repository";
			},
		}),
		claim: action<MappingData, z.infer<typeof ClaimInput>>({
			from: ["approved"],
			to: "backfilling",
			role: "surface",
			input: ClaimInput,
			guard: ({ input, actor }) => {
				if (actor.surface !== CLAUDE_MEM_SURFACE) return "only the claude-mem collector claims a backfill";
				return input.toRow >= input.fromRow ? null : "the range is reversed";
			},
			data: ({ record, input, actor }) => ({ ...record.data, database: input.database, backfillFromRow: input.fromRow, backfillToRow: input.toRow, collectorSurface: actor.surface }),
		}),
		complete: action<MappingData, z.infer<typeof CompleteInput>>({
			from: ["backfilling"],
			to: "complete",
			role: "surface",
			input: CompleteInput,
			event: "collectors.mapping.backfilled",
			async guard({ deps, record, input, actor }) {
				if (actor.surface !== record.data.collectorSurface) return "only the claiming collector completes the backfill";
				if (input.cursor < record.data.backfillToRow) return "the cursor has not passed the range";
				for (const source of input.forwarded) {
					if (!(await entriesOfSource(deps, source)).some((entry) => entry.repo === record.data.repo)) return `the index holds no entry for ${source}`;
				}
				return null;
			},
			data: ({ record, input }) => ({ ...record.data, forwarded: input.forwarded.length, skipped: input.skipped }),
		}),
		revoke: action<MappingData, { reason: string }>({
			from: ["approved", "backfilling", "complete"],
			to: "revoked",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			event: "collectors.mapping.revoked",
		}),
	},
});

// ── 14 harness identities ────────────────────────────────────────────────────

export interface IdentityData extends CollectorAgentIdentity {
	readonly approvedAt?: string;
	readonly reason?: string;
}

const Source = z.enum(["herdr-agent", "claude-mem-platform"]);
const IdentityInput = z.strictObject({ source: Source, rawName: z.string().min(1).max(100).regex(/^[^|\n]+$/), seenCount: Count.default(1) });
const MapInput = z.strictObject({ surface: z.enum(SURFACES), reason: Reason.optional() });
const AppliedInput = z.strictObject({ sourceEvents: z.array(SourceEvent).max(50).default([]) });

/** Whether the ledger (herdr) or the memory index (claude-mem) holds what the collector wrote under the mapping. */
async function carried(context: ServerContext, data: IdentityData, sourceEvents: readonly string[]): Promise<boolean> {
	const { surface, approvedAt } = data;
	if (surface === null || approvedAt === undefined) return false;
	if (data.source === "herdr-agent") {
		const found = await events(context, { surface: surface as Surface, kind: "session.start", since: approvedAt });
		return found.some((event) => event.payload["agent"] === data.rawName && writerOf(event) === surface);
	}
	for (const source of sourceEvents) {
		if ((await entriesOfSource(context.deps, source)).some((entry) => entry.writer === surface)) return true;
	}
	return false;
}

const identities = feature<IdentityData>({
	id: IDENTITY,
	read: "surface",
	create: creation<IdentityData, z.infer<typeof IdentityInput>>({
		role: "surface",
		input: IdentityInput,
		key: (input) => `${input.source}|${sha256(input.rawName).slice(0, 24)}`,
		event: "collectors.identity.unmapped",
		data: ({ input }) => ({ ...input, surface: null }),
	}),
	actions: {
		approve: action<IdentityData, z.infer<typeof MapInput>>({
			from: ["unmapped", "rejected"],
			to: "approved",
			role: "operator",
			input: MapInput,
			event: "collectors.identity.approved",
			guard({ record, input }) {
				if (isGuestSurface(input.surface) || input.surface === "substrate") return "not a registered capture surface";
				return record.state === "rejected" && input.reason === undefined ? "reversing a rejection needs a reason" : null;
			},
			data: ({ record, input, deps }) => ({ ...record.data, surface: input.surface, approvedAt: deps.now().toISOString(), ...(input.reason === undefined ? {} : { reason: input.reason }) }),
		}),
		reject: action<IdentityData, { reason: string }>({
			from: ["unmapped", "applied"],
			to: "rejected",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			data: ({ record, input }) => ({ ...record.data, surface: null, reason: input.reason }),
		}),
		applied: action<IdentityData, z.infer<typeof AppliedInput>>({
			from: ["approved"],
			to: "applied",
			role: "surface",
			input: AppliedInput,
			event: "collectors.identity.applied",
			guard: async (context) => ((await carried(context, context.record.data, context.input.sourceEvents)) ? null : "no record from the collector carries this name yet"),
		}),
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			for (const record of await all<IdentityData>(context, IDENTITY, { state: "approved" })) await context.features.act(IDENTITY, record.key, "applied", {});
		},
	},
});

export const memoryModules: readonly FeatureModule[] = [forwarded, sensitive, mappings, identities];
