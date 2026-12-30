/** CF-RECALL-13 and 16: entries past their deadline are reverified, and fading useful ones are resurfaced to their writer. */
import { z } from "zod";
import { grantedToCaller } from "../../../memory-policy.ts";
import { authorizeMemoryScope, canonicalMemoryScope } from "../../../memory-scope.ts";
import { decayFactor, utilityOf } from "../../../recall-decay.ts";
import { authorizeRepo } from "../../../repo-scope.ts";
import type { MemoryEntry, Surface } from "../../../types.ts";
import type { RecallReinforcement, RecallReinforcementOutcome, RecallReverification, RecallReverificationVerdict } from "../../catalogue/recall.ts";
import { action, creation, feature, walkLedger, walkRecords, WALK_MAX, type Actor, type ServerContext } from "../../engine/types.ts";
import { servedSets } from "./served.ts";
import { isOwnerOrOperator, msSince, ports, recallVisibility, SURFACE_SCHEMA } from "./shared.ts";

export const REVERIFY = "CF-RECALL-13";
export const REINFORCE = "CF-RECALL-16";
export const LEASE_MS = 3_600_000;
export const REVERIFY_PERIOD_MS = 30 * 86_400_000;
export const REINFORCE_MIN_UTILITY = 0.6;
export const REINFORCE_DUE_BELOW = 0.9;
export const REINFORCE_FLOOR = 0.82;
export const REINFORCE_COOLDOWN_MS = 7 * 86_400_000;
const PAGE = 500;

export interface ReverifyData extends RecallReverification {
	readonly verdict?: RecallReverificationVerdict;
}

/** The entry when it is still in force; null when it is superseded, forgotten or gone. Throws when the index cannot be read. */
async function liveEntry(context: ServerContext, memoryId: string) {
	const index = context.deps.substrate.index;
	if (index === null) throw new Error("the index is not configured");
	const entry = await index.readEntry(memoryId);
	return entry === null || entry.superseded_by !== undefined ? null : entry;
}

/** Whether the cited ledger event or artefact exists and is newer than `deadline`. */
async function evidenceNewer(context: ServerContext, ref: string, deadline: string, surface: z.infer<typeof SURFACE_SCHEMA>): Promise<boolean> {
	if (ref.startsWith("event:")) {
		const id = ref.slice("event:".length);
		for await (const event of walkLedger(context.deps, { since: deadline })) if (event.id === id) return Date.parse(event.ts) > Date.parse(deadline);
		return false;
	}
	const [kind, scope, sha] = ref.split("|");
	if (kind !== "artefact" || scope === undefined || sha === undefined) return false;
	const reply = await context.deps.substrate.artefactGet(surface, { scope, digest: sha });
	const createdAt = reply.body["created_at"];
	return reply.status === 200 && typeof createdAt === "string" && Date.parse(createdAt) > Date.parse(deadline);
}

/** Takes the entry out of force through the governed forget. */
async function forgetEntry(context: ServerContext, memoryId: string, surface: z.infer<typeof SURFACE_SCHEMA>): Promise<boolean> {
	const report = await context.deps.substrate.memoryForget({ reason: "operator", entry_ids: [memoryId], actor: "agent" }, { surface });
	return report.counts.marked + report.counts.already_forgotten + report.counts.already_superseded > 0;
}

/**
 * Why a surface may not act on the entry's text: it needs the grant a live read or write of its scope needs, and only a
 * write grant on a governed scope lets it forget another's entry. An operator needs neither.
 */
function scopeRefusal(context: ServerContext, actor: Actor, entry: MemoryEntry, access: "read" | "write"): string | null {
	if (actor.isOperator || actor.isServer) return null;
	if (entry.scope.startsWith("agent:") && entry.scope !== `agent:${actor.surface}`) return "only an operator settles another surface's private entry";
	const repos = context.deps.config.repoScope;
	if (!grantedToCaller(entry.scope, entry.repo, repos.enforced ? (repo) => authorizeRepo(repos, actor.surface, repo).ok : undefined)) return "the entry's repository is not granted to you";
	const canonical = canonicalMemoryScope(entry.scope);
	const scopes = context.deps.substrate.memoryScopeView();
	if (canonical === null || !scopes.registry.has(canonical)) return access === "write" ? "only an operator forgets an entry no write grant covers" : null;
	return authorizeMemoryScope(scopes, actor.surface, canonical, access).ok ? null : `you hold no ${access} grant on the entry's scope`;
}

