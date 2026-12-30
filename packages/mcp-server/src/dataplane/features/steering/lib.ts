/**
 * Helpers shared by the steering features. Every directive still goes through the steering inbox, which stays the
 * authority on principals, agent governance, rate limits, audit and acknowledgement.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import type { LiveSessionMetadata } from "../../../planning/steering-sessions-store.ts";
import { enqueueStagedDirective } from "../../../planning/steering-tools.ts";
import { DEFAULT_STEERING_ACK_TTL_S, type SteeringAckReason, type SteeringInbox, type SteeringOutcome, type SteeringRecord } from "../../../planning/steering.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { mutatingTool } from "../../contracts.ts";
import { captureOf } from "../../receipts.ts";
import { walkLedger, walkRecords, writerOf, type Actor, type FeatureDeps, type FeatureFilter, type FeatureId, type FeatureRecord, type LedgerFilter, type ServerContext } from "../../engine/types.ts";

export const ID = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/);
export const BINDING = z.string().regex(/^[a-f0-9]{64}$/).optional();
export const BODY = z.string().min(1).max(4096);
export const NONE = z.object({}).optional();
export const PROOF = z.object({ session_binding: BINDING }).optional();

export const DIRECTIVE_TTL_MS = DEFAULT_STEERING_ACK_TTL_S * 1000;
export const NO_INBOX = "the steering inbox is not configured; nothing was done";

export const sha = (text: string): string => createHash("sha256").update(text).digest("hex");

export function inboxOf(deps: FeatureDeps): SteeringInbox | null {
	return deps.substrate.steering?.inbox ?? null;
}

export function held(deps: FeatureDeps, directiveId: string): SteeringRecord | null {
	return inboxOf(deps)?.get(directiveId) ?? null;
}

export function ageMs(deps: FeatureDeps, iso: string): number {
	return deps.now().getTime() - Date.parse(iso);
}

export function nowIso(deps: FeatureDeps): string {
	return deps.now().toISOString();
}

export interface DirectiveSpec {
	readonly id: string;
	readonly sessionId: string;
	readonly action: "annotate" | "redirect" | "pause";
	readonly priority: "low" | "normal" | "high";
	readonly body: string;
	/** The principal the inbox governs the directive by. */
	readonly principal: string;
}

/**
 * Queues one directive under a fixed id, so a repeat is the inbox's own `duplicate-directive`.
 * Null when the inbox holds it, else why it does not.
 */
export async function queueDirective(deps: FeatureDeps, spec: DirectiveSpec): Promise<string | null> {
	const inbox = inboxOf(deps);
	if (inbox === null) return NO_INBOX;
	if (inbox.get(spec.id) !== null) return null;
	const reply = await enqueueStagedDirective(deps.substrate.steering, {
		id: spec.id,
		author: { principalId: spec.principal, kind: inbox.isAgentPrincipal(spec.principal) ? "agent" : "human" },
		target_session_id: spec.sessionId,
		action: spec.action,
		priority: spec.priority,
		body: spec.body,
	});
	if (reply.status === "queued") return null;
	if (reply.status !== "refused") return `the directive could not be queued: ${reply.status}`;
	if (reply.error.code === "duplicate-directive") return null;
	return `the directive could not be queued: ${reply.error.code}`;
}

export type AnswerResult = { ok: true } | { ok: false; reason: string; outcome?: SteeringOutcome };

/** The session's own answer, or null: a directive the plane closed itself (a reason) was answered by no session. */
export function sessionAnswer(record: SteeringRecord | null): SteeringOutcome | null {
	return record?.state === "acknowledged" && record.reason === undefined ? record.outcome : null;
}

/**
 * Answers a queued directive through the inbox, whose lock decides a race between two answers. A `reason` marks the
 * answer as the plane's own, durably.
 */
export async function answerDirective(deps: FeatureDeps, directiveId: string, outcome: SteeringOutcome, options: { confirm?: boolean; reason?: SteeringAckReason } = {}): Promise<AnswerResult> {
	const inbox = inboxOf(deps);
	if (inbox === null) return { ok: false, reason: NO_INBOX };
	const record = inbox.get(directiveId);
	if (record === null) return { ok: false, reason: "the inbox does not hold this directive" };
	if (record.state === "acknowledged") {
		return { ok: false, reason: `the acknowledgement committed first (outcome ${record.outcome})`, outcome: record.outcome };
	}
	const result = await inbox.acknowledge({ directiveId, sessionId: record.directive.targetSessionId, outcome, ...options });
	if (result.ok) return { ok: true };
	const after = inbox.get(directiveId);
	if (after?.state === "acknowledged") {
		return { ok: false, reason: `the acknowledgement committed first (outcome ${after.outcome})`, outcome: after.outcome };
	}
	return { ok: false, reason: `the answer was refused: ${result.error.code}; the directive stands` };
}

