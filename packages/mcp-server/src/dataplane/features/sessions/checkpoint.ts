/** Checkpoint retention (CF-SESSIONS-11) and the checkpoint coverage watch (12). The server never touches a worktree. */
import { z } from "zod";
import { SESSION_CHECKPOINT_ACTION } from "../../../session-events.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { action, creation, feature, walkLedger, walkRecords, writerOf, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { actionOf, actsFor, DAY_MS, Empty, findEvent, Id, IsoInput, keyPart, readBySurface, SessionId, SESSION_WALK_MAX, Short, SurfaceName, text, writtenFor } from "./shared.ts";

const RETENTION = "CF-SESSIONS-11";
const COVERAGE = "CF-SESSIONS-12";

export const CHECKPOINT_RETENTION_MS = 14 * DAY_MS;
export const UNCOVERED_AFTER_EDITS = 5;
const EDIT_TOOL = /^(edit|write|multiedit|multi_edit|apply_patch|notebookedit|ast_edit)$/i;

// CF-SESSIONS-11 -------------------------------------------------------------

export interface RetentionData {
	readonly sessionId: string;
	readonly surface: Surface;
	readonly ckptId: string;
	readonly seq: number;
	readonly gitTree: string;
	readonly dueAt: string;
	readonly holdReason?: string;
	readonly host?: string;
}

const RetentionInput = z.strictObject({ session_id: SessionId, surface: SurfaceName, ckpt_id: Id, seq: z.number().int().min(1), git_tree: z.string().max(64), recorded_at: IsoInput });
type RetentionInput = z.infer<typeof RetentionInput>;

const retentionKey = (sessionId: string, ckptId: string): string => `${keyPart(sessionId)}|${ckptId}`;

async function hasNewerCheckpoint(context: ServerContext, data: RetentionData): Promise<boolean> {
	const newer = await findEvent(context.deps, { session_id: data.sessionId, action: SESSION_CHECKPOINT_ACTION }, (event) => {
		const seq = event.payload["seq"];
		return typeof seq === "number" && seq > data.seq && writtenFor(event, data.surface);
	});
	return newer !== null;
}

const owned = ({ record, actor }: { readonly record: FeatureRecord<RetentionData>; readonly actor: Parameters<typeof actsFor>[0] }): string | null => (actsFor(actor, record.data.surface) ? null : "only the owning surface or an operator");
const overdue = (context: ServerContext, data: RetentionData): boolean => context.deps.now().getTime() >= Date.parse(data.dueAt);

async function openRetention(context: ServerContext, event: SubstrateEvent): Promise<void> {
	const sessionId = event.session_id;
	const ckptId = text(event, "ckpt_id");
	const gitTree = text(event, "git_tree");
	const seq = event.payload["seq"];
	if (sessionId === null || ckptId === null || gitTree === null || typeof seq !== "number" || !writtenFor(event, event.surface)) return;
	await context.features.create(RETENTION, { session_id: sessionId, surface: event.surface, ckpt_id: ckptId, seq, git_tree: gitTree, recorded_at: event.ts });
}