const holderRefusal = (data: ReverifyData, actor: { surface: string; isOperator: boolean }): string | null => {
	if (actor.surface === data.writer) return "the writer cannot settle its own entry";
	return actor.isOperator || actor.surface === data.holder ? null : "only the holder of the lease or an operator may settle it";
};

async function openDue(context: ServerContext): Promise<void> {
	const sql = context.deps.sql;
	if (sql === null) return;
	let cursor = { at: new Date(0).toISOString(), id: "" };
	for (let pages = 0; pages < WALK_MAX / PAGE; pages += 1) {
		const rows = (await sql`
			select id, reverify_after from memory_entries
			where superseded_by is null and reverify_after is not null and reverify_after <= ${context.deps.now()}
			  and (reverify_after, id) > (${cursor.at}, ${cursor.id})
			order by reverify_after, id limit ${PAGE}`) as Array<{ id: string; reverify_after: Date | string }>;
		for (const row of rows) {
			const deadline = new Date(row.reverify_after).toISOString();
			cursor = { at: deadline, id: row.id };
			const held = await context.features.list<ReverifyData>(REVERIFY, { keyPrefix: `${row.id}|`, limit: 1 });
			const [record] = held;
			if (record === undefined) await context.features.create(REVERIFY, { memoryId: row.id, deadline });
			else if (record.state === "confirmed") await context.features.act(REVERIFY, record.key, "redue");
		}
		if (rows.length < PAGE) return;
	}
}

