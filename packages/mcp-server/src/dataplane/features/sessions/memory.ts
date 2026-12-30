/** Memory reinstatement after an undone rollback (CF-SESSIONS-13) and server-owned rollback plane deletions (14). */
import { z } from "zod";
import { FORGET_ACTION, FORGET_REASONS, ForgetError, forgetIdOfMarker, parseForgetPayload, type ForgetPayload, type ForgetRequest } from "../../../memory-forget.ts";
import { FORGET_BATCH_ACTION } from "../../../session-rollback.ts";
import { SESSION_ROLLBACK_ACTION } from "../../../session-events.ts";
import type { MemoryEntry, MemoryWriteRequest, SubstrateEvent, Surface } from "../../../types.ts";
import { action, creation, feature, walkLedger, walkRecords, writerOf, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { actionOf, Empty, findEvent, Id, keyPart, readBySurface, SessionId, SESSION_WALK_MAX, SurfaceName, text, writtenFor, writtenForOrByOperator } from "./shared.ts";

const REINSTATEMENT = "CF-SESSIONS-13";
const DELETION = "CF-SESSIONS-14";

export interface MemoryRow {
	readonly id: string;
	readonly scope: string;
	readonly kind: MemoryEntry["kind"];
	readonly body: string;
	readonly subject: string | null;
	readonly writer: Surface;
	readonly trust: MemoryEntry["trust"];
	readonly ttl: string;
	readonly session_id: string | null;
	readonly graph_id: string | null;
	readonly repo: string | null;
	readonly superseded_by: string | null;
}

/** One memory entry in any state, or null when it is gone. Throws when there is no index to read. */
export async function memoryRow(context: ServerContext, id: string): Promise<MemoryRow | null> {
	const { sql } = context.deps;
	if (sql === null) throw new Error("the memory index is not configured");
	const rows = (await sql`select id, scope, kind, body, subject, writer, trust, ttl, session_id, graph_id, repo, superseded_by from memory_entries where id = ${id}`) as MemoryRow[];
	return rows[0] ?? null;
}

/** A stored forget note's payload, or null when it breaks the contract. */
function forgetNote(event: SubstrateEvent): ForgetPayload | null {
	const { _ik: _key, substrate_writer: _writer, ...payload } = event.payload;
	try {
		return parseForgetPayload(payload);
	} catch (cause) {
		if (cause instanceof ForgetError) return null;
		throw cause;
	}
}

// CF-SESSIONS-13 -------------------------------------------------------------

export interface ReinstatementData {
	readonly sessionId: string;
	readonly surface: Surface;
	readonly rollbackId: string;
	readonly undoRollbackId: string;
	readonly forgetIds: readonly string[];
	readonly entryIds: readonly string[];
	readonly restoredIds: readonly string[];
	readonly requestedBy: Surface;
	/** Why the memory write gate would not take a replacement. */
	readonly refusal?: string;
}

const ReinstatementInput = z.strictObject({ session_id: SessionId, rollback_id: Id, undo_rollback_id: Id });
type ReinstatementInput = z.infer<typeof ReinstatementInput>;

const rollbackEvent = (context: ServerContext, sessionId: string, rollbackId: string, surface: Surface): Promise<SubstrateEvent | null> =>
	findEvent(context.deps, { session_id: sessionId, action: SESSION_ROLLBACK_ACTION }, (event) => text(event, "rollback_id") === rollbackId && writtenForOrByOperator(context.deps.config, event, surface));

interface Eligible {
	readonly forgetIds: readonly string[];
	readonly entryIds: readonly string[];
}

/** The requester's entries the rollback took out of force, from its forget and batch notes and the index. */
async function eligible(context: ServerContext, input: ReinstatementInput, surface: Surface): Promise<Eligible> {
	const forgetIds = new Set<string>();
	const named = new Set<string>();
	for await (const event of walkLedger(context.deps, { session_id: input.session_id }, SESSION_WALK_MAX)) {
		const name = actionOf(event);
		if ((name !== FORGET_ACTION && name !== FORGET_BATCH_ACTION) || text(event, "rollback_id") !== input.rollback_id || !writtenForOrByOperator(context.deps.config, event, surface)) continue;
		const forgetId = text(event, "forget_id");
		const ids = event.payload["entry_ids"];
		if (forgetId === null || !Array.isArray(ids)) continue;
		forgetIds.add(forgetId);
		for (const id of ids) if (typeof id === "string") named.add(id);
	}
	const entryIds: string[] = [];
	for (const id of [...named].sort()) {
		const row = await memoryRow(context, id);
		const marker = forgetIdOfMarker(row?.superseded_by);
		if (row?.writer === surface && marker !== null && forgetIds.has(marker)) entryIds.push(id);
	}
	return { forgetIds: [...forgetIds], entryIds };
}

/** Whether any listed entry was also forgotten for a reason other than the rollback being undone. */
async function forgottenElsewhere(context: ServerContext, data: ReinstatementData): Promise<boolean> {
	for (const id of data.entryIds) {
		const marker = forgetIdOfMarker((await memoryRow(context, id))?.superseded_by);
		if (marker === null || !data.forgetIds.includes(marker)) return true;
	}
	const listed = new Set(data.entryIds);
	const first = await rollbackEvent(context, data.sessionId, data.rollbackId, data.surface);
	for await (const event of walkLedger(context.deps, { action: FORGET_ACTION, ...(first === null ? {} : { since: first.ts }) }, SESSION_WALK_MAX)) {
		if (writerOf(event) === null) continue;
		const note = forgetNote(event);
		if (note === null || (note.reason === "rollback" && note.rollback_id === data.rollbackId)) continue;
		// A note too long to list every id can only have hit ours if it met entries that were already forgotten.
		if (note.entry_ids.some((id) => listed.has(id)) || (note.entry_count > note.entry_ids.length && note.counts.already_forgotten > 0)) return true;
	}
	return false;
}

/**
 * The in-force entry written over `row` since the rollback, for the kinds where one write replaces another: restoring
 * the old text would supersede it. Null when there is none.
 */
async function newerInForce(context: ServerContext, row: MemoryRow): Promise<string | null> {
	const { sql } = context.deps;
	if (sql === null || row.subject === null || (row.kind !== "decision" && row.kind !== "todo")) return null;
	const rows = (await sql`select id from memory_entries where scope = ${row.scope} and kind = ${row.kind} and subject = ${row.subject} and superseded_by is null limit 1`) as { id: string }[];
	return rows[0]?.id ?? null;
}

/** Writes the replacements of an approved reinstatement through the governed write path; a repeat writes nothing twice. */
export async function applyReinstatement(context: ServerContext, key: string): Promise<void> {
	await context.lock(`sessions.reinstate:${key}`, async () => {
		const record = await context.features.get<ReinstatementData>(REINSTATEMENT, key);
		if (record === null || record.state !== "approved") return;
		const { data } = record;
		if (await forgottenElsewhere(context, data)) {
			await context.features.act(REINSTATEMENT, key, "disqualify");
			return;
		}
		const restored: { from: string; to: string }[] = [];
		for (const id of data.entryIds) {
			const row = await memoryRow(context, id);
			if (row === null) return;
			// What already replaced it stands; a retry also finds its own earlier write here.
			const newer = await newerInForce(context, row);
			if (newer !== null) {
				restored.push({ from: id, to: newer });
				continue;
			}
			const request: MemoryWriteRequest = {
				scope: row.scope,
				kind: row.kind,
				text: row.body,
				writer: row.writer,
				actor: "agent",
				trust: row.trust,
				ttl: row.ttl,
				source_event: id,
				idempotency_key: `reinstate.${keyPart(key, id)}`,
				...(row.subject === null ? {} : { subject: row.subject }),
				...(row.session_id === null ? {} : { session_id: row.session_id }),
				...(row.graph_id === null ? {} : { graph_id: row.graph_id }),
				...(row.repo === null ? {} : { repo: row.repo }),
			};
			const result = await context.deps.substrate.writeMemory(request, row.writer);
			if (result.outcome !== "accepted" && !result.reason.startsWith("store.")) {
				await context.features.act(REINSTATEMENT, key, "disqualify", { denial: `entry ${id}: ${result.reason}`.slice(0, 400) });
				return;
			}
			// An unavailable store leaves the record approved for the sweep.
			if (result.outcome !== "accepted" || !result.verified_persisted || result.entry === undefined) return;
			restored.push({ from: id, to: result.entry.id });
		}
		await context.features.act(REINSTATEMENT, key, "reinstate", { restored });
	});
}

const Restored = z.strictObject({ restored: z.array(z.strictObject({ from: Id, to: Id })).max(1000) });

const reinstatements = feature<ReinstatementData>({
	id: REINSTATEMENT,
	read: readBySurface,
	create: creation<ReinstatementData, ReinstatementInput>({
		role: "surface",
		input: ReinstatementInput,
		event: "sessions.reinstatement.requested",
		key: (input) => `${input.rollback_id}|${input.undo_rollback_id}`,
		async guard(context) {
			if ((await rollbackEvent(context, context.input.session_id, context.input.rollback_id, context.actor.surface)) === null) return "your session has no such rollback";
			return (await eligible(context, context.input, context.actor.surface)).entryIds.length === 0 ? "that rollback forgot none of your entries" : null;
		},
		async data(context) {
			const { input, actor } = context;
			return {
				sessionId: input.session_id,
				surface: actor.surface,
				rollbackId: input.rollback_id,
				undoRollbackId: input.undo_rollback_id,
				...(await eligible(context, input, actor.surface)),
				restoredIds: [],
				requestedBy: actor.surface,
			};
		},
	}),
	actions: {
		approve: action<ReinstatementData, Record<string, never>>({
			from: ["requested"],
			to: "approved",
			role: "operator",
			input: Empty,
			event: "sessions.reinstatement.approved",
			async guard(context) {
				const { data } = context.record;
				if (context.actor.surface === data.requestedBy) return "the requester may not approve its own reinstatement";
				const first = await rollbackEvent(context, data.sessionId, data.rollbackId, data.surface);
				const undo = await rollbackEvent(context, data.sessionId, data.undoRollbackId, data.surface);
				const undone = first !== null && undo !== null && Date.parse(undo.ts) > Date.parse(first.ts) && text(undo, "to_ckpt_id") === text(first, "pre_restore_ckpt_id");
				return undone ? null : "the ledger shows no later rollback to the first one's pre-restore checkpoint";
			},
			effect: (context) => applyReinstatement(context, context.record.key),
		}),
		refuse: action<ReinstatementData, Record<string, never>>({
			from: ["requested"],
			to: "refused",
			role: "operator",
			input: Empty,
			event: "sessions.reinstatement.refused",
		}),
		disqualify: action<ReinstatementData, { denial?: string | undefined }>({
			from: ["approved"],
			to: "refused",
			role: "server",
			input: z.strictObject({ denial: z.string().max(400).optional() }),
			event: "sessions.reinstatement.refused",
			guard: async (context) => (context.input.denial !== undefined || (await forgottenElsewhere(context, context.record.data)) ? null : "no listed entry was forgotten for another reason"),
			data: ({ record, input }) => (input.denial === undefined ? record.data : { ...record.data, refusal: input.denial }),
		}),
		reinstate: action<ReinstatementData, z.infer<typeof Restored>>({
			from: ["approved"],
			to: "reinstated",
			role: "server",
			input: Restored,
			event: "sessions.reinstatement.completed",
			async guard(context) {
				const replaced = new Map(context.input.restored.map((entry) => [entry.from, entry.to]));
				for (const id of context.record.data.entryIds) {
					const to = replaced.get(id);
					const row = to === undefined ? null : await memoryRow(context, to);
					if (row === null || row.superseded_by !== null) return `entry ${id} has no in-force replacement`;
				}
				return null;
			},
			data: ({ record, input }) => ({ ...record.data, restoredIds: input.restored.map((entry) => entry.to) }),
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for await (const record of walkRecords(context, REINSTATEMENT, { state: "approved" })) await applyReinstatement(context, record.key);
		},
	},
});

// CF-SESSIONS-14 -------------------------------------------------------------

export const PLANE_ATTEMPT_LIMIT = 8;
const PLANE_BACKOFF_MS = 60_000;

export interface DeletionData {
	readonly sessionId: string | null;
	readonly surface: Surface;
	readonly forgetId: string;
	readonly reason: ForgetPayload["reason"];
	readonly actor: ForgetPayload["actor"];
	readonly rollbackId: string | null;
	readonly checkpointId: string | null;
	readonly entryIds: readonly string[];
	readonly entryCount: number;
	readonly pending: number;
	readonly attempts: number;
	/** The backoff schedule counts from here; a requeue restarts it. */
	readonly since: string;
	readonly lastError?: string;
}

const DeletionInput = z.strictObject({
	forget_id: Id,
	surface: SurfaceName,
	session_id: SessionId.nullable(),
	reason: z.enum(FORGET_REASONS),
	actor: z.enum(["agent", "human"]),
	rollback_id: Id.nullable(),
	checkpoint_id: Id.nullable(),
	entry_ids: z.array(Id).max(200),
	entry_count: z.number().int().min(1),
	pending: z.number().int().min(1),
});
type DeletionInput = z.infer<typeof DeletionInput>;

/** Attempts the backoff schedule has made due: one at once, then after 1, 3, 7, ... base delays. */
const attemptsDue = (context: ServerContext, data: DeletionData): number =>
	Math.min(PLANE_ATTEMPT_LIMIT, Math.floor(Math.log2((context.deps.now().getTime() - Date.parse(data.since)) / PLANE_BACKOFF_MS + 1)) + 1);

const reportedDone = async (context: ServerContext, data: DeletionData): Promise<boolean> =>
	(await findEvent(context.deps, { action: FORGET_ACTION, since: data.since }, (event) => {
		if (writerOf(event) === null || text(event, "forget_id") !== data.forgetId) return false;
		return forgetNote(event)?.plane.pending === 0;
	})) !== null;

/** Resends the identical forget call; a reason it is not done, or null. */
async function resend(context: ServerContext, data: DeletionData): Promise<string | null> {
	if (data.entryIds.length !== data.entryCount) return "the forget note did not carry every entry id, so the call cannot be repeated";
	const request: ForgetRequest = {
		reason: data.reason,
		entry_ids: [...data.entryIds],
		actor: data.actor,
		...(data.sessionId === null ? {} : { session_id: data.sessionId }),
		...(data.rollbackId === null ? {} : { rollback_id: data.rollbackId }),
		...(data.checkpointId === null ? {} : { checkpoint_id: data.checkpointId }),
	};
	const report = await context.deps.substrate.memoryForget(request, { surface: data.surface, ...(data.sessionId === null ? {} : { session_id: data.sessionId }) });
	return report.plane_pending === 0 ? null : `${report.plane_pending} plane deletions are still pending`;
}

async function openDeletion(context: ServerContext, event: SubstrateEvent, note: ForgetPayload): Promise<void> {
	let ids: readonly string[] = note.entry_ids;
	if (ids.length !== note.entry_count) {
		const batch = await findEvent(context.deps, { action: FORGET_BATCH_ACTION }, (candidate) => text(candidate, "forget_id") === note.forget_id && writtenFor(candidate, event.surface));
		const all = batch?.payload["entry_ids"];
		if (Array.isArray(all) && all.every((id) => typeof id === "string")) ids = all as string[];
	}
	await context.features.create(DELETION, {
		forget_id: note.forget_id,
		surface: event.surface,
		session_id: note.session_id ?? event.session_id,
		reason: note.reason,
		actor: note.actor,
		rollback_id: note.rollback_id ?? null,
		checkpoint_id: note.checkpoint_id ?? null,
		entry_ids: ids,
		entry_count: note.entry_count,
		pending: note.plane.pending,
	});
}

/** Attempts this process has made, so one backoff slot is tried once. */
const tried = new Map<string, number>();

const deletions = feature<DeletionData>({
	id: DELETION,
	read: readBySurface,
	create: creation<DeletionData, DeletionInput>({
		role: "server",
		input: DeletionInput,
		event: "sessions.plane-deletion.pending",
		key: (input) => input.forget_id,
		data: ({ input, deps }) => ({
			sessionId: input.session_id,
			surface: input.surface,
			forgetId: input.forget_id,
			reason: input.reason,
			actor: input.actor,
			rollbackId: input.rollback_id,
			checkpointId: input.checkpoint_id,
			entryIds: input.entry_ids,
			entryCount: input.entry_count,
			pending: input.pending,
			attempts: 0,
			since: deps.now().toISOString(),
		}),
	}),
	actions: {
		complete: action<DeletionData, Record<string, never>>({
			from: ["pending"],
			to: "completed",
			role: "server",
			input: Empty,
			event: "sessions.plane-deletion.completed",
			lock: ({ record }) => `sessions.plane:${record.key}`,
			guard: async (context) => ((await reportedDone(context, context.record.data)) ? null : resend(context, context.record.data)),
			data(context) {
				const { lastError: _error, ...rest } = context.record.data;
				return { ...rest, pending: 0, attempts: attemptsDue(context, context.record.data) };
			},
		}),
		escalate: action<DeletionData, { error: string }>({
			from: ["pending"],
			to: "escalated",
			role: "server",
			input: z.strictObject({ error: z.string().max(400) }),
			event: "sessions.plane-deletion.escalated",
			guard: (context) => (attemptsDue(context, context.record.data) >= PLANE_ATTEMPT_LIMIT ? null : "the attempt limit is not reached"),
			data: ({ record, input }) => ({ ...record.data, attempts: PLANE_ATTEMPT_LIMIT, lastError: input.error }),
		}),
		requeue: action<DeletionData, Record<string, never>>({
			from: ["escalated"],
			to: "pending",
			role: "operator",
			input: Empty,
			event: "sessions.plane-deletion.pending",
			data: ({ record, deps }) => ({ ...record.data, attempts: 0, since: deps.now().toISOString() }),
		}),
		settle: action<DeletionData, Record<string, never>>({
			from: ["escalated"],
			to: "completed",
			role: "server",
			input: Empty,
			event: "sessions.plane-deletion.completed",
			guard: async (context) => ((await reportedDone(context, context.record.data)) ? null : "no later forget note reports none pending"),
			data: ({ record }) => ({ ...record.data, pending: 0 }),
		}),
	},
	observe: {
		wants: (event) => event.kind === "note" && actionOf(event) === FORGET_ACTION,
		async handle(event, context) {
			if (!writtenFor(event, event.surface)) return;
			const note = forgetNote(event);
			if (note === null) return;
			const record = await context.features.get<DeletionData>(DELETION, note.forget_id);
			if (note.plane.pending > 0) {
				if (record === null) await openDeletion(context, event, note);
			} else if (record !== null) {
				await context.features.act(DELETION, record.key, record.state === "escalated" ? "settle" : "complete");
			}
		},
	},
	sweep: {
		everySeconds: 30,
		async run(context) {
			for await (const record of walkRecords<DeletionData>(context, DELETION, { state: "pending" })) {
				const due = attemptsDue(context, record.data);
				const slot = `${record.key}@${record.data.since}`;
				if ((tried.get(slot) ?? 0) >= due) continue;
				tried.set(slot, due);
				const moved = await context.features.act(DELETION, record.key, "complete");
				if (moved.ok) tried.delete(slot);
				else if (due >= PLANE_ATTEMPT_LIMIT) await context.features.act(DELETION, record.key, "escalate", { error: moved.error.slice(0, 400) });
			}
		},
	},
});

export const memoryModules: readonly FeatureModule[] = [reinstatements, deletions];