const retention = feature<RetentionData>({
	id: RETENTION,
	read: readBySurface,
	create: creation<RetentionData, RetentionInput>({
		role: "server",
		input: RetentionInput,
		key: (input) => retentionKey(input.session_id, input.ckpt_id),
		data: ({ input }) => ({
			sessionId: input.session_id,
			surface: input.surface,
			ckptId: input.ckpt_id,
			seq: input.seq,
			gitTree: input.git_tree,
			dueAt: new Date(Date.parse(input.recorded_at) + CHECKPOINT_RETENTION_MS).toISOString(),
		}),
	}),
	actions: {
		hold: action<RetentionData, { reason: string }>({
			from: ["retained", "due"],
			to: "held",
			role: "surface",
			input: z.strictObject({ reason: Short }),
			event: "sessions.checkpoint.held",
			guard: owned,
			data: ({ record, input }) => ({ ...record.data, holdReason: input.reason }),
		}),
		release: action<RetentionData, Record<string, never>>({
			from: ["held"],
			to: "retained",
			role: "surface",
			input: Empty,
			guard: owned,
			data({ record }) {
				const { holdReason: _reason, ...rest } = record.data;
				return rest;
			},
		}),
		"mark-due": action<RetentionData, Record<string, never>>({
			from: ["retained"],
			to: "due",
			role: "server",
			input: Empty,
			event: "sessions.checkpoint.prune-due",
			async guard(context) {
				if (!overdue(context, context.record.data)) return "the retention period has not passed";
				return (await hasNewerCheckpoint(context, context.record.data)) ? null : "the session has no newer checkpoint";
			},
		}),
		pruned: action<RetentionData, { host: string }>({
			from: ["due"],
			to: "pruned",
			role: "surface",
			input: z.strictObject({ host: Short }),
			event: "sessions.checkpoint.pruned",
			guard: owned,
			data: ({ record, input }) => ({ ...record.data, host: input.host }),
		}),
	},
	observe: {
		wants: (event) => event.kind === "note" && actionOf(event) === SESSION_CHECKPOINT_ACTION,
		handle: (event, context) => openRetention(context, event),
	},
	sweep: {
		everySeconds: 3600,
		async run(context) {
			for await (const record of walkRecords<RetentionData>(context, RETENTION, { state: "retained" })) {
				if (overdue(context, record.data)) await context.features.act(RETENTION, record.key, "mark-due");
			}
		},
	},
});

// CF-SESSIONS-12 -------------------------------------------------------------

export interface CoverageData {
	readonly sessionId: string;
	readonly surface: Surface;
	readonly repo: string;
	readonly lastActivityAt: string;
	readonly lastCheckpointAt: string | null;
	readonly mutationsSince: number;
	readonly waivedReason?: string;
}

const CoverageInput = z.strictObject({ session_id: SessionId, surface: SurfaceName, repo: z.string().max(200), at: IsoInput });
type CoverageInput = z.infer<typeof CoverageInput>;

const coverageKey = (surface: Surface, sessionId: string): string => `${surface}|${keyPart(sessionId)}`;

function mutates(event: SubstrateEvent): boolean {
	if (event.kind === "file.edit") return true;
	const tool = event.payload["tool"];
	return event.kind === "tool.call" && typeof tool === "string" && EDIT_TOOL.test(tool);
}

interface Activity {
	readonly lastCheckpointAt: string | null;
	readonly lastActivityAt: string;
	readonly mutationsSince: number;
}

/**
 * File-changing events since the session's newest checkpoint note. The walk stops at {@link UNCOVERED_AFTER_EDITS}:
 * past it the session is uncovered whatever older events hold. Throws when the ledger cannot answer.
 */
async function activity(context: ServerContext, data: CoverageData): Promise<Activity> {
	let count = 0;
	let newest: string | null = null;
	for await (const event of walkLedger(context.deps, { session_id: data.sessionId }, SESSION_WALK_MAX)) {
		if (!writtenFor(event, data.surface)) continue;
		if (actionOf(event) === SESSION_CHECKPOINT_ACTION) return { lastCheckpointAt: event.ts, lastActivityAt: newest ?? event.ts, mutationsSince: count };
		if (mutates(event)) {
			count += 1;
			newest ??= event.ts;
			if (count >= UNCOVERED_AFTER_EDITS) return { lastCheckpointAt: null, lastActivityAt: newest, mutationsSince: count };
		}
	}
	return { lastCheckpointAt: null, lastActivityAt: newest ?? data.lastActivityAt, mutationsSince: count };
}

async function ended(context: ServerContext, data: CoverageData): Promise<boolean> {
	return (await findEvent(context.deps, { session_id: data.sessionId, kind: "session.end" }, (event) => writerOf(event) === "server" || writerOf(event) === data.surface)) !== null;
}