export const reverifyModule = feature<ReverifyData>({
	id: REVERIFY,
	// Ids, writer and scope only: peers must see what is waiting for them.
	read: "surface",
	create: creation({
		role: "server",
		input: z.object({ memoryId: z.string().min(1).max(128), deadline: z.iso.datetime() }),
		key: (input) => `${input.memoryId}|${input.deadline}`,
		guard: async (context) => {
			const entry = await liveEntry(context, context.input.memoryId);
			if (entry?.reverify_after === undefined) return "the entry is not in force or has no deadline";
			const deadline = Date.parse(entry.reverify_after);
			return deadline === Date.parse(context.input.deadline) && deadline <= context.deps.now().getTime() ? null : "that deadline has not passed";
		},
		data: async (context) => {
			const entry = await liveEntry(context, context.input.memoryId);
			return { memoryId: context.input.memoryId, writer: entry?.writer ?? "", scope: entry?.scope ?? "", dueSince: context.input.deadline };
		},
		event: "recall.reverify.due",
	}),
	actions: {
		claim: action({
			from: ["due"],
			to: "claimed",
			role: "surface",
			input: z.object({}),
			guard: async (context) => {
				if (context.actor.surface === context.record.data.writer) return "the writer cannot take its own entry";
				const entry = await liveEntry(context, context.record.data.memoryId);
				return entry === null ? "the entry is no longer in force" : scopeRefusal(context, context.actor, entry, "read");
			},
			data: ({ record, actor, deps }) => ({ ...record.data, holder: actor.surface, leaseUntil: new Date(deps.now().getTime() + LEASE_MS).toISOString() }),
		}),
		lapse: action({
			from: ["claimed"],
			to: "due",
			role: "server",
			input: z.object({}),
			guard: ({ record, deps }) => (Date.parse(record.data.leaseUntil ?? "") <= deps.now().getTime() ? null : "the lease is live"),
		}),
		confirm: action({
			from: ["claimed"],
			to: "confirmed",
			role: "surface",
			input: z.object({ evidenceRef: z.string().min(1).max(400) }),
			lock: ({ record }) => `recall-reverify:${record.data.memoryId}`,
			guard: async (context) => {
				const { data } = context.record;
				const refused = holderRefusal(data, context.actor);
				if (refused !== null) return refused;
				if (Date.parse(data.leaseUntil ?? "") <= context.deps.now().getTime()) return "the lease lapsed";
				const entry = await liveEntry(context, data.memoryId);
				if (entry === null) {
					await context.features.act(REVERIFY, context.record.key, "retire");
					return "the entry is no longer in force";
				}
				const scoped = scopeRefusal(context, context.actor, entry, "read");
				if (scoped !== null) return scoped;
				if (!(await evidenceNewer(context, context.input.evidenceRef, data.dueSince, context.actor.surface))) return "the evidence does not exist or is not newer than the deadline";
				const stamp = ports(context).stampReverifyAfter;
				const next = new Date(context.deps.now().getTime() + REVERIFY_PERIOD_MS).toISOString();
				return stamp !== undefined && (await stamp.call(context.deps.substrate, data.memoryId, next)) ? null : "the new deadline was not stamped";
			},
			data: ({ record, actor, input, deps }) => {
				const nextReverifyAfter = new Date(deps.now().getTime() + REVERIFY_PERIOD_MS).toISOString();
				return { ...record.data, verdict: { memoryId: record.data.memoryId, outcome: "holds", by: actor.surface, evidenceRef: input.evidenceRef, nextReverifyAfter } };
			},
			event: "recall.reverify.confirmed",
		}),
		refute: action({
			from: ["claimed"],
			to: "refuted",
			role: "surface",
			input: z.object({ evidenceRef: z.string().min(1).max(400) }),
			lock: ({ record }) => `recall-reverify:${record.data.memoryId}`,
			guard: async (context) => {
				const { data } = context.record;
				const refused = holderRefusal(data, context.actor);
				if (refused !== null) return refused;
				const entry = await liveEntry(context, data.memoryId);
				if (entry === null) return "the entry is no longer in force";
				const scoped = scopeRefusal(context, context.actor, entry, "write");
				if (scoped !== null) return scoped;
				if (!(await evidenceNewer(context, context.input.evidenceRef, data.dueSince, context.actor.surface))) return "the evidence does not exist or is not newer than the deadline";
				return (await forgetEntry(context, context.record.data.memoryId, context.actor.surface)) ? null : "the governed forget did not take the entry out of force";
			},
			data: ({ record, actor, input }) => ({ ...record.data, verdict: { memoryId: record.data.memoryId, outcome: "no-longer-holds", by: actor.surface, evidenceRef: input.evidenceRef } }),
			event: "recall.reverify.refuted",
		}),
		retire: action({
			from: ["due", "claimed"],
			to: "refuted",
			role: "server",
			input: z.object({}),
			guard: async (context) => ((await liveEntry(context, context.record.data.memoryId)) === null ? null : "the entry is still in force"),
			event: "recall.reverify.refuted",
		}),
		redue: action({
			from: ["confirmed"],
			to: "due",
			role: "server",
			input: z.object({}),
			guard: (context) => {
				const next = context.record.data.verdict?.nextReverifyAfter;
				return next !== undefined && Date.parse(next) <= context.deps.now().getTime() ? null : "the stamped deadline has not passed";
			},
			data: ({ record }) => ({ memoryId: record.data.memoryId, writer: record.data.writer, scope: record.data.scope, dueSince: record.data.verdict?.nextReverifyAfter ?? record.data.dueSince }),
			event: "recall.reverify.due",
		}),
	},
	sweep: {
		everySeconds: 900,
		run: async (context) => {
			for await (const record of walkRecords<ReverifyData>(context, REVERIFY, { state: ["due", "claimed"] })) {
				const retired = await context.features.act(REVERIFY, record.key, "retire");
				if (!retired.ok && record.state === "claimed") await context.features.act(REVERIFY, record.key, "lapse");
			}
			await openDue(context);
		},
	},
});

