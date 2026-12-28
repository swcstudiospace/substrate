/** CF-STEERING-01 one directive lifecycle, CF-STEERING-02 an inbox that survives restart. */
import { z } from "zod";
import type { SteeringDirective, SteeringRecord } from "../../../planning/steering.ts";
import { SteeringDirectiveSchema, STEERING_PRIORITIES, STEERING_ACTIONS, STEERING_OUTCOMES } from "../../../planning/steering.ts";
import { MESSAGE_DELIVERED_ACTION } from "../../../steering-messaging.ts";
import { STEERING_QUEUED_ACTION } from "../../../planning/steering-delivery.ts";
import { STEERING_DIRECTIVE_ACTION } from "../../../loop-steering.ts";
import type { InboxProjection, UnifiedDirective } from "../../catalogue/steering.ts";
import { action, creation, feature, query, writerOf, type FeatureApi, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import type { ControlSteeringCommand } from "../../../planes/spacetime-control.ts";
import { controlOf } from "./control.ts";
import {
	ID, BINDING, BODY, NONE, DIRECTIVE_TTL_MS, NO_INBOX,
	actionOf, answerDirective, held, inboxOf, queueDirective, readLedger, records, sessionAnswer, sessionOrigin, sessionProof, text, writtenBy,
} from "./lib.ts";

const LIFECYCLE = "CF-STEERING-01";
const INBOX = "CF-STEERING-02";

type ReportSource = UnifiedDirective["source"];

export type UnifiedData = UnifiedDirective & { expiresAtMs: number; reportedBy: ReportSource | null };

const COMMAND_VERB: Record<ControlSteeringCommand["kind"], UnifiedDirective["verb"]> = { pause: "pause", resume: "resume", redirect: "redirect", note: "annotate", kill: "kill" };

/** The control-plane command, or null when there is none or it cannot be read. */
const commandView = async (deps: FeatureDeps, directiveId: string): Promise<ControlSteeringCommand | null> => (await controlOf(deps)?.steeringCommand(directiveId)) ?? null;

/** A command the module has decided was answered; `rejected` is its decline. */
const commandAnswered = (command: ControlSteeringCommand | null): boolean => command?.state === "applied" || command?.state === "rejected";

interface LoopView {
	status: "issued" | "delivered" | "acknowledged" | "applied" | "expired";
	graphId: string;
	nodeId: string | null;
	sessionId: string | null;
	expiresAtMs: number | null;
}

const LOOP_RANK = { issued: 0, delivered: 1, acknowledged: 2, applied: 3, expired: 3 } as const;

const isLoopStatus = (value: unknown): value is LoopView["status"] => typeof value === "string" && Object.hasOwn(LOOP_RANK, value);

/**
 * The furthest state the loop ledger records for a directive, or null when the loop never saw it. Only the server's
 * reports and those of the surface the target session was issued to count.
 */
async function loopView(deps: FeatureDeps, directiveId: string): Promise<LoopView | null> {
	const events = ((await readLedger(deps, { action: STEERING_DIRECTIVE_ACTION })) ?? []).filter((event) => actionOf(event) === STEERING_DIRECTIVE_ACTION && event.payload["directiveId"] === directiveId);
	// The inbox names the target; a directive it never held is aimed where its first stamped report says.
	let target = held(deps, directiveId)?.directive.targetSessionId ?? null;
	for (let index = events.length - 1; index >= 0 && target === null; index -= 1) {
		const event = events[index];
		if (event !== undefined && writerOf(event) !== null) target = text(event.payload, "sessionId") ?? event.session_id;
	}
	const surface = target === null ? null : ((await sessionOrigin(deps, target))?.surface ?? null);
	let view: LoopView | null = null;
	for (const event of events) {
		const status = event.payload["status"];
		const graphId = text(event.payload, "graphId");
		if (!writtenBy(event, surface) || !isLoopStatus(status) || graphId === null) continue;
		if (view !== null && LOOP_RANK[view.status] >= LOOP_RANK[status]) continue;
		const expiresAtMs = event.payload["expiresAtMs"];
		view = {
			status,
			graphId,
			nodeId: text(event.payload, "nodeId"),
			sessionId: text(event.payload, "sessionId") ?? event.session_id,
			expiresAtMs: typeof expiresAtMs === "number" ? expiresAtMs : null,
		};
	}
	return view;
}

async function deliveredNote(deps: FeatureDeps, directiveId: string): Promise<boolean> {
	const events = await readLedger(deps, { session_id: `steering-msg:${directiveId}` });
	return (events ?? []).some((event) => actionOf(event) === MESSAGE_DELIVERED_ACTION && writerOf(event) === "server");
}

async function reached(deps: FeatureDeps, directiveId: string, rank: 1 | 2, source: ReportSource): Promise<boolean> {
	if (sessionAnswer(held(deps, directiveId)) !== null) return true;
	if (source === "control-plane" && commandAnswered(await commandView(deps, directiveId))) return true;
	const loop = await loopView(deps, directiveId);
	if (loop !== null && loop.status !== "expired" && LOOP_RANK[loop.status] >= rank) return true;
	return rank === 1 && (await deliveredNote(deps, directiveId));
}

/** A move needs evidence; holding the session's proof is not evidence that anything happened. */
async function answeredGuard(deps: FeatureDeps, record: FeatureRecord<UnifiedData>, rank: 1 | 2, missing: string): Promise<string | null> {
	return (await reached(deps, record.key, rank, record.data.source)) ? null : missing;
}

/** Whether the plane closed the directive itself, so no session will answer it. */
const planeClosed = (record: SteeringRecord | null): boolean => record?.state === "acknowledged" && record.reason !== undefined;

async function terminalGuard(deps: FeatureDeps, directiveId: string, outcome: "applied" | "declined", source: ReportSource): Promise<string | null> {
	if (source === "control-plane") {
		const state = (await commandView(deps, directiveId))?.state;
		return state === (outcome === "applied" ? "applied" : "rejected") ? null : `the control plane has not recorded this command as ${outcome}`;
	}
	if (source === "loop") {
		if (outcome === "declined") return "the loop lifecycle has no declined outcome; it cannot report one";
		return (await loopView(deps, directiveId))?.status === "applied" ? null : "the loop has not recorded this directive as applied";
	}
	return sessionAnswer(held(deps, directiveId)) === outcome ? null : `the inbox holds no ${outcome} acknowledgement for this directive`;
}

/** Moves a lifecycle record as far as the inbox and the loop ledger show it has come. */
async function reconcile(context: ServerContext, key: string): Promise<void> {
	let record = await context.features.get<UnifiedData>(LIFECYCLE, key);
	if (record === null || record.state === "applied" || record.state === "declined" || record.state === "expired") return;
	const inbox = held(context.deps, key);
	const loop = await loopView(context.deps, key);
	const command = record.data.source === "control-plane" ? await commandView(context.deps, key) : null;
	const step = async (name: string, input?: unknown): Promise<void> => {
		const moved = await context.features.act<UnifiedData>(LIFECYCLE, key, name, input);
		if (moved.ok) record = moved.record;
	};
	const answered = sessionAnswer(inbox);
	if (record.state === "issued" && (answered !== null || commandAnswered(command) || (await reached(context.deps, key, 1, record.data.source)))) await step("deliver", {});
	if (record.state === "delivered" && (answered !== null || commandAnswered(command) || loop?.status === "acknowledged" || loop?.status === "applied")) await step("acknowledge", {});
	if (record.state === "acknowledged") {
		if (answered !== null) await step(answered === "applied" ? "apply" : "decline", { report_source: "inbox" });
		else if (loop?.status === "applied") await step("apply", { report_source: "loop" });
		else if (commandAnswered(command)) await step(command?.state === "applied" ? "apply" : "decline", { report_source: "control-plane" });
	}
	if ((record.state === "issued" || record.state === "delivered") && (planeClosed(inbox) || command?.state === "expired" || context.deps.now().getTime() >= record.data.expiresAtMs)) await step("expire", {});
}

const lifecycleTerminal = (name: "apply" | "decline", to: "applied" | "declined") =>
	action<UnifiedData, { report_source: ReportSource }>({
		from: ["acknowledged"],
		to,
		role: "surface",
		input: z.object({ report_source: z.enum(["inbox", "loop", "control-plane"]) }),
		guard: ({ deps, record, input }) => terminalGuard(deps, record.key, to, input.report_source),
		data: ({ record, input }) => ({ ...record.data, state: to, reportedBy: input.report_source }),
		...(name === "apply" ? { event: "steering.applied" } : {}),
	});

export const directiveLifecycle = feature<UnifiedData>({
	id: LIFECYCLE,
	create: creation<UnifiedData, { directive_id: string; source: "inbox" | "loop" | "control-plane" }>({
		role: "surface",
		input: z.object({ directive_id: ID, source: z.enum(["inbox", "loop", "control-plane"]) }),
		key: (input) => input.directive_id,
		guard: async ({ deps, input, actor }) => {
			const inbox = held(deps, input.directive_id);
			if (input.source === "inbox" && inbox === null) return "unmapped: the inbox holds no directive with this id";
			if (input.source === "loop" && (await loopView(deps, input.directive_id)) === null) return "unmapped: the loop ledger holds no directive with this id";
			if (input.source === "control-plane" && (await commandView(deps, input.directive_id)) === null) return "unmapped: the control plane holds no readable command with this id";
			if (actor.isServer || actor.isOperator || inbox?.directive.author.principalId === actor.surface) return null;
			return "only the operator or the directive's author may map it";
		},
		data: async ({ deps, input }) => {
			const inbox = held(deps, input.directive_id);
			const loop = await loopView(deps, input.directive_id);
			const command = input.source === "control-plane" ? await commandView(deps, input.directive_id) : null;
			return {
				directiveId: input.directive_id,
				sequence: inboxOf(deps)?.sequenceOf(input.directive_id) ?? 0,
				targetSessionId: inbox?.directive.targetSessionId ?? loop?.sessionId ?? command?.targetSessionId ?? "",
				verb: inbox?.directive.action ?? (command === null ? "annotate" : COMMAND_VERB[command.kind]),
				source: input.source,
				loopTarget: loop === null ? null : { graphId: loop.graphId, ...(loop.nodeId === null ? {} : { nodeId: loop.nodeId }), ...(loop.sessionId === null ? {} : { sessionId: loop.sessionId }) },
				state: "issued",
				expiresAtMs: loop?.expiresAtMs ?? (inbox?.queuedAtMs ?? command?.createdAtMs ?? deps.now().getTime()) + DIRECTIVE_TTL_MS,
				reportedBy: null,
			};
		},
		event: "steering.issued",
	}),
	actions: {
		deliver: action<UnifiedData, unknown>({
			from: ["issued"],
			to: "delivered",
			role: "surface",
			input: NONE,
			guard: ({ deps, record }) => answeredGuard(deps, record, 1, "the target session has not received this directive"),
			data: ({ record }) => ({ ...record.data, state: "delivered" }),
			event: "steering.delivered",
		}),
		acknowledge: action<UnifiedData, unknown>({
			from: ["delivered"],
			to: "acknowledged",
			role: "surface",
			input: NONE,
			guard: ({ deps, record }) => answeredGuard(deps, record, 2, "the session has not answered this directive"),
			data: ({ record }) => ({ ...record.data, state: "acknowledged" }),
		}),
		apply: lifecycleTerminal("apply", "applied"),
		decline: lifecycleTerminal("decline", "declined"),
		expire: action<UnifiedData, unknown>({
			from: ["issued", "delivered"],
			to: "expired",
			role: "server",
			input: NONE,
			guard: ({ deps, record }) => (planeClosed(held(deps, record.key)) || deps.now().getTime() >= record.data.expiresAtMs ? null : "the TTL has not passed"),
			data: ({ record }) => ({ ...record.data, state: "expired" }),
		}),
	},
	queries: {
		view: query<{ directive_id: string }>({
			role: "surface",
			input: z.object({ directive_id: ID }),
			run: async (context) => {
				const id = context.input.directive_id;
				const record = await context.features.get<UnifiedData>(LIFECYCLE, id);
				if (record === null) return { found: false, unmapped: true };
				const inbox = held(context.deps, id);
				const loop = await loopView(context.deps, id);
				const command = record.data.source === "control-plane" ? await commandView(context.deps, id) : null;
				return {
					found: true,
					lifecycle: record.state,
					inbox: inbox === null ? null : inbox.state === "queued" ? "queued" : inbox.outcome,
					loop: loop?.status ?? null,
					controlPlane: command?.state ?? null,
				};
			},
		}),
	},
	observe: {
		wants: (event) => actionOf(event) === STEERING_DIRECTIVE_ACTION || actionOf(event) === MESSAGE_DELIVERED_ACTION,
		handle: async (event, context) => {
			const id = text(event.payload, "directiveId") ?? text(event.payload, "directive_id");
			if (id !== null) await reconcile(context, id);
		},
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			for (const record of await records<UnifiedData>(context, LIFECYCLE, { state: ["issued", "delivered", "acknowledged"] })) {
				await reconcile(context, record.key);
			}
		},
	},
});