/** Every live session, metadata only; null when the authority cannot be read. */
export async function liveSessions(deps: FeatureDeps): Promise<LiveSessionMetadata[] | null> {
	const authority = deps.substrate.liveSessions;
	if (!authority) return null;
	const sessions: LiveSessionMetadata[] = [];
	let cursor: string | undefined;
	for (let page = 0; page < 10; page += 1) {
		const result = await authority.listVisible({ surface: "substrate", isOperator: true }, { limit: 200, ...(cursor === undefined ? {} : { cursor }) });
		if (!result.ok) return null;
		sessions.push(...result.sessions);
		cursor = result.nextCursor;
		if (cursor === undefined) break;
	}
	return sessions;
}

/** Null when the actor may speak for the session: the server, or a caller holding the session's binding proof. */
export async function sessionProof(deps: FeatureDeps, actor: Actor, sessionId: string, binding: string | undefined): Promise<string | null> {
	if (actor.isServer) return null;
	const authority = deps.substrate.liveSessions;
	if (!authority) return "the session authority is unavailable";
	const result = await authority.read(
		{ caller: { surface: actor.surface, isOperator: false }, sessionId, ...(binding === undefined ? {} : { sessionBinding: binding }) },
		"private-read",
	);
	return result.ok ? null : "the session binding does not prove this session";
}

/** Every matching event, newest first; null when the ledger cannot be read. */
export async function readLedger(deps: FeatureDeps, filter: Omit<LedgerFilter, "limit">): Promise<SubstrateEvent[] | null> {
	try {
		return await Array.fromAsync(walkLedger(deps, filter));
	} catch {
		return null;
	}
}

/** Who a session was issued to, open or not; null when the registry cannot say. */
export async function sessionOrigin(deps: FeatureDeps, sessionId: string): Promise<{ surface: Surface; repo: string } | null> {
	const origin = await deps.substrate.liveSessions?.originOf(sessionId);
	return origin?.ok ? { surface: origin.ownerSurface, repo: origin.repoId } : null;
}

/** Whether the server, or the given surface itself, appended this event. The event's own `surface` proves nothing. */
export function writtenBy(event: SubstrateEvent, surface: string | null): boolean {
	const writer = writerOf(event);
	return writer === "server" || (writer !== null && writer === surface);
}

export function actionOf(event: SubstrateEvent): string {
	const action = event.action ?? event.payload["action"];
	return typeof action === "string" ? action : "";
}

export function text(payload: Record<string, unknown>, key: string): string | null {
	const value = payload[key];
	return typeof value === "string" && value !== "" ? value : null;
}

/** A ledger event showing the session changed something: an edit, shell or commit, or a mutating tool receipt. */
export function isMutation(event: SubstrateEvent): boolean {
	if (event.kind === "file.edit" || event.kind === "shell" || event.kind === "commit") return true;
	const capture = captureOf(event);
	return capture !== null && (capture.outcome === "ok" || capture.outcome === "error") && mutatingTool(capture.tool);
}

/** What one event did, for comparing behaviour before and after a directive. */
export function signature(event: SubstrateEvent): string {
	const capture = captureOf(event);
	return capture === null ? `${event.kind}:${event.summary}` : `${capture.tool}:${capture.args_digest}`;
}

/** The paths an event names, from its payload and its summary. */
export function pathsOf(event: SubstrateEvent): string[] {
	const paths: string[] = [];
	for (const key of ["path", "file", "file_path"]) {
		const value = text(event.payload, key);
		if (value !== null) paths.push(value);
	}
	const files = event.payload["files"];
	if (Array.isArray(files)) for (const file of files) if (typeof file === "string") paths.push(file);
	const summary = captureOf(event)?.summary ?? event.summary;
	for (const word of summary.split(/\s+/)) if (word.includes("/") || /\.[A-Za-z0-9]{1,8}$/.test(word)) paths.push(word);
	return paths;
}

export function pathMatches(pattern: string, paths: readonly string[]): boolean {
	const glob = new Bun.Glob(pattern);
	return paths.some((path) => path === pattern || path.startsWith(`${pattern}/`) || glob.match(path));
}

/** Every matching record; with a `limit`, one page of at most that many. */
export async function records<D>(context: ServerContext, feature: FeatureId, filter: FeatureFilter): Promise<FeatureRecord<D>[]> {
	if (filter.limit !== undefined) return context.features.list<D>(feature, filter);
	return Array.fromAsync(walkRecords<D>(context, feature, filter));
}