export interface ReinforceData extends RecallReinforcement, RecallReinforcementOutcome {
	readonly createdAt: string;
	readonly halfLifeS: number;
	readonly surfacedAt?: string;
}

/** The entry's kind utility and current decay factor, aged from `from`; null when either is unknown. */
async function decayOf(context: ServerContext, kind: string, from: string): Promise<{ factor: number; utility: number; halfLifeS: number } | null> {
	const rows = await context.deps.substrate.index?.readRecallDecayRows();
	const row = rows?.find((candidate) => candidate.memoryClass === kind);
	if (row === undefined) return null;
	const utility = utilityOf(row.utilitySum, row.sampleCount);
	return { utility, halfLifeS: row.halfLifeS, factor: decayFactor(msSince(context, from), row.halfLifeS, utility) };
}

const isDue = (decay: { factor: number; utility: number }): boolean => decay.utility >= REINFORCE_MIN_UTILITY && decay.factor <= REINFORCE_DUE_BELOW && decay.factor >= REINFORCE_FLOOR;

const ageBase = (data: ReinforceData): string => data.reaffirmedAt ?? data.createdAt;

/**
 * The fading entries a brief for their writer carries, each marked surfaced; a forgotten one is lapsed instead, and one
 * a live recall in `repo` would drop is left due.
 */
export async function reinforcementLines(context: ServerContext, surface: Surface, briefId: string, repo: string | null = null): Promise<string[]> {
	const lines: string[] = [];
	let visible: ((entry: MemoryEntry) => boolean) | undefined;
	for await (const record of walkRecords<ReinforceData>(context, REINFORCE, { state: "due" })) {
		if (record.data.writer !== surface) continue;
		const entry = await liveEntry(context, record.data.memoryId);
		if (entry === null) {
			await context.features.act(REINFORCE, record.key, "lapse");
			continue;
		}
		visible ??= await recallVisibility(context, { surface, repo });
		if (visible(entry) && (await context.features.act(REINFORCE, record.key, "surface", { surface, briefId })).ok) lines.push(entry.text);
		if (lines.length === 3) break;
	}
	return lines;
}

async function judgedUsefulSince(context: ServerContext, memoryId: string, since: string): Promise<boolean> {
	for await (const set of servedSets(context, ["judged", "sealed"], since)) {
		if (set.data.servedAt <= since) continue;
		for (const item of set.data.items) {
			const outcome = item.entryId === memoryId ? set.data.verdicts[item.key]?.outcome : undefined;
			if (outcome === "used" || outcome === "helpful") return true;
		}
	}
	return false;
}

async function scheduleReinforcements(context: ServerContext): Promise<void> {
	const sql = context.deps.sql;
	const rows = sql === null ? undefined : await context.deps.substrate.index?.readRecallDecayRows();
	if (sql === null || rows === undefined) return;
	const kinds = rows.filter((row) => utilityOf(row.utilitySum, row.sampleCount) >= REINFORCE_MIN_UTILITY).map((row) => row.memoryClass);
	if (kinds.length === 0) return;
	let cursor = { at: new Date(0).toISOString(), id: "" };
	for (let pages = 0; pages < WALK_MAX / PAGE; pages += 1) {
		const page = (await sql`
			select id, kind, created from memory_entries
			where superseded_by is null and kind in ${sql(kinds)} and (created, id) > (${cursor.at}, ${cursor.id})
			order by created, id limit ${PAGE}`) as Array<{ id: string; kind: string; created: Date | string }>;
		for (const row of page) {
			const created = new Date(row.created).toISOString();
			cursor = { at: created, id: row.id };
			const decay = await decayOf(context, row.kind, created);
			if (decay !== null && isDue(decay)) await context.features.create(REINFORCE, { memoryId: row.id });
		}
		if (page.length < PAGE) return;
	}
}