export type InboxData = InboxProjection;

interface QueueInput {
	directive_id: string;
	target_session_id?: string | undefined;
	action?: SteeringDirective["action"] | undefined;
	priority?: SteeringDirective["priority"] | undefined;
	body?: string | undefined;
	/** A directive the inbox is queueing right now, stored before it takes effect. Server only. */
	pending?: PendingDirective | undefined;
}

export interface PendingDirective {
	directive: SteeringDirective;
	queuedAtMs: number;
	sequence: number;
}

/** The inbox's persist step (CF-STEERING-02): throws unless the queued directive is stored, so the queue is refused. */
export async function persistDirective(features: FeatureApi, pending: PendingDirective): Promise<void> {
	const stored = await features.create(INBOX, { directive_id: pending.directive.id, pending });
	if (!stored.ok) throw new Error(`503: the queued directive was not stored: ${stored.error}`);
}

/** Sequences reserved by this process for records whose directive the inbox does not hold yet. */
const reserved = new WeakMap<object, Map<string, number>>();

function sequenceFor(deps: FeatureDeps, directiveId: string, sessionId: string): number {
	const inbox = inboxOf(deps);
	const taken = inbox?.sequenceOf(directiveId) ?? null;
	if (taken !== null && taken > 0) return taken;
	const bySession = reserved.get(deps.substrate) ?? new Map<string, number>();
	reserved.set(deps.substrate, bySession);
	const next = Math.max(bySession.get(sessionId) ?? 0, ...(inbox?.queuedFor(sessionId).map((entry) => entry.sequence) ?? [])) + 1;
	bySession.set(sessionId, next);
	return next;
}