/** Moves one watched session to what the ledger now says; each guard reads the ledger itself. */
async function settleCoverage(context: ServerContext, record: FeatureRecord<CoverageData>): Promise<void> {
	if (await ended(context, record.data)) await context.features.act(COVERAGE, record.key, "end");
	else await context.features.act(COVERAGE, record.key, record.state === "uncovered" ? "cover" : "uncover");
}

/** What a guard read of the ledger, for the same move's data. */
const walked = new WeakMap<object, Activity>();

const coverage = feature<CoverageData>({
	id: COVERAGE,
	read: readBySurface,
	create: creation<CoverageData, CoverageInput>({
		role: "server",
		input: CoverageInput,
		key: (input) => coverageKey(input.surface, input.session_id),
		repo: (input) => input.repo || null,
		data: ({ input }) => ({ sessionId: input.session_id, surface: input.surface, repo: input.repo, lastActivityAt: input.at, lastCheckpointAt: null, mutationsSince: 0 }),
	}),
	actions: {
		uncover: action<CoverageData, Record<string, never>>({
			from: ["covered"],
			to: "uncovered",
			role: "server",
			input: Empty,
			event: "sessions.coverage.uncovered",
			async guard(context) {
				const found = await activity(context, context.record.data);
				walked.set(context, found);
				return found.mutationsSince >= UNCOVERED_AFTER_EDITS ? null : "the threshold has not passed";
			},
			data: (context) => ({ ...context.record.data, ...walked.get(context) }),
		}),
		cover: action<CoverageData, Record<string, never>>({
			from: ["uncovered"],
			to: "covered",
			role: "server",
			input: Empty,
			event: "sessions.coverage.covered",
			async guard(context) {
				const { data } = context.record;
				const found = await activity(context, data);
				walked.set(context, found);
				return found.lastCheckpointAt !== null && found.lastCheckpointAt !== data.lastCheckpointAt ? null : "no newer checkpoint note is stored";
			},
			data: (context) => ({ ...context.record.data, ...walked.get(context) }),
		}),
		waive: action<CoverageData, { reason: string }>({
			from: ["uncovered"],
			to: "waived",
			role: "operator",
			input: z.strictObject({ reason: Short }),
			event: "sessions.coverage.waived",
			data: ({ record, input }) => ({ ...record.data, waivedReason: input.reason }),
		}),
		end: action<CoverageData, Record<string, never>>({
			from: ["covered", "uncovered"],
			to: "ended",
			role: "server",
			input: Empty,
			event: "sessions.coverage.ended",
			guard: async (context) => ((await ended(context, context.record.data)) ? null : "no session.end event is stored"),
		}),
	},
	observe: {
		wants: (event) => event.session_id !== null && (event.kind === "session.end" || mutates(event) || (event.kind === "note" && actionOf(event) === SESSION_CHECKPOINT_ACTION)),
		async handle(event, context) {
			const sessionId = event.session_id;
			if (sessionId === null || !writtenFor(event, event.surface)) return;
			const key = coverageKey(event.surface, sessionId);
			if (mutates(event)) await context.features.create(COVERAGE, { session_id: sessionId, surface: event.surface, repo: event.repo ?? "", at: event.ts });
			const record = await context.features.get<CoverageData>(COVERAGE, key);
			if (record !== null && (record.state === "covered" || record.state === "uncovered")) await settleCoverage(context, record);
		},
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			for await (const record of walkRecords<CoverageData>(context, COVERAGE, { state: ["covered", "uncovered"] })) await settleCoverage(context, record);
		},
	},
});

/** The brief line of a session with no rollback point; empty when covered, waived or unreadable. */
export async function coverageLines(context: ServerContext, surface: Surface, sessionId: string): Promise<string[]> {
	try {
		const record = await context.features.get<CoverageData>(COVERAGE, coverageKey(surface, sessionId));
		if (record === null || record.state !== "uncovered") return [];
		return [`This session has no rollback point: ${record.data.mutationsSince} or more file changes without a checkpoint. Take a checkpoint.`];
	} catch {
		return [];
	}
}

export const checkpointModules: readonly FeatureModule[] = [retention, coverage];