export const reinforceModule = feature<ReinforceData>({
	id: REINFORCE,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.writer,
	create: creation({
		role: "server",
		input: z.object({ memoryId: z.string().min(1).max(128) }),
		key: (input) => input.memoryId,
		guard: async (context) => {
			const entry = await liveEntry(context, context.input.memoryId);
			if (entry === null) return "the entry is not in force";
			const decay = await decayOf(context, entry.kind, entry.created);
			return decay !== null && isDue(decay) ? null : "the entry is not due";
		},
		data: async (context) => {
			const entry = await liveEntry(context, context.input.memoryId);
			if (entry === null) throw new Error("the entry is not in force");
			const decay = await decayOf(context, entry.kind, entry.created);
			if (decay === null) throw new Error("kind utility is unknown");
			return { memoryId: entry.id, writer: entry.writer, kind: entry.kind, createdAt: entry.created, halfLifeS: decay.halfLifeS, decayFactor: decay.factor, utility: decay.utility, scheduledAt: context.deps.now().toISOString() };
		},
		event: "recall.reinforcement.due",
	}),
	actions: {
		surface: action({
			from: ["due"],
			to: "surfaced",
			role: "server",
			input: z.object({ surface: SURFACE_SCHEMA, briefId: z.string().min(1).max(128) }),
			guard: async (context) => {
				if (context.input.surface !== context.record.data.writer) return "only the writer's brief carries the entry";
				return (await liveEntry(context, context.record.data.memoryId)) === null ? "the entry is not in force" : null;
			},
			data: ({ record, input, deps }) => ({ ...record.data, briefId: input.briefId, surfacedAt: deps.now().toISOString() }),
			event: "recall.reinforcement.surfaced",
		}),
		reaffirm: action({
			from: ["surfaced"],
			to: "reaffirmed",
			role: "server",
			input: z.object({}),
			guard: async (context) => ((await judgedUsefulSince(context, context.record.data.memoryId, context.record.data.surfacedAt ?? context.record.createdAt)) ? null : "no later recall of the entry was judged useful"),
			data: ({ record, deps }) => ({ ...record.data, reaffirmedAt: deps.now().toISOString() }),
			event: "recall.reinforcement.reaffirmed",
		}),
		dismiss: action({
			from: ["surfaced"],
			to: "dismissed",
			role: "surface",
			input: z.object({}),
			guard: ({ record, actor }) => (isOwnerOrOperator(actor, record.data.writer) ? null : "only the writing surface or an operator dismisses it"),
			data: ({ record, actor }) => ({ ...record.data, dismissedBy: actor.surface }),
		}),
		lapse: action({
			from: ["due", "surfaced"],
			to: "lapsed",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				const { data } = context.record;
				if ((await liveEntry(context, data.memoryId)) === null) return null;
				const decay = await decayOf(context, data.kind, ageBase(data));
				return decay !== null && decay.factor < REINFORCE_FLOOR ? null : "the entry is still worth keeping";
			},
			event: "recall.reinforcement.lapsed",
		}),
		redue: action({
			from: ["reaffirmed"],
			to: "due",
			role: "server",
			input: z.object({}),
			guard: async (context) => {
				const { data } = context.record;
				if (msSince(context, data.scheduledAt) < REINFORCE_COOLDOWN_MS) return "inside the cooldown";
				const decay = (await liveEntry(context, data.memoryId)) === null ? null : await decayOf(context, data.kind, ageBase(data));
				return decay !== null && isDue(decay) ? null : "the entry is not due again";
			},
			data: ({ record, deps }) => ({ ...record.data, scheduledAt: deps.now().toISOString() }),
			event: "recall.reinforcement.due",
		}),
	},
	sweep: {
		everySeconds: 3600,
		run: async (context) => {
			for await (const record of walkRecords<ReinforceData>(context, REINFORCE, { state: ["due", "surfaced", "reaffirmed"] })) {
				if (record.state === "reaffirmed") await context.features.act(REINFORCE, record.key, "redue");
				else if (!(await context.features.act(REINFORCE, record.key, "lapse")).ok && record.state === "surfaced") await context.features.act(REINFORCE, record.key, "reaffirm");
			}
			await scheduleReinforcements(context);
		},
	},
});