const answered = (deps: FeatureDeps, key: string) => {
	const record = held(deps, key);
	return record?.state === "acknowledged" ? record : null;
};

const expired = (deps: FeatureDeps, data: InboxData) => deps.now().getTime() - data.record.queuedAtMs >= DIRECTIVE_TTL_MS;

export const durableInbox = feature<InboxData>({
	id: INBOX,
	read: (actor, record) => actor.isOperator || actor.surface === record.owner || actor.surface === record.data.record.directive.author.principalId,
	create: creation<InboxData, QueueInput>({
		role: "operator",
		input: z.object({
			directive_id: ID,
			target_session_id: ID.optional(),
			action: z.enum(STEERING_ACTIONS).optional(),
			priority: z.enum(STEERING_PRIORITIES).optional(),
			body: BODY.optional(),
			pending: z.object({ directive: SteeringDirectiveSchema, queuedAtMs: z.number().int().nonnegative(), sequence: z.number().int().positive() }).optional(),
		}),
		key: (input) => input.directive_id,
		guard: async ({ deps, input, actor }) => {
			if (input.pending !== undefined) return actor.isServer && input.pending.directive.id === input.directive_id ? null : "only the inbox stores a directive it is queueing";
			if (deps.sql !== null) {
				try {
					await deps.sql`select 1`;
				} catch {
					return "503: the database is down; nothing was queued";
				}
			}
			const existing = held(deps, input.directive_id);
			if (existing !== null) return existing.state === "queued" ? null : "this directive is already acknowledged";
			if (input.target_session_id === undefined || input.action === undefined || input.body === undefined) {
				return "the inbox holds no such directive; queueing one needs target_session_id, action and body";
			}
			return queueDirective(deps, {
				id: input.directive_id,
				sessionId: input.target_session_id,
				action: input.action,
				priority: input.priority ?? "normal",
				body: input.body,
				principal: actor.surface,
			});
		},
		data: ({ deps, input }) => {
			if (input.pending !== undefined) {
				const { directive, queuedAtMs, sequence } = input.pending;
				return { sessionId: directive.targetSessionId, record: { state: "queued", directive, queuedAtMs }, sequence };
			}
			const record = held(deps, input.directive_id);
			if (record === null) throw new Error("the inbox lost the directive between guard and record");
			const sessionId = record.directive.targetSessionId;
			return { sessionId, record, sequence: sequenceFor(deps, input.directive_id, sessionId) };
		},
	}),
	actions: {
		restore: action<InboxData, unknown>({
			from: ["queued"],
			to: "restored",
			role: "server",
			input: NONE,
			guard: ({ deps, record }) => (held(deps, record.key) !== null ? null : "the inbox has not reloaded this directive"),
			event: "steering.restored",
		}),
		acknowledge: action<InboxData, { outcome: "applied" | "declined"; confirm?: boolean | undefined; session_binding?: string | undefined }>({
			from: ["queued", "restored"],
			to: "acknowledged",
			role: "surface",
			input: z.object({ outcome: z.enum(STEERING_OUTCOMES), confirm: z.boolean().optional(), session_binding: BINDING }),
			guard: async ({ deps, record, actor, input }) => {
				const inbox = inboxOf(deps);
				if (inbox === null) return NO_INBOX;
				const existing = answered(deps, record.key);
				if (existing !== null && existing.reason !== undefined) return "the plane closed this directive; no session answer is recorded";
				if (existing !== null) return existing.outcome === input.outcome ? null : `the directive is already acknowledged as ${existing.outcome}`;
				if (!actor.isOperator) {
					const refusal = await sessionProof(deps, actor, record.data.sessionId, input.session_binding);
					if (refusal !== null) return refusal;
				}
				await reload(deps, record);
				const result = await answerDirective(deps, record.key, input.outcome, { confirm: input.confirm === true });
				return result.ok || result.outcome === input.outcome ? null : result.reason;
			},
			data: ({ deps, record }) => ({ ...record.data, record: answered(deps, record.key) ?? record.data.record }),
		}),
		expire: action<InboxData, unknown>({
			from: ["queued", "restored"],
			to: "expired",
			role: "server",
			input: NONE,
			guard: async ({ deps, record }) => {
				const existing = held(deps, record.key);
				if (existing?.state === "acknowledged") return existing.reason !== undefined ? null : "the session answered first";
				if (!expired(deps, record.data)) return "the TTL has not passed";
				if (existing === null) return null;
				const result = await answerDirective(deps, record.key, "declined", { reason: "timeout" });
				return result.ok ? null : result.reason;
			},
		}),
	},
	observe: {
		wants: (event) => actionOf(event) === STEERING_QUEUED_ACTION,
		handle: async (event, context) => {
			const id = text(event.payload, "directive_id");
			if (id !== null && held(context.deps, id)?.state === "queued") await context.features.create(INBOX, { directive_id: id });
		},
	},
	observedEvents: ["steering.queued"],
	sweep: {
		everySeconds: 5,
		run: async (context) => {
			const open = await records<InboxData>(context, INBOX, { state: ["queued", "restored"] });
			// Reload in delivery order, so a restart keeps the original sequence.
			for (const record of open.sort((a, b) => a.data.sequence - b.data.sequence)) {
				const existing = held(context.deps, record.key);
				if (existing === null) {
					await reload(context.deps, record);
					if (record.state === "queued") await context.features.act(INBOX, record.key, "restore");
				} else if (existing.state === "acknowledged" && existing.reason === undefined) {
					await context.features.act(INBOX, record.key, "acknowledge", { outcome: existing.outcome, confirm: existing.confirmed });
				}
				if (planeClosed(existing) || expired(context.deps, record.data)) await context.features.act(INBOX, record.key, "expire");
			}
		},
	},
});

/** Puts a directive the process forgot back in the inbox, keeping its sequence. The inbox never downgrades an answer. */
async function reload(deps: FeatureDeps, record: FeatureRecord<InboxData>): Promise<void> {
	const inbox = inboxOf(deps);
	const stored: SteeringRecord = record.data.record;
	if (inbox === null || inbox.get(record.key) !== null) return;
	await inbox.restore([{ directive: stored.directive, queuedAtMs: stored.queuedAtMs, deliverySequence: record.data.sequence }]);
}

export const DIRECTIVE_MODULES: readonly FeatureModule[] = [directiveLifecycle, durableInbox];
