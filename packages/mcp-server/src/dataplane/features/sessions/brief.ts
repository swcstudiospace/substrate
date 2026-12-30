/** Briefing delivery receipts (CF-SESSIONS-09) and the resume delta briefing (10). */
import { z } from "zod";
import type { Surface } from "../../../types.ts";
import { action, creation, feature, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { actsFor, DAY_MS, Empty, Id, isSurfaceItself, keyPart, readBySurface, RepoName, SessionId, sha256, SurfaceName } from "./shared.ts";

const RECEIPT = "CF-SESSIONS-09";
const DELTA = "CF-SESSIONS-10";

export const RECEIPT_RETENTION_MS = 30 * DAY_MS;

// CF-SESSIONS-09 -------------------------------------------------------------

export interface ReceiptSection {
	readonly id: string;
	readonly lines: number;
	readonly omitted: number;
	readonly digest: string;
	readonly memoryIds: readonly string[];
}

export interface ReceiptData {
	readonly traceId: string;
	readonly surface: Surface;
	readonly sessionId: string;
	readonly repo: string | null;
	readonly etag: string;
	readonly sections: readonly ReceiptSection[];
	readonly memoryIds: readonly string[];
	/** Sections whose source did not answer while the brief was composed. */
	readonly failed: readonly string[];
	readonly servedAt: string;
}

const Name = z.string().min(1).max(64);
const ReceiptInput = z.strictObject({
	trace_id: Id,
	surface: SurfaceName,
	session_id: SessionId,
	repo: RepoName.nullable(),
	etag: z.string().min(1).max(100),
	sections: z.array(z.strictObject({ id: Name, lines: z.number().int().min(0), omitted: z.number().int().min(0), digest: z.string().regex(/^[0-9a-f]{64}$/), memory_ids: z.array(Id).max(500) })).max(64),
	failed: z.array(Name).max(64),
});
type ReceiptInput = z.infer<typeof ReceiptInput>;

/** What a served brief looked like: its sections' lines, how many items each left out and the memory ids it showed. */
export interface ServedBrief {
	readonly traceId: string;
	readonly surface: Surface;
	readonly sessionId: string;
	readonly repo: string | null;
	readonly etag: string;
	readonly sections: readonly { readonly id: string; readonly lines: readonly string[]; readonly omitted: number; readonly memoryIds: readonly string[] }[];
	readonly failed: readonly string[];
}

let misses = 0;
/** Briefs served without a receipt since this process started. */
export const briefReceiptMisses = (): number => misses;

/**
 * Records a receipt: the brief never fails with it, and only a resume, which compares it, waits for it. Undefined when
 * the store refused outright and there is nothing to wait for.
 */
export function noteBriefServed(context: ServerContext, brief: ServedBrief): Promise<void> | undefined {
	const missed = (): void => {
		misses += 1;
	};
	try {
		return context.features
			.create(RECEIPT, {
				trace_id: brief.traceId,
				surface: brief.surface,
				session_id: brief.sessionId,
				repo: brief.repo,
				etag: brief.etag,
				sections: brief.sections.map((section) => ({ id: section.id, lines: section.lines.length, omitted: section.omitted, digest: sha256(section.lines.join("\n")), memory_ids: section.memoryIds })),
				failed: brief.failed,
			})
			.then((outcome) => {
				if (!outcome.ok) missed();
			}, missed);
	} catch {
		missed();
		return undefined;
	}
}

const receiptPrefix = (surface: Surface, sessionId: string): string => `${keyPart(surface, sessionId)}|`;
export const receiptKey = (surface: Surface, sessionId: string, traceId: string): string => `${receiptPrefix(surface, sessionId)}${traceId}`;

async function servedReceipts(context: ServerContext, surface: Surface, sessionId: string): Promise<FeatureRecord<ReceiptData>[]> {
	const found: FeatureRecord<ReceiptData>[] = [];
	for await (const record of walkRecords<ReceiptData>(context, RECEIPT, { state: "served", keyPrefix: receiptPrefix(surface, sessionId) })) found.push(record);
	return found;
}

const newerThan = (a: ReceiptData, b: ReceiptData): boolean => a.traceId !== b.traceId && (a.servedAt > b.servedAt || (a.servedAt === b.servedAt && a.traceId > b.traceId));
const hasNewer = async (context: ServerContext, data: ReceiptData): Promise<boolean> => (await servedReceipts(context, data.surface, data.sessionId)).some((other) => newerThan(other.data, data));
const oldReceipt = (context: ServerContext, data: ReceiptData): boolean => context.deps.now().getTime() - Date.parse(data.servedAt) >= RECEIPT_RETENTION_MS;

const receipts = feature<ReceiptData>({
	id: RECEIPT,
	read: readBySurface,
	create: creation<ReceiptData, ReceiptInput>({
		role: "server",
		input: ReceiptInput,
		event: "sessions.brief.served",
		key: (input) => receiptKey(input.surface, input.session_id, input.trace_id),
		repo: (input) => input.repo,
		data: ({ input, deps }) => ({
			traceId: input.trace_id,
			surface: input.surface,
			sessionId: input.session_id,
			repo: input.repo,
			etag: input.etag,
			sections: input.sections.map((section) => ({ id: section.id, lines: section.lines, omitted: section.omitted, digest: section.digest, memoryIds: section.memory_ids })),
			memoryIds: [...new Set(input.sections.flatMap((section) => section.memory_ids))],
			failed: input.failed,
			servedAt: deps.now().toISOString(),
		}),
		async effect(context) {
			const { surface, sessionId } = context.record.data;
			for (const other of await servedReceipts(context, surface, sessionId)) {
				if (newerThan(context.record.data, other.data)) await context.features.act(RECEIPT, other.key, "supersede");
			}
		},
	}),
	actions: {
		supersede: action<ReceiptData, Record<string, never>>({
			from: ["served"],
			to: "superseded",
			role: "server",
			input: Empty,
			event: "sessions.brief.superseded",
			guard: async (context) => ((await hasNewer(context, context.record.data)) ? null : "no newer receipt exists for the session"),
		}),
		purge: action<ReceiptData, Record<string, never>>({
			from: ["served", "superseded"],
			to: "purged",
			role: "server",
			input: Empty,
			event: "sessions.brief.purged",
			guard: (context) => (oldReceipt(context, context.record.data) ? null : "the retention period has not passed"),
			data: ({ record }) => ({ ...record.data, sections: [], memoryIds: [] }),
		}),
	},
	sweep: {
		everySeconds: 3600,
		async run(context) {
			for await (const record of walkRecords<ReceiptData>(context, RECEIPT, { state: ["served", "superseded"] })) {
				if (oldReceipt(context, record.data)) await context.features.act(RECEIPT, record.key, "purge");
			}
		},
	},
});

// CF-SESSIONS-10 -------------------------------------------------------------

export interface DeltaData {
	readonly sessionId: string;
	readonly surface: Surface;
	readonly baseTraceId: string;
	readonly currentTraceId: string;
	/** `section:<id>` and `memory:<id>` entries. */
	readonly added: readonly string[];
	/** Changed sections, and superseded memory as `memory:<old>-><new>`. */
	readonly changed: readonly string[];
	readonly removed: readonly string[];
}

const DeltaInput = z.strictObject({ session_id: SessionId, base_trace_id: Id, current_etag: z.string().min(1).max(100), surface: SurfaceName.optional() });
type DeltaInput = z.infer<typeof DeltaInput>;

async function baseReceipt(context: ServerContext, surface: Surface, sessionId: string, traceId: string): Promise<FeatureRecord<ReceiptData> | null> {
	const base = await context.features.get<ReceiptData>(RECEIPT, receiptKey(surface, sessionId, traceId));
	return base === null || base.state === "purged" ? null : base;
}

async function currentReceipt(context: ServerContext, base: ReceiptData, etag: string): Promise<FeatureRecord<ReceiptData> | null> {
	return (await servedReceipts(context, base.surface, base.sessionId)).find((record) => record.data.etag === etag) ?? null;
}

/**
 * What became of each entry the current brief no longer shows: its replacement, or null when it is forgotten or gone.
 * An entry still in force only fell out of the brief's few lines and is left out, as are all without an index.
 */
async function successors(context: ServerContext, ids: readonly string[]): Promise<Map<string, string | null>> {
	const found = new Map<string, string | null>();
	const { sql } = context.deps;
	if (sql === null) return found;
	for (const id of ids) {
		const rows = (await sql`select superseded_by from memory_entries where id = ${id}`) as { superseded_by: string | null }[];
		const row = rows[0];
		if (row === undefined || row.superseded_by?.startsWith("forgotten:")) found.set(id, null);
		else if (row.superseded_by !== null) found.set(id, row.superseded_by);
	}
	return found;
}

async function computeDelta(context: ServerContext, base: ReceiptData, current: ReceiptData): Promise<Pick<DeltaData, "added" | "changed" | "removed">> {
	const failed = new Set(current.failed);
	const before = new Map(base.sections.map((section) => [section.id, section]));
	const after = new Map(current.sections.map((section) => [section.id, section]));
	const added: string[] = [];
	const changed: string[] = [];
	const removed: string[] = [];
	for (const section of current.sections) {
		if (failed.has(section.id)) continue;
		const previous = before.get(section.id);
		if (previous === undefined) added.push(`section:${section.id}`);
		else if (previous.digest !== section.digest) changed.push(`section:${section.id}`);
	}
	for (const section of base.sections) if (!after.has(section.id) && !failed.has(section.id)) removed.push(`section:${section.id}`);
	const shown = new Set(current.memoryIds);
	const known = new Set(base.memoryIds);
	// An id only a failed source showed is not known to be gone.
	const gone = [...new Set(base.sections.filter((section) => !failed.has(section.id)).flatMap((section) => section.memoryIds))].filter((id) => !shown.has(id));
	const replaced = await successors(context, gone);
	const introduced = new Set(replaced.values());
	for (const [id, next] of replaced) {
		if (next === null) removed.push(`memory:${id}`);
		else changed.push(`memory:${id}->${next}`);
	}
	for (const id of current.memoryIds) if (!known.has(id) && !introduced.has(id)) added.push(`memory:${id}`);
	return { added, changed, removed };
}

async function newerThanDelta(context: ServerContext, data: DeltaData): Promise<boolean> {
	const current = await context.features.get<ReceiptData>(RECEIPT, receiptKey(data.surface, data.sessionId, data.currentTraceId));
	return current !== null && (await hasNewer(context, current.data));
}

const deltas = feature<DeltaData>({
	id: DELTA,
	read: readBySurface,
	create: creation<DeltaData, DeltaInput>({
		role: "surface",
		input: DeltaInput,
		event: "sessions.brief.delta-computed",
		key: (input) => `${input.base_trace_id}|${input.current_etag}`,
		async guard(context) {
			const { actor, input } = context;
			if (input.surface !== undefined && !isSurfaceItself(actor, input.surface)) return "only the briefed surface requests its delta";
			const surface = input.surface ?? actor.surface;
			const base = await baseReceipt(context, surface, input.session_id, input.base_trace_id);
			if (base === null) return "unknown or purged base receipt: serve the full brief";
			if (base.data.repo !== null && (await context.deps.substrate.scopedRepoRefusal("memory_brief", surface, base.data.repo, false)) !== null) return "the repository is no longer granted";
			return (await currentReceipt(context, base.data, context.input.current_etag)) === null ? "no current brief with that etag was served to this session" : null;
		},
		async data(context) {
			const surface = context.input.surface ?? context.actor.surface;
			const base = await baseReceipt(context, surface, context.input.session_id, context.input.base_trace_id);
			const current = base === null ? null : await currentReceipt(context, base.data, context.input.current_etag);
			if (base === null || current === null) throw new Error("the receipts changed while the delta was computed");
			return { sessionId: base.data.sessionId, surface, baseTraceId: base.data.traceId, currentTraceId: current.data.traceId, ...(await computeDelta(context, base.data, current.data)) };
		},
	}),
	actions: {
		serve: action<DeltaData, Record<string, never>>({
			from: ["computed"],
			to: "served",
			role: "surface",
			input: Empty,
			event: "sessions.brief.delta-served",
			async guard(context) {
				const { data, repo } = context.record;
				if (!isSurfaceItself(context.actor, data.surface)) return "only the briefed surface fetches its delta";
				const base = await context.features.get<ReceiptData>(RECEIPT, receiptKey(data.surface, data.sessionId, data.baseTraceId));
				const scope = base?.data.repo ?? repo;
				if (scope !== null && !context.actor.isServer && (await context.deps.substrate.scopedRepoRefusal("memory_brief", context.actor.surface, scope, false)) !== null) return "the repository is no longer granted";
				return (await newerThanDelta(context, data)) ? "a newer brief exists; the delta is stale" : null;
			},
		}),
		stale: action<DeltaData, Record<string, never>>({
			from: ["computed", "served"],
			to: "stale",
			role: "surface",
			input: Empty,
			async guard(context) {
				if (!actsFor(context.actor, context.record.data.surface)) return "only the briefed surface or the server";
				return (await newerThanDelta(context, context.record.data)) ? null : "no newer brief receipt exists";
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for await (const record of walkRecords<DeltaData>(context, DELTA, { state: ["computed", "served"] })) await context.features.act(DELTA, record.key, "stale");
		},
	},
});

/** A resuming session's brief: the delta from `baseTraceId`, or an explicit "serve it all". */
export async function resumeBrief(context: ServerContext, surface: Surface, sessionId: string, baseTraceId: string, currentEtag: string): Promise<{ mode: "delta"; delta: DeltaData } | { mode: "full" }> {
	const made = await context.features.create<DeltaData>(DELTA, { session_id: sessionId, base_trace_id: baseTraceId, current_etag: currentEtag, surface });
	if (!made.ok || made.record.data.surface !== surface) return { mode: "full" };
	return { mode: "delta", delta: made.record.data };
}

export const briefModules: readonly FeatureModule[] = [receipts, deltas];
