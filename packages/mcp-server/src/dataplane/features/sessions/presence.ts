/** The durable presence focus board (CF-SESSIONS-04) and live file contention episodes (05). */
import { z } from "zod";
import { PRESENCE_MAX_ITEM_ID, PRESENCE_MAX_ITEM_TEXT, PRESENCE_MAX_ITEMS, type PresenceItem } from "../../../presence.ts";
import { redact } from "../../../redact.ts";
import { scopeRepoId } from "../../../event.ts";
import { detectSessionConflicts, type RegistryEntry, type SessionConflict } from "../../../session-registry.ts";
import type { Surface } from "../../../types.ts";
import { action, creation, feature, walkRecords, type Actor, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { Empty, isSurfaceItself, isoAfter, keyPart, RepoName, SessionId, SurfaceName } from "./shared.ts";

const FOCUS = "CF-SESSIONS-04";
const CONTENTION = "CF-SESSIONS-05";
const DEFAULT_FOCUS_TTL_S = 900;

// CF-SESSIONS-04 -------------------------------------------------------------

export interface FocusData {
	readonly surface: Surface;
	readonly sessionId: string;
	readonly repo: string;
	readonly files: readonly string[];
	readonly intent: string;
	/** Absent on records stored before work items. */
	readonly items?: readonly PresenceItem[];
	/** The publisher's live-steering handle, when its session id is a host id. Never shown to readers. */
	readonly steeringSessionId?: string;
	readonly expiresAt: string;
}

const focusFields = {
	files: z.array(z.string().min(1).max(300)).max(50),
	intent: z.string().max(280),
	items: z
		.array(z.strictObject({ id: z.string().min(1).max(PRESENCE_MAX_ITEM_ID), text: z.string().max(PRESENCE_MAX_ITEM_TEXT), status: z.enum(["pending", "in_progress", "completed", "blocked"]), since: z.iso.datetime() }))
		.max(PRESENCE_MAX_ITEMS)
		.optional(),
	steering_session_id: z.string().min(1).max(200).optional(),
	ttl_s: z.number().int().min(30).max(86_400).optional(),
};
const FocusInput = z.strictObject({ session_id: SessionId, repo: RepoName, ...focusFields, surface: SurfaceName.optional() });
type FocusInput = z.infer<typeof FocusInput>;
const RepublishInput = z.strictObject(focusFields);
type RepublishInput = z.infer<typeof RepublishInput>;

/** One record per repository a session declares; only one of them is live. */
const focusPrefix = (surface: Surface, sessionId: string): string => `${surface}|${keyPart(sessionId)}|`;
const focusKey = (surface: Surface, sessionId: string, repo: string): string => `${focusPrefix(surface, sessionId)}${keyPart(scopeRepoId(repo))}`;
const own = ({ record, actor }: { readonly record: FeatureRecord<FocusData>; readonly actor: Actor }): string | null => (isSurfaceItself(actor, record.data.surface) ? null : "a surface writes and clears only its own focus");
const focusExpiry = (context: ServerContext, ttl: number | undefined): string => isoAfter(context.deps.now(), (ttl ?? DEFAULT_FOCUS_TTL_S) * 1000);
const lapsed = (context: ServerContext, data: FocusData): boolean => context.deps.now().getTime() >= Date.parse(data.expiresAt);

const focus = feature<FocusData>({
	id: FOCUS,
	// Repository scope still applies to every read.
	read: "surface",
	create: creation<FocusData, FocusInput>({
		role: "surface",
		input: FocusInput,
		event: "sessions.focus.published",
		key: (input, actor) => focusKey(input.surface ?? actor.surface, input.session_id, input.repo),
		repo: (input) => scopeRepoId(input.repo),
		guard: ({ input, actor }) => (input.surface === undefined || isSurfaceItself(actor, input.surface) ? null : "a surface publishes only its own focus"),
		data: (context) => ({
			surface: context.input.surface ?? context.actor.surface,
			sessionId: context.input.session_id,
			repo: scopeRepoId(context.input.repo),
			files: context.input.files,
			intent: context.input.intent,
			items: context.input.items ?? [],
			// The service door verifies this handle belongs to the caller's surface before publishing focus.
			...(context.input.steering_session_id === undefined
				? {}
				: { steeringSessionId: context.input.steering_session_id }),
			expiresAt: focusExpiry(context, context.input.ttl_s),
		}),
	}),
	actions: {
		retract: action<FocusData, Record<string, never>>({
			from: ["live"],
			to: "retracted",
			role: "surface",
			input: Empty,
			event: "sessions.focus.retracted",
			guard: own,
		}),
		expire: action<FocusData, Record<string, never>>({
			from: ["live"],
			to: "expired",
			role: "server",
			input: Empty,
			event: "sessions.focus.expired",
			guard: (context) => (lapsed(context, context.record.data) ? null : "the stored expiry has not passed"),
		}),
		republish: action<FocusData, RepublishInput>({
			from: ["expired", "retracted"],
			to: "live",
			role: "surface",
			input: RepublishInput,
			event: "sessions.focus.published",
			guard: own,
			data: (context) => ({
				surface: context.record.data.surface,
				sessionId: context.record.data.sessionId,
				repo: context.record.data.repo,
				files: context.input.files,
				intent: context.input.intent,
				items: context.input.items ?? [],
				...(context.input.steering_session_id === undefined
					? {}
					: { steeringSessionId: context.input.steering_session_id }),
				expiresAt: focusExpiry(context, context.input.ttl_s),
			}),
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for await (const record of walkRecords<FocusData>(context, FOCUS, { state: "live" })) {
				if (lapsed(context, record.data)) await context.features.act(FOCUS, record.key, "expire");
			}
		},
	},
});

export interface FocusPublication {
	readonly repo: string;
	readonly sessionId: string;
	readonly files: readonly string[];
	readonly intent: string;
	readonly items?: readonly PresenceItem[];
	readonly steeringSessionId?: string;
	readonly ttlS: number;
}

/**
 * Stores what a surface published. A live focus is replaced by retracting and publishing it again. Never throws:
 * `degraded` is true when it could not be stored, and the in-process board keeps serving.
 */
export async function publishFocus(context: ServerContext, surface: Surface, publication: FocusPublication): Promise<{ degraded: boolean }> {
	const prefix = focusPrefix(surface, publication.sessionId);
	const key = focusKey(surface, publication.sessionId, publication.repo);
	const fields = {
		files: publication.files.map((file) => redact(file)),
		intent: redact(publication.intent),
		// Redaction can lengthen a text past its bound, which would refuse the whole focus.
		items: (publication.items ?? []).map((item) => ({ ...item, text: redact(item.text).slice(0, PRESENCE_MAX_ITEM_TEXT) })),
		...(publication.steeringSessionId === undefined ? {} : { steering_session_id: publication.steeringSessionId }),
		ttl_s: publication.ttlS,
	};
	try {
		return await context.lock(`sessions.focus:${prefix}`, async () => {
			// A session that moved to another repository no longer holds its old focus.
			for await (const record of walkRecords<FocusData>(context, FOCUS, { state: "live", keyPrefix: prefix })) {
				if (record.key !== key) await context.features.act(FOCUS, record.key, "retract");
			}
			const existing = await context.features.get<FocusData>(FOCUS, key);
			if (existing === null) {
				const made = await context.features.create(FOCUS, { session_id: publication.sessionId, repo: publication.repo, surface, ...fields });
				return { degraded: !made.ok };
			}
			if (existing.state === "live") await context.features.act(FOCUS, key, "retract");
			const moved = await context.features.act(FOCUS, key, "republish", fields);
			return { degraded: !moved.ok };
		});
	} catch {
		return { degraded: true };
	}
}

/** Clears one surface's own focus. Never throws. */
export async function retractFocus(context: ServerContext, surface: Surface, sessionId: string): Promise<{ cleared: boolean; degraded: boolean }> {
	try {
		let cleared = false;
		let degraded = false;
		for await (const record of walkRecords<FocusData>(context, FOCUS, { state: "live", keyPrefix: focusPrefix(surface, sessionId) })) {
			const moved = await context.features.act(FOCUS, record.key, "retract");
			cleared ||= moved.ok;
			degraded ||= !moved.ok && moved.code === "dataplane.unavailable";
		}
		return { cleared, degraded };
	} catch {
		return { cleared: false, degraded: true };
	}
}

/** The unexpired stored focus of `repo`, or of the repositories in `repos` (null: all). Never throws. */
export async function focusHolders(context: ServerContext, filter: { readonly repo: string | null; readonly repos: readonly string[] | null }): Promise<{ holders: FocusData[]; degraded: boolean }> {
	const holders: FocusData[] = [];
	try {
		const where = filter.repo === null ? { state: "live" } : { state: "live", repo: scopeRepoId(filter.repo) };
		for await (const record of walkRecords<FocusData>(context, FOCUS, where)) {
			if (!lapsed(context, record.data) && (filter.repos === null || filter.repos.includes(record.data.repo))) holders.push(record.data);
		}
		return { holders, degraded: false };
	} catch {
		return { holders, degraded: true };
	}
}

// CF-SESSIONS-05 -------------------------------------------------------------

export interface ContentionData {
	/** The machine of the checkout: the same path on another machine is another checkout. */
	readonly host: string;
	readonly repo: string;
	readonly worktreePath: string;
	readonly file: string;
	readonly sessionIds: readonly string[];
	readonly surfaces: Readonly<Record<string, Surface>>;
	readonly yieldedBy?: string;
	readonly yieldedAt?: string;
	readonly firstSeenAt: string;
	readonly lastSeenAt: string;
}

interface Snapshot {
	readonly entries: readonly RegistryEntry[];
	readonly conflicts: readonly SessionConflict[];
	readonly degraded: boolean;
}

/** Every live session the registry names, across the repositories any surface is granted. */
async function registryView(context: ServerContext): Promise<Snapshot> {
	const { substrate, config } = context.deps;
	const reads: { repo: string | null; surface: Surface | null }[] = config.repoScope.enforced
		? [...new Map([...config.repoScope.grants].flatMap(([surface, repos]) => [...repos].map((repo) => [repo, { repo, surface }] as const))).values()]
		: [{ repo: null, surface: null }];
	const entries: RegistryEntry[] = [];
	let degraded = false;
	for (const read of reads) {
		try {
			const answer = await substrate.sessionRegistrySnapshot({ repo: read.repo }, read.surface);
			if (!answer.ok) degraded = true;
			else {
				degraded ||= answer.snapshot.degraded;
				entries.push(...answer.snapshot.entries);
			}
		} catch {
			degraded = true;
		}
	}
	return { entries, conflicts: detectSessionConflicts(entries), degraded };
}

const stillContended = (view: Snapshot, data: ContentionData): boolean =>
	view.conflicts.some((conflict) => (conflict.host ?? "") === data.host && conflict.worktree_path === data.worktreePath && conflict.file === data.file && conflict.session_ids.filter((id) => data.sessionIds.includes(id)).length >= 2);

const holds = (data: ContentionData, actor: Actor, sessionId: string): boolean => actor.isServer || data.surfaces[sessionId] === actor.surface;

const OpenInput = z.strictObject({
	host: z.string().max(128).default(""),
	repo: z.string().max(200),
	worktree_path: z.string().min(1).max(600),
	file: z.string().min(1).max(600),
	session_ids: z.array(SessionId).min(2).max(32),
	surfaces: z.record(z.string(), SurfaceName),
	episode: z.number().int().min(1),
});
type OpenInput = z.infer<typeof OpenInput>;

const contentionKey = (host: string, repo: string, worktreePath: string, file: string, sessionIds: readonly string[]): string => keyPart(host, repo, worktreePath, file, ...[...sessionIds].sort());

interface Report {
	readonly session_id: string;
	readonly last_seen_at: string | Date;
	readonly files: string | null;
}

/** Whether the yielder reported the file again, after it yielded and after another session's report of the same worktree. */
async function reportedAgain(context: ServerContext, data: ContentionData): Promise<boolean> {
	const { sql } = context.deps;
	const { yieldedBy, yieldedAt } = data;
	if (sql === null || yieldedBy === undefined || yieldedAt === undefined) return false;
	// One row per session: `worktrees` itself keeps only the last reporter of a checkout.
	const rows = (await sql`select session_id, last_seen_at, changed_files::text as files from worktree_sessions where host = ${data.host} and path = ${data.worktreePath}`) as Report[];
	const seen = (row: Report) => new Date(row.last_seen_at).getTime();
	const listing = rows.filter((row) => {
		const files: unknown = row.files === null ? null : JSON.parse(row.files);
		return Array.isArray(files) && files.includes(data.file);
	});
	const mine = listing.filter((row) => row.session_id === yieldedBy && seen(row) > Date.parse(yieldedAt));
	const others = listing.filter((row) => row.session_id !== yieldedBy && data.sessionIds.includes(row.session_id));
	return mine.some((report) => others.some((other) => seen(report) > seen(other)));
}

const contention = feature<ContentionData>({
	id: CONTENTION,
	read: (actor, record) => actor.isOperator || Object.values(record.data.surfaces).includes(actor.surface),
	create: creation<ContentionData, OpenInput>({
		role: "server",
		input: OpenInput,
		event: "sessions.contention.opened",
		key: (input) => `${contentionKey(input.host, input.repo, input.worktree_path, input.file, input.session_ids)}#${input.episode}`,
		repo: (input) => input.repo || null,
		data: ({ input, deps }) => ({
			host: input.host,
			repo: input.repo,
			worktreePath: input.worktree_path,
			file: input.file,
			sessionIds: input.session_ids,
			surfaces: input.surfaces,
			firstSeenAt: deps.now().toISOString(),
			lastSeenAt: deps.now().toISOString(),
		}),
	}),
	actions: {
		acknowledge: action<ContentionData, Record<string, never>>({
			from: ["open"],
			to: "acknowledged",
			role: "surface",
			input: Empty,
			event: "sessions.contention.acknowledged",
			guard: ({ record, actor }) => (record.data.sessionIds.some((id) => holds(record.data, actor, id)) ? null : "only a holder's surface acknowledges"),
		}),
		yield: action<ContentionData, { session_id: string }>({
			from: ["open", "acknowledged"],
			to: "yielded",
			role: "surface",
			input: z.strictObject({ session_id: SessionId }),
			event: "sessions.contention.yielded",
			guard: ({ record, actor, input }) => (record.data.sessionIds.includes(input.session_id) && holds(record.data, actor, input.session_id) ? null : "only a holder yields, for its own session"),
			data: ({ record, input, deps }) => ({ ...record.data, yieldedBy: input.session_id, yieldedAt: deps.now().toISOString() }),
		}),
		clear: action<ContentionData, Record<string, never>>({
			from: ["open", "acknowledged", "yielded"],
			to: "cleared",
			role: "server",
			input: Empty,
			event: "sessions.contention.cleared",
			async guard(context) {
				const view = await registryView(context);
				if (view.degraded) return "a degraded registry snapshot clears nothing";
				return stillContended(view, context.record.data) ? "two sessions still hold the file" : null;
			},
			data: ({ record, deps }) => ({ ...record.data, lastSeenAt: deps.now().toISOString() }),
		}),
		reopen: action<ContentionData, Record<string, never>>({
			from: ["yielded"],
			to: "open",
			role: "server",
			input: Empty,
			event: "sessions.contention.opened",
			guard: async (context) => ((await reportedAgain(context, context.record.data)) ? null : "the yielding session has not reported the file again"),
			data({ record, deps }) {
				const { yieldedBy: _by, yieldedAt: _at, ...rest } = record.data;
				return { ...rest, lastSeenAt: deps.now().toISOString() };
			},
		}),
	},
	sweep: {
		everySeconds: 30,
		async run(context) {
			const view = await registryView(context);
			if (view.degraded) return;
			for (const conflict of view.conflicts) {
				const holders = view.entries.filter((entry) => conflict.session_ids.includes(entry.session_id));
				const host = conflict.host ?? "";
				const repo = holders.find((entry) => (entry.host ?? "") === host && entry.worktree_path === conflict.worktree_path)?.repo ?? "";
				const base = contentionKey(host, repo, conflict.worktree_path, conflict.file, conflict.session_ids);
				let episode = 0;
				let active = false;
				for await (const record of walkRecords<ContentionData>(context, CONTENTION, { keyPrefix: `${base}#` })) {
					episode = Math.max(episode, Number(record.key.slice(base.length + 1)));
					active ||= record.state !== "cleared";
				}
				if (active) continue;
				const surfaces = Object.fromEntries(holders.flatMap((entry) => (entry.surface === null ? [] : [[entry.session_id, entry.surface] as const])));
				await context.features.create(CONTENTION, { host, repo, worktree_path: conflict.worktree_path, file: conflict.file, session_ids: [...conflict.session_ids], surfaces, episode: episode + 1 });
			}
			for await (const record of walkRecords<ContentionData>(context, CONTENTION, { state: ["open", "acknowledged", "yielded"] })) {
				const action = !stillContended(view, record.data) ? "clear" : record.state === "yielded" ? "reopen" : null;
				if (action !== null) await context.features.act(CONTENTION, record.key, action);
			}
		},
	},
});

/** The open contention of one of `surface`'s sessions, as its session context lists it. */
export async function contentionLines(context: ServerContext, surface: Surface, sessionId: string): Promise<string[]> {
	const lines: string[] = [];
	try {
		for await (const record of walkRecords<ContentionData>(context, CONTENTION, { state: ["open", "acknowledged", "yielded"] })) {
			const { sessionIds, surfaces, file, worktreePath, yieldedBy } = record.data;
			// The session id is the caller's word; the holding surface is the registry's.
			if (!sessionIds.includes(sessionId) || surfaces[sessionId] !== surface) continue;
			const others = sessionIds.filter((id) => id !== sessionId).join(", ");
			lines.push(`${file} in ${worktreePath} is also held by ${others}${yieldedBy === undefined ? "" : ` (yielded by ${yieldedBy})`}.`);
		}
	} catch {
		return [];
	}
	return lines;
}

export const presenceModules: readonly FeatureModule[] = [focus, contention];
