/** CF-STEERING-13 arbitration of contradicting directives, CF-STEERING-14 conditional and scheduled directives. */
import { z } from "zod";
import { compareDirectives, STEERING_PRIORITIES, type SteeringDirective, type SteeringRecord } from "../../../planning/steering.ts";
import { STEERING_QUEUED_ACTION } from "../../../planning/steering-delivery.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { ConditionalDirective, DirectiveContention } from "../../catalogue/steering.ts";
import { action, creation, feature, query, type FeatureDeps, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import {
	ID, BODY, BINDING, NONE, actionOf, answerDirective, held, inboxOf, isMutation, liveSessions, nowIso, pathMatches, pathsOf, queueDirective, readLedger, records, sessionProof, sha, text,
} from "./lib.ts";

const CONTENTION = "CF-STEERING-13";
const CONDITIONAL = "CF-STEERING-14";

export type ContentionData = DirectiveContention;

const queuedRedirects = (deps: FeatureDeps, sessionId: string): string[] =>
	(inboxOf(deps)?.queuedFor(sessionId) ?? []).filter((entry) => entry.record.directive.action === "redirect").map((entry) => entry.record.directive.id);

/**
 * Directive ids kept from injection: those of an unresolved contention, and every redirect while two or more are queued,
 * read from the inbox so the hold stands before any record of it does. Throws when the arbiter's records cannot be read.
 */
export async function heldByContention(context: ServerContext, sessionId: string): Promise<Set<string>> {
	const open = await records<ContentionData>(context, CONTENTION, { state: "held", keyPrefix: `${sessionId}:` });
	const blocked = new Set(open.flatMap((record) => record.data.directiveIds));
	const redirects = queuedRedirects(context.deps, sessionId);
	if (redirects.length >= 2) for (const id of redirects) blocked.add(id);
	return blocked;
}

const queuedRecord = (deps: FeatureDeps, id: string): Extract<SteeringRecord, { state: "queued" }> | null => {
	const record = held(deps, id);
	return record?.state === "queued" ? record : null;
};

const stillQueued = (deps: FeatureDeps, ids: readonly string[]): SteeringDirective[] =>
	ids.map((id) => queuedRecord(deps, id)?.directive).filter((directive) => directive !== undefined);

/** Declines every directive but the winner. Idempotent: one already answered stays as it is. */
async function declineLosers(deps: FeatureDeps, ids: readonly string[], winner: string | null): Promise<string | null> {
	for (const id of ids) {
		if (id === winner || queuedRecord(deps, id) === null) continue;
		const result = await answerDirective(deps, id, "declined", { reason: "withdrawn" });
		if (!result.ok && result.outcome === undefined) return result.reason;
	}
	return null;
}

const AUTHOR_RANK = { human: 1, agent: 0 } as const;
const PRIORITY_RANK = { high: 2, normal: 1, low: 0 } as const;

/** The directive priority and author rank pick, or null when they tie. */
function ranked(deps: FeatureDeps, ids: readonly string[]): string | null {
	const open = stillQueued(deps, ids);
	const score = (directive: SteeringDirective): number => PRIORITY_RANK[directive.priority] * 2 + AUTHOR_RANK[directive.author.kind];
	const [first, second] = open.sort((a, b) => score(b) - score(a));
	if (first === undefined) return null;
	return second === undefined || score(first) > score(second) ? first.id : null;
}

const contentionKey = (sessionId: string, ids: readonly string[]): string => `${sessionId}:${sha([...ids].sort().join("\0")).slice(0, 32)}`;

export const contention = feature<ContentionData>({
	id: CONTENTION,
	create: creation<ContentionData, { session_id: string; directive_ids: string[] }>({
		role: "operator",
		input: z.object({ session_id: ID, directive_ids: z.array(ID).min(1).max(20) }),
		key: (input) => contentionKey(input.session_id, input.directive_ids),
		guard: ({ deps, input }) => {
			for (const id of input.directive_ids) {
				const record = queuedRecord(deps, id);
				if (record === null || record.directive.targetSessionId !== input.session_id) return "every directive must be queued for this session";
				if (record.directive.action === "pause") return "a pause is never held; it applies at once";
			}
			return null;
		},
		data: ({ input }) => ({ sessionId: input.session_id, directiveIds: [...new Set(input.directive_ids)].sort(), resolvedBy: null, winner: null }),
		event: "steering.contended",
	}),
	actions: {
		hold: action<ContentionData, unknown>({
			from: ["contended"],
			to: "held",
			role: "operator",
			input: NONE,
			guard: ({ deps, record }) => (stillQueued(deps, record.data.directiveIds).filter((directive) => directive.action === "redirect").length >= 2 ? null : "no second incompatible directive is queued"),
		}),
		pick: action<ContentionData, { winner: string }>({
			from: ["held"],
			to: "resolved",
			role: "operator",
			input: z.object({ winner: ID }),
			guard: async ({ deps, record, input }) => {
				if (!record.data.directiveIds.includes(input.winner)) return "the winner is not one of the contended directives";
				return declineLosers(deps, record.data.directiveIds, input.winner);
			},
			data: ({ record, input, actor }) => ({ ...record.data, winner: input.winner, resolvedBy: actor.surface }),
			event: "steering.resolved",
		}),
		rank: action<ContentionData, unknown>({
			from: ["held"],
			to: "resolved",
			role: "operator",
			input: NONE,
			guard: async ({ deps, record }) => {
				const open = stillQueued(deps, record.data.directiveIds);
				const winner = ranked(deps, record.data.directiveIds);
				if (open.length > 1 && winner === null) return "priority and author rank tie; an operator must pick";
				return declineLosers(deps, record.data.directiveIds, winner);
			},
			data: ({ deps, record }) => ({ ...record.data, winner: stillQueued(deps, record.data.directiveIds)[0]?.id ?? null, resolvedBy: "rank" }),
			event: "steering.resolved",
		}),
		withdraw: action<ContentionData, { directive_id: string }>({
			from: ["contended"],
			to: "resolved",
			role: "surface",
			input: z.object({ directive_id: ID }),
			guard: async ({ deps, record, actor, input }) => {
				if (!record.data.directiveIds.includes(input.directive_id)) return "the directive is not part of this contention";
				const later = record.data.directiveIds
					.map((id) => held(deps, id)?.directive)
					.filter((directive) => directive !== undefined)
					.sort((a, b) => b.createdAtMs - a.createdAtMs)[0];
				if (later?.id !== input.directive_id) return "only the later directive is withdrawn";
				if (!actor.isServer && !actor.isOperator && actor.surface !== later.author.principalId) return "only its author withdraws a directive";
				if (queuedRecord(deps, later.id) === null) return null;
				const result = await answerDirective(deps, later.id, "declined", { reason: "withdrawn" });
				return result.ok ? null : result.reason;
			},
			data: ({ record, actor }) => ({ ...record.data, resolvedBy: actor.surface }),
			event: "steering.resolved",
		}),
	},
	queries: {
		/** What may be injected now. A pause is never held. With the arbiter down everything is delivered, marked contended. */
		deliverable: query<{ session_id: string; session_binding?: string | undefined }>({
			role: "surface",
			input: z.object({ session_id: ID, session_binding: BINDING }),
			run: async (context) => {
				const { deps, actor, input } = context;
				const refusal = actor.isOperator ? null : await sessionProof(deps, actor, input.session_id, input.session_binding);
				if (refusal !== null) return { refused: refusal };
				const queued = (inboxOf(deps)?.queuedFor(input.session_id) ?? []).map((entry) => entry.record.directive);
				const view = (directive: SteeringDirective, contended: boolean) => ({ id: directive.id, action: directive.action, body: directive.body, contended });
				try {
					const blocked = await heldByContention(context, input.session_id);
					return { directives: queued.filter((directive) => !blocked.has(directive.id)).sort(compareDirectives).map((directive) => view(directive, false)), held: blocked.size };
				} catch {
					return { directives: queued.map((directive) => view(directive, directive.action !== "pause")), held: 0 };
				}
			},
		}),
	},
	observe: {
		wants: (event) => actionOf(event) === STEERING_QUEUED_ACTION,
		handle: async (event, context) => {
			const id = text(event.payload, "directive_id");
			const sessionId = text(event.payload, "session_id");
			if (id === null || sessionId === null || queuedRecord(context.deps, id)?.directive.action !== "redirect") return;
			const ids = queuedRedirects(context.deps, sessionId).slice(-20);
			if (ids.length < 2) return;
			const created = await context.features.create<ContentionData>(CONTENTION, { session_id: sessionId, directive_ids: ids });
			if (created.ok && created.record.state === "contended") await context.features.act(CONTENTION, created.record.key, "hold");
		},
	},
	sweep: {
		everySeconds: 15,
		run: async (context) => {
			// The guard refuses a tie, which stays held for an operator.
			for (const record of await records<ContentionData>(context, CONTENTION, { state: "held" })) await context.features.act(CONTENTION, record.key, "rank");
		},
	},
});

export type ConditionalData = ConditionalDirective & {
	harnessSessionId: string | null;
	armedAt: string;
	triggerEventId: string | null;
	/** True when the trigger was evaluated on catch-up, well after its event. */
	late: boolean;
};

interface ArmInput {
	conditional_id: string;
	target_session_id: string;
	harness_session_id?: string | undefined;
	action: "annotate" | "redirect" | "pause";
	priority?: "low" | "normal" | "high" | undefined;
	body: string;
	trigger: { event_kind?: string | undefined; path_scope?: string | undefined; not_before?: string | undefined };
	expires_at: string;
}

export const LATE_TRIGGER_MS = 60_000;
/** The trigger event id of a scheduled directive, which no ledger event fires. */
const CLOCK_TRIGGER = "clock";

/** Whether this event, from the target session, satisfies the armed trigger. */
function fires(data: ConditionalData, event: SubstrateEvent): boolean {
	if (event.session_id !== data.directive.targetSessionId && event.session_id !== data.harnessSessionId) return false;
	const ts = Date.parse(event.ts);
	if (ts < Date.parse(data.armedAt) || ts >= Date.parse(data.expiresAt)) return false;
	if (data.trigger.notBefore !== undefined && ts < Date.parse(data.trigger.notBefore)) return false;
	const { eventKind, pathScope } = data.trigger;
	if (eventKind !== "" && eventKind !== event.kind && !(eventKind === "file.edit" && isMutation(event))) return false;
	if (pathScope !== undefined) return isMutation(event) && pathMatches(pathScope, pathsOf(event));
	return eventKind !== "";
}

async function triggerEvents(deps: FeatureDeps, data: ConditionalData): Promise<SubstrateEvent[]> {
	const found: SubstrateEvent[] = [];
	for (const session of [data.directive.targetSessionId, data.harnessSessionId]) {
		if (session === null) continue;
		found.push(...((await readLedger(deps, { session_id: session, since: data.armedAt })) ?? []));
	}
	return found;
}

const scheduledDue = (deps: FeatureDeps, data: ConditionalData): boolean =>
	data.trigger.eventKind === "" && data.trigger.pathScope === undefined && data.trigger.notBefore !== undefined && deps.now().getTime() >= Date.parse(data.trigger.notBefore);

const pastExpiry = (deps: FeatureDeps, data: ConditionalData): boolean => deps.now().getTime() >= Date.parse(data.expiresAt);

async function targetOpen(deps: FeatureDeps, sessionId: string): Promise<boolean | null> {
	const sessions = await liveSessions(deps);
	return sessions === null ? null : sessions.some((session) => session.session_id === sessionId);
}

async function fire(context: ServerContext, key: string, eventId: string): Promise<void> {
	const triggered = await context.features.act(CONDITIONAL, key, "trigger", { event_id: eventId });
	if (triggered.ok) await context.features.act(CONDITIONAL, key, "queue");
}

export const conditional = feature<ConditionalData>({
	id: CONDITIONAL,
	create: creation<ConditionalData, ArmInput>({
		role: "operator",
		input: z.object({
			conditional_id: ID,
			target_session_id: ID,
			harness_session_id: ID.optional(),
			action: z.enum(["annotate", "redirect", "pause"]),
			priority: z.enum(STEERING_PRIORITIES).optional(),
			body: BODY,
			trigger: z.object({ event_kind: z.string().max(64).optional(), path_scope: z.string().min(1).max(500).optional(), not_before: z.iso.datetime().optional() }),
			expires_at: z.iso.datetime(),
		}),
		key: (input) => input.conditional_id,
		guard: ({ deps, input }) => {
			if (Date.parse(input.expires_at) <= deps.now().getTime()) return "expires_at is already past";
			const { event_kind, path_scope, not_before } = input.trigger;
			return event_kind === undefined && path_scope === undefined && not_before === undefined ? "a trigger needs an event kind, a path scope or a time" : null;
		},
		data: ({ deps, input, actor }) => ({
			directive: {
				id: `cond-${sha(input.conditional_id).slice(0, 32)}`,
				author: { principalId: actor.surface, kind: "human" },
				createdAtMs: deps.now().getTime(),
				priority: input.priority ?? "normal",
				targetSessionId: input.target_session_id,
				action: input.action,
				body: input.body,
				conflictsWithActivePlan: false,
			},
			trigger: {
				eventKind: input.trigger.event_kind ?? "",
				...(input.trigger.path_scope === undefined ? {} : { pathScope: input.trigger.path_scope }),
				...(input.trigger.not_before === undefined ? {} : { notBefore: input.trigger.not_before }),
			},
			expiresAt: input.expires_at,
			harnessSessionId: input.harness_session_id ?? null,
			armedAt: nowIso(deps),
			triggerEventId: null,
			late: false,
		}),
		event: "steering.armed",
	}),
	actions: {
		trigger: action<ConditionalData, { event_id: string }>({
			from: ["armed"],
			to: "triggered",
			role: "server",
			input: z.object({ event_id: ID }),
			guard: async ({ deps, record, input }) => {
				if (input.event_id === CLOCK_TRIGGER) return scheduledDue(deps, record.data) && !pastExpiry(deps, record.data) ? null : "the scheduled time has not come";
				return (await triggerEvents(deps, record.data)).some((event) => event.id === input.event_id && fires(record.data, event)) ? null : "no matching event is recorded under this id";
			},
			data: async ({ deps, record, input }) => {
				const event = input.event_id === CLOCK_TRIGGER ? undefined : (await triggerEvents(deps, record.data)).find((candidate) => candidate.id === input.event_id);
				const at = event === undefined ? Date.parse(record.data.trigger.notBefore ?? nowIso(deps)) : Date.parse(event.ts);
				return { ...record.data, triggerEventId: input.event_id, late: deps.now().getTime() - at > LATE_TRIGGER_MS };
			},
			event: "steering.triggered",
		}),
		queue: action<ConditionalData, unknown>({
			from: ["triggered"],
			to: "queued",
			role: "server",
			input: NONE,
			guard: async ({ deps, record }) => {
				const { directive } = record.data;
				if ((await targetOpen(deps, directive.targetSessionId)) !== true) return "the target session is not live";
				return queueDirective(deps, {
					id: directive.id,
					sessionId: directive.targetSessionId,
					action: directive.action,
					priority: directive.priority,
					body: directive.body,
					principal: directive.author.principalId,
				});
			},
		}),
		expire: action<ConditionalData, unknown>({
			from: ["armed", "triggered"],
			to: "expired",
			role: "server",
			input: NONE,
			guard: async ({ deps, record }) => {
				if (record.state === "armed") return pastExpiry(deps, record.data) ? null : "expires_at has not passed";
				return (await targetOpen(deps, record.data.directive.targetSessionId)) === false ? null : "the target has not closed";
			},
		}),
	},
	observe: {
		wants: (event) => event.session_id !== null && (event.kind === "tool.call" || event.kind === "file.edit" || event.kind === "shell" || event.kind === "commit" || event.kind === "session.end"),
		handle: async (event, context) => {
			for (const record of await records<ConditionalData>(context, CONDITIONAL, { state: "armed" })) {
				if (fires(record.data, event)) await fire(context, record.key, event.id);
			}
		},
	},
	sweep: {
		everySeconds: 15,
		run: async (context) => {
			for (const record of await records<ConditionalData>(context, CONDITIONAL, { state: ["armed", "triggered"] })) {
				if (record.state === "triggered") {
					const moved = await context.features.act(CONDITIONAL, record.key, "queue");
					if (!moved.ok) await context.features.act(CONDITIONAL, record.key, "expire");
					continue;
				}
				// Catch-up for events the consumer never delivered.
				const missed = (await triggerEvents(context.deps, record.data)).filter((event) => fires(record.data, event)).at(-1);
				if (missed !== undefined) await fire(context, record.key, missed.id);
				else if (scheduledDue(context.deps, record.data) && !pastExpiry(context.deps, record.data)) await fire(context, record.key, CLOCK_TRIGGER);
				else if (pastExpiry(context.deps, record.data)) await context.features.act(CONDITIONAL, record.key, "expire");
			}
		},
	},
});

export const CONTENTION_MODULES: readonly FeatureModule[] = [contention, conditional];
