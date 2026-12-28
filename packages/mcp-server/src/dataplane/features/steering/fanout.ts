/** CF-STEERING-10 fan-out with quorum, CF-STEERING-11 retargeting across session rotation. */
import { z } from "zod";
import type { LiveSessionMetadata } from "../../../planning/steering-sessions-store.ts";
import { STEERING_PRIORITIES, type SteeringDirective } from "../../../planning/steering.ts";
import { operatorSurfaces } from "../../../config.ts";
import { scopeRepoId } from "../../../event.ts";
import type { DirectiveFanout, DirectiveRetarget } from "../../catalogue/steering.ts";
import { action, creation, feature, query, writerOf, type Actor, type FeatureDeps, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { ID, BODY, NONE, DIRECTIVE_TTL_MS, ageMs, answerDirective, held, liveSessions, nowIso, queueDirective, readLedger, records, sessionAnswer, sessionOrigin, sha, text } from "./lib.ts";

const FANOUT = "CF-STEERING-10";
const RETARGET = "CF-STEERING-11";
const DURABLE_INBOX = "CF-STEERING-02";

interface Selector {
	graph_id?: string | undefined;
	repo?: string | undefined;
	surface?: string | undefined;
}

export type FanoutData = DirectiveFanout & {
	author: string;
	action: SteeringDirective["action"];
	priority: SteeringDirective["priority"];
	body: string;
	expiresAtMs: number;
};

interface FanoutInput {
	idempotency_key: string;
	selector: Selector;
	action: SteeringDirective["action"];
	priority?: SteeringDirective["priority"] | undefined;
	body: string;
	quorum: number;
	ttl_s?: number | undefined;
}

/** The live sessions a selector names now; null when the registry cannot be read. */
async function selected(deps: FeatureDeps, selector: DirectiveFanout["selector"]): Promise<LiveSessionMetadata[] | null> {
	let sessions = await liveSessions(deps);
	if (sessions === null) return null;
	const { repo, surface, graphId } = selector;
	if (repo !== undefined) sessions = sessions.filter((session) => session.repo_id === scopeRepoId(repo));
	if (surface !== undefined) sessions = sessions.filter((session) => session.surface === surface);
	if (graphId !== undefined) {
		const registry = await deps.substrate.sessionRegistrySnapshot({ repo: repo ?? null }, "substrate");
		if (!registry.ok || registry.snapshot.degraded) return null;
		const onGraph = new Set(registry.snapshot.entries.filter((entry) => entry.graph_id === graphId).map((entry) => entry.session_id));
		sessions = sessions.filter((session) => onGraph.has(session.session_id));
	}
	return sessions;
}

const selectorOf = (input: Selector): DirectiveFanout["selector"] => ({
	...(input.graph_id === undefined ? {} : { graphId: input.graph_id }),
	...(input.repo === undefined ? {} : { repo: input.repo }),
	...(input.surface === undefined ? {} : { surface: input.surface }),
});

const fanoutKey = (author: string, idempotencyKey: string): string => `${author}:${idempotencyKey}`;

/** Targets whose session answered. A directive the plane closed itself is no answer. */
async function acknowledged(context: ServerContext, data: FanoutData): Promise<string[]> {
	const found: string[] = [];
	for (const target of data.targets) {
		const inbox = held(context.deps, target.directiveId);
		if (inbox?.state === "acknowledged" ? sessionAnswer(inbox) !== null : (await context.features.get(DURABLE_INBOX, target.directiveId))?.state === "acknowledged") {
			found.push(target.sessionId);
		}
	}
	return found;
}

export const fanout = feature<FanoutData>({
	id: FANOUT,
	create: creation<FanoutData, FanoutInput>({
		role: "operator",
		input: z.object({
			idempotency_key: ID,
			selector: z
				.object({ graph_id: z.string().max(128).optional(), repo: z.string().max(200).optional(), surface: z.string().max(64).optional() })
				.refine((value) => value.graph_id !== undefined || value.repo !== undefined || value.surface !== undefined, "a selector names a graph, repository or surface"),
			action: z.enum(["pause", "redirect", "annotate"]),
			priority: z.enum(STEERING_PRIORITIES).optional(),
			body: BODY,
			quorum: z.number().int().min(1).max(500),
			ttl_s: z.number().int().min(10).max(86_400).optional(),
		}),
		key: (input, actor) => fanoutKey(actor.surface, input.idempotency_key),
		guard: async ({ deps, input }) => {
			const sessions = await selected(deps, selectorOf(input.selector));
			if (sessions === null) return "the session registry cannot be read; nothing is dispatched";
			if (sessions.length === 0) return "no live session matches the selector";
			if (sessions.length > 500) return "more than 500 sessions match; narrow the selector";
			return input.quorum <= sessions.length ? null : `the quorum exceeds the ${sessions.length} matching sessions`;
		},
		data: async ({ deps, input, actor }) => {
			const sessions = await selected(deps, selectorOf(input.selector));
			if (sessions === null) throw new Error("the session registry became unreadable");
			const fanoutId = `fan-${sha(fanoutKey(actor.surface, input.idempotency_key)).slice(0, 24)}`;
			return {
				fanoutId,
				selector: selectorOf(input.selector),
				targets: sessions.map((session, index) => ({ sessionId: session.session_id, directiveId: `${fanoutId}-${index + 1}` })),
				quorum: input.quorum,
				author: actor.surface,
				action: input.action,
				priority: input.priority ?? "normal",
				body: input.body,
				expiresAtMs: deps.now().getTime() + (input.ttl_s ?? 3600) * 1000,
			};
		},
	}),
	actions: {
		dispatch: action<FanoutData, unknown>({
			from: ["resolving"],
			to: "dispatched",
			role: "operator",
			input: NONE,
			guard: async ({ deps, record }) => {
				const { data } = record;
				if (data.targets.length === 0) return "no targets were snapshotted";
				for (const target of data.targets) {
					const problem = await queueDirective(deps, { id: target.directiveId, sessionId: target.sessionId, action: data.action, priority: data.priority, body: data.body, principal: data.author });
					if (problem !== null) return `${target.sessionId}: ${problem}`;
				}
				return null;
			},
			event: "steering.fanout",
		}),
		satisfy: action<FanoutData, unknown>({
			from: ["dispatched", "partial"],
			to: "satisfied",
			role: "operator",
			input: NONE,
			guard: async (context) => ((await acknowledged(context, context.record.data)).length >= context.record.data.quorum ? null : "the quorum has not answered"),
			event: "steering.fanout.satisfied",
		}),
		lapse: action<FanoutData, unknown>({
			from: ["dispatched"],
			to: "partial",
			role: "operator",
			input: NONE,
			guard: async (context) => {
				if (context.deps.now().getTime() < context.record.data.expiresAtMs) return "the TTL has not ended";
				return (await acknowledged(context, context.record.data)).length < context.record.data.quorum ? null : "the quorum was reached";
			},
		}),
	},
	queries: {
		status: query<{ key: string }>({
			role: "operator",
			input: z.object({ key: z.string().min(1).max(256) }),
			run: async (context) => {
				const record = await context.features.get<FanoutData>(FANOUT, context.input.key);
				if (record === null) return { found: false };
				const targeted = new Set(record.data.targets.map((target) => target.sessionId));
				const now = await selected(context.deps, record.data.selector);
				return {
					found: true,
					fanout_id: record.data.fanoutId,
					state: record.state,
					targets: record.data.targets,
					acknowledged: await acknowledged(context, record.data),
					not_targeted: now === null ? null : now.map((session) => session.session_id).filter((id) => !targeted.has(id)),
				};
			},
		}),
	},
	sweep: {
		everySeconds: 10,
		run: async (context) => {
			for (const record of await records<FanoutData>(context, FANOUT, { state: ["dispatched", "partial"] })) {
				const moved = await context.features.act(FANOUT, record.key, "satisfy");
				if (!moved.ok && record.state === "dispatched") await context.features.act(FANOUT, record.key, "lapse");
			}
		},
	},
});

export type RetargetData = DirectiveRetarget & {
	surface: string;
	repo: string;
	action: SteeringDirective["action"];
	queuedAtMs: number;
	/** True when the server or an operator, not the successor itself, recorded that it continues the stranded session. */
	proven: boolean;
	createdAt: string;
	refusals: number;
};

/**
 * What the ledger shows about `to` continuing `from`. `claimed`: the successor's own surface says so, which shows the
 * lineage but moves nothing by itself. `attested`: the server or another operator says so.
 */
async function lineageOf(deps: FeatureDeps, from: string, to: string, surface: string): Promise<"attested" | "claimed" | null> {
	const operators = operatorSurfaces(deps.config);
	let found: "claimed" | null = null;
	for (const event of (await readLedger(deps, { session_id: to })) ?? []) {
		if (text(event.payload, "previous_session_id") !== from) continue;
		const writer = writerOf(event);
		if (writer === "server" || (writer !== null && writer !== surface && operators.has(writer))) return "attested";
		if (writer === surface) found = "claimed";
	}
	return found;
}

const successors = (sessions: readonly LiveSessionMetadata[], data: RetargetData): LiveSessionMetadata[] =>
	sessions.filter((session) => session.session_id !== data.fromSessionId && session.surface === data.surface && session.repo_id === data.repo);

async function successorRefusal(deps: FeatureDeps, data: RetargetData): Promise<string | null> {
	const sessions = await liveSessions(deps);
	if (sessions === null) return "lineage is unknown while the registry is unreadable; the directive stays stranded";
	return successors(sessions, data).some((session) => session.session_id === data.toSessionId) ? null : "no live successor of the same surface and repository is found";
}

/** The automatic path: one candidate, proven lineage, and not a redirect. */
async function policyRefusal(deps: FeatureDeps, data: RetargetData): Promise<string | null> {
	if (data.action === "redirect") return "a redirect needs operator confirmation";
	if (!(data.proven || (await lineageOf(deps, data.fromSessionId, data.toSessionId, data.surface)) === "attested")) return "lineage is not proven; an operator must accept";
	const sessions = await liveSessions(deps);
	return sessions !== null && successors(sessions, data).length === 1 ? null : "more than one successor is live; an operator must accept";
}

const mayRetarget = (actor: Actor, surface: string): string | null => (actor.isOperator || actor.isServer || actor.surface === surface ? null : "only the owner surface or an operator may retarget");

export const retarget = feature<RetargetData>({
	id: RETARGET,
	read: (actor, record) => actor.isOperator || actor.surface === record.owner || actor.surface === record.data.surface,
	create: creation<RetargetData, { directive_id: string; to_session_id: string }>({
		role: "surface",
		input: z.object({ directive_id: ID, to_session_id: ID }),
		key: (input) => `${input.directive_id}:${input.to_session_id}`,
		guard: async ({ deps, input, actor }) => {
			const inbox = held(deps, input.directive_id);
			if (inbox?.state !== "queued") return "the inbox holds no queued directive with this id";
			const from = inbox.directive.targetSessionId;
			if (from === input.to_session_id) return "the successor must be another session";
			const sessions = await liveSessions(deps);
			if (sessions === null || sessions.some((session) => session.session_id === from)) return "the target session is not known to be gone";
			const origin = await sessionOrigin(deps, from);
			if (origin === null) return `lineage unknown: directive ${input.directive_id} stays stranded`;
			return mayRetarget(actor, origin.surface);
		},
		data: async ({ deps, input }) => {
			const inbox = held(deps, input.directive_id);
			if (inbox === null) throw new Error("the inbox lost the directive between guard and record");
			const from = inbox.directive.targetSessionId;
			const origin = await sessionOrigin(deps, from);
			if (origin === null) throw new Error("the lineage became unreadable");
			const lineage = await lineageOf(deps, from, input.to_session_id, origin.surface);
			return {
				directiveId: input.directive_id,
				fromSessionId: from,
				toSessionId: input.to_session_id,
				lineage: lineage === null ? [from] : [from, input.to_session_id],
				surface: origin.surface,
				repo: origin.repo,
				action: inbox.directive.action,
				queuedAtMs: inbox.queuedAtMs,
				proven: lineage === "attested",
				createdAt: nowIso(deps),
				refusals: 0,
			};
		},
	}),
	actions: {
		propose: action<RetargetData, { after_refusals: number }>({
			from: ["stranded"],
			to: "proposed",
			role: "surface",
			input: z.object({ after_refusals: z.number().int().nonnegative() }),
			guard: async ({ deps, record, actor }) => mayRetarget(actor, record.data.surface) ?? successorRefusal(deps, record.data),
		}),
		accept: action<RetargetData, unknown>({
			from: ["proposed"],
			to: "moved",
			role: "surface",
			input: NONE,
			guard: async (context) => {
				const { deps, record, actor } = context;
				const { data } = record;
				if (!actor.isOperator) {
					if (!actor.isServer) return "only an operator or policy accepts a retarget";
					const refusal = await policyRefusal(deps, data);
					if (refusal !== null) return refusal;
				}
				const gone = await successorRefusal(deps, data);
				if (gone !== null) return gone;
				const moved = await records<RetargetData>(context, RETARGET, { keyPrefix: `${data.directiveId}:`, state: "moved" });
				if (moved.length > 0) return "the directive already moved";
				const inbox = held(deps, data.directiveId);
				if (inbox === null) return "the inbox no longer holds the directive";
				if (inbox.state === "acknowledged") return "the directive was answered";
				const problem = await queueDirective(deps, {
					id: `rt-${sha(record.key).slice(0, 32)}`,
					sessionId: data.toSessionId,
					action: inbox.directive.action,
					priority: inbox.directive.priority,
					body: inbox.directive.body,
					principal: inbox.directive.author.principalId,
				});
				if (problem !== null) return problem;
				const original = await answerDirective(deps, data.directiveId, "declined", { reason: "withdrawn" });
				return original.ok ? null : original.reason;
			},
			event: "steering.retargeted",
		}),
		refuse: action<RetargetData, unknown>({
			from: ["proposed"],
			to: "stranded",
			role: "operator",
			input: NONE,
			data: ({ record }) => ({ ...record.data, refusals: record.data.refusals + 1 }),
		}),
		expire: action<RetargetData, unknown>({
			from: ["stranded"],
			to: "expired",
			role: "server",
			input: NONE,
			guard: ({ deps, record }) => (ageMs(deps, record.data.createdAt) >= DIRECTIVE_TTL_MS ? null : "the TTL has not passed"),
		}),
	},
	sweep: {
		everySeconds: 15,
		run: async (context) => {
			for (const record of await records<RetargetData>(context, RETARGET, { state: ["stranded", "proposed"] })) {
				// A refusal is an operator's answer: it is not re-proposed by the sweep.
				if (record.state === "proposed") await context.features.act(RETARGET, record.key, "accept");
				else if (record.data.refusals === 0) {
					const proposed = await context.features.act(RETARGET, record.key, "propose", { after_refusals: 0 });
					if (proposed.ok) await context.features.act(RETARGET, record.key, "accept");
				}
				if (record.state === "stranded") await context.features.act(RETARGET, record.key, "expire");
			}
		},
	},
});

export const FANOUT_MODULES: readonly FeatureModule[] = [fanout, retarget];
