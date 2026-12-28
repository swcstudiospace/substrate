/** CF-STEERING-03 durable delivery receipts, CF-STEERING-04 push delivery rows. */
import { z } from "zod";
import { STEERING_QUEUED_ACTION } from "../../../planning/steering-delivery.ts";
import { MESSAGE_DELIVERED_ACTION, MESSAGE_KINDS, MESSAGE_QUEUED_ACTION, MESSAGE_READ_ACTION, type MessageKind, type MessageMeta, type Receipt, type ReceiptKind } from "../../../steering-messaging.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { LiveDirectiveRow } from "../../catalogue/steering.ts";
import { action, creation, feature, query, writerOf, type Action, type FeatureApi, type FeatureDeps, type FeatureModule, type Outcome, type ServerContext } from "../../engine/types.ts";
import type { SteeringInbox } from "../../../planning/steering.ts";
import { controlOf } from "./control.ts";
import { ID, BINDING, PROOF, NONE, DIRECTIVE_TTL_MS, actionOf, held, inboxOf, nowIso, readLedger, records, sessionAnswer, sessionOrigin, sessionProof, sha, text } from "./lib.ts";

const RECEIPTS = "CF-STEERING-03";
const PUSH = "CF-STEERING-04";

export interface ReceiptData {
	meta: MessageMeta;
	receipts: Receipt[];
}

interface ReceiptInput {
	directive_id: string;
	kind: MessageKind;
	repo: string;
}

const short = z.string().min(1).max(200);
const receiptKey = (directiveId: string, kind: MessageKind): string => `${directiveId}:${kind}`;

/** Receipt reports the store would not take, waiting for the next sweep. Past the bound they are dropped and counted. */
export const RECEIPT_BUFFER_MAX = 1000;

interface ReceiptBuffer {
	waiting: SubstrateEvent[];
	dropped: number;
}

const buffers = new WeakMap<object, ReceiptBuffer>();

function bufferOf(deps: FeatureDeps): ReceiptBuffer {
	let buffer = buffers.get(deps.substrate);
	if (buffer === undefined) {
		buffer = { waiting: [], dropped: 0 };
		buffers.set(deps.substrate, buffer);
	}
	return buffer;
}

/** The server's note of one step of a message; a note anyone else appended is not one. */
async function serverNote(deps: FeatureDeps, directiveId: string, noteAction: string): Promise<SubstrateEvent | null> {
	const events = await readLedger(deps, { session_id: `steering-msg:${directiveId}` });
	return events?.find((event) => actionOf(event) === noteAction && writerOf(event) === "server") ?? null;
}

const messageMeta = z.object({ from_surface: short, from_session: z.string().max(200), to_surface: short, to_session: ID, repo: short, kind: z.enum(MESSAGE_KINDS), queued_at: z.iso.datetime() });

/** Who sent a directive to whom, as the server knows it: its queued note, else the inbox and the session registry. */
async function metaOf(deps: FeatureDeps, directiveId: string): Promise<MessageMeta | null> {
	const note = await serverNote(deps, directiveId, MESSAGE_QUEUED_ACTION);
	const noted = note === null ? undefined : messageMeta.safeParse(note.payload).data;
	if (noted !== undefined) return { directive_id: directiveId, ...noted };
	const record = held(deps, directiveId);
	if (record === null) return null;
	const { action, author, targetSessionId } = record.directive;
	const origin = await sessionOrigin(deps, targetSessionId);
	if (origin === null || action === "pause") return null;
	return { directive_id: directiveId, kind: action, from_surface: author.principalId, from_session: "", to_surface: origin.surface, to_session: targetSessionId, repo: origin.repo, queued_at: new Date(record.queuedAtMs).toISOString() };
}

const stamp = (data: ReceiptData, kind: ReceiptKind, at: string): ReceiptData =>
	data.receipts.some((receipt) => receipt.kind === kind) ? data : { ...data, receipts: [...data.receipts, { kind, at }] };

const recipientStep = (from: "queued" | "delivered", to: "delivered" | "read", noteAction: string): Action<ReceiptData, unknown> =>
	action<ReceiptData, unknown>({
		from: [from],
		to,
		role: "surface",
		input: NONE,
		guard: async ({ deps, record, actor }) => {
			if (!actor.isServer) return actor.surface === record.data.meta.to_surface ? null : "only the recipient surface reports this receipt";
			return (await serverNote(deps, record.data.meta.directive_id, noteAction)) !== null ? null : `the ledger holds no ${to} note for this message`;
		},
		data: ({ deps, record }) => stamp(record.data, to, nowIso(deps)),
	});

/** Applies one message note to its receipt record. False when the store could not take it. */
async function applyNote(context: ServerContext, event: SubstrateEvent): Promise<boolean> {
	const id = text(event.payload, "directive_id");
	if (id === null || writerOf(event) !== "server") return true;
	const noteAction = actionOf(event);
	const unavailable = (outcome: Outcome): boolean => !outcome.ok && outcome.code === "dataplane.unavailable";
	if (noteAction === MESSAGE_QUEUED_ACTION) {
		return !unavailable(await context.features.create(RECEIPTS, { directive_id: id, kind: event.payload["kind"], repo: event.payload["repo"] }));
	}
	for (const kind of MESSAGE_KINDS) {
		const key = receiptKey(id, kind);
		if ((await context.features.get(RECEIPTS, key)) === null) continue;
		return !unavailable(await context.features.act(RECEIPTS, key, noteAction === MESSAGE_DELIVERED_ACTION ? "deliver" : "read"));
	}
	// The queued note has not been applied yet: keep this report until it is.
	return false;
}

function buffered(context: ServerContext, event: SubstrateEvent): void {
	const buffer = bufferOf(context.deps);
	if (buffer.waiting.length >= RECEIPT_BUFFER_MAX) buffer.dropped += 1;
	else buffer.waiting.push(event);
}

export const deliveryReceipts = feature<ReceiptData>({
	id: RECEIPTS,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.meta.from_surface || actor.surface === record.data.meta.to_surface,
	create: creation<ReceiptData, ReceiptInput>({
		role: "surface",
		input: z.object({ directive_id: ID, kind: z.enum(MESSAGE_KINDS), repo: short }),
		key: (input) => receiptKey(input.directive_id, input.kind),
		repo: (input) => input.repo,
		guard: async ({ deps, input, actor }) => {
			const meta = await metaOf(deps, input.directive_id);
			if (meta === null) return "no queued directive with this id exists";
			if (meta.kind !== input.kind || meta.repo !== input.repo) return "the directive is of another kind or repository";
			return actor.isServer || actor.surface === meta.from_surface || actor.surface === meta.to_surface ? null : "only the sender and recipient surfaces see a message's receipts";
		},
		data: async ({ deps, input }) => {
			const meta = await metaOf(deps, input.directive_id);
			if (meta === null) throw new Error("the directive was lost between guard and record");
			return { meta, receipts: [{ kind: "queued", at: meta.queued_at }] };
		},
	}),
	actions: {
		deliver: recipientStep("queued", "delivered", MESSAGE_DELIVERED_ACTION),
		read: recipientStep("delivered", "read", MESSAGE_READ_ACTION),
		resolve: action<ReceiptData, unknown>({
			from: ["read", "delivered"],
			to: "resolved",
			role: "surface",
			input: NONE,
			guard: ({ deps, record, actor }) => {
				if (!actor.isServer && actor.surface !== record.data.meta.to_surface) return "only the recipient surface resolves a message";
				return sessionAnswer(held(deps, record.data.meta.directive_id)) !== null ? null : "the session has neither applied nor declined the directive";
			},
			data: ({ deps, record }) => {
				const inbox = held(deps, record.data.meta.directive_id);
				return inbox?.state === "acknowledged" ? stamp(record.data, inbox.outcome, new Date(inbox.acknowledgedAtMs).toISOString()) : record.data;
			},
		}),
	},
	queries: {
		report: query<{ directive_id: string; kind: MessageKind }>({
			role: "surface",
			input: z.object({ directive_id: ID, kind: z.enum(MESSAGE_KINDS) }),
			run: async (context) => {
				const record = await context.features.get<ReceiptData>(RECEIPTS, receiptKey(context.input.directive_id, context.input.kind));
				const surface = context.actor.surface;
				const buffer = bufferOf(context.deps);
				const counts = { buffered: buffer.waiting.length, dropped: buffer.dropped };
				if (record === null || (!context.actor.isOperator && surface !== record.data.meta.from_surface && surface !== record.data.meta.to_surface)) {
					return { found: false, ...counts };
				}
				return { found: true, state: record.state, receipts: record.data.receipts, ...counts };
			},
		}),
	},
	observe: {
		wants: (event) => {
			const name = actionOf(event);
			return name === MESSAGE_QUEUED_ACTION || name === MESSAGE_DELIVERED_ACTION || name === MESSAGE_READ_ACTION;
		},
		handle: async (event, context) => {
			if (!(await applyNote(context, event))) buffered(context, event);
		},
	},
	observedEvents: ["steering.message.queued", "steering.message.delivered", "steering.message.read"],
	sweep: {
		everySeconds: 15,
		run: async (context) => {
			const buffer = bufferOf(context.deps);
			for (const event of buffer.waiting.splice(0)) if (!(await applyNote(context, event))) buffered(context, event);
			for (const record of await records<ReceiptData>(context, RECEIPTS, { state: ["delivered", "read"] })) {
				if (sessionAnswer(held(context.deps, record.data.meta.directive_id)) !== null) await context.features.act(RECEIPTS, record.key, "resolve");
			}
		},
	},
});

/** `via` says which path handed the body out: the push client's confirm, or a long poll. */
export type PushData = LiveDirectiveRow & { queuedAt: string; via?: "push" | "poll" };

interface ProofInput {
	session_binding?: string | undefined;
}

/** A subscribing client's SpacetimeDB identity, which the published rows are filtered by. */
const IDENTITY = z.string().regex(/^(?:0x)?[a-fA-F0-9]{64}$/);

function retirable(deps: FeatureDeps, state: string, data: PushData): string | null {
	const inbox = held(deps, data.directiveId);
	if (state === "delivered") return inbox?.state === "acknowledged" ? null : "the directive is not acknowledged";
	if (inbox?.state === "acknowledged" && inbox.reason === "timeout") return null;
	return deps.now().getTime() - Date.parse(data.queuedAt) >= DIRECTIVE_TTL_MS ? null : "the directive has not expired";
}

export const pushDelivery = feature<PushData>({
	id: PUSH,
	queries: {
		/** Lets the session's client see its own rows in `my_live_directives`; bodies still come from the server. */
		listen: query<{ session_id: string; identity: string; session_binding?: string | undefined }>({
			role: "surface",
			input: z.object({ session_id: ID, identity: IDENTITY, session_binding: BINDING }),
			run: async ({ deps, input, actor }) => {
				const refusal = await sessionProof(deps, actor, input.session_id, input.session_binding);
				if (refusal !== null) return { listening: false, reason: refusal };
				const control = controlOf(deps);
				if (control === null) return { listening: false, reason: "push delivery is off; long-poll and piggyback delivery carry on" };
				control.bindSubscriber(input.identity, input.session_id);
				return { listening: true };
			},
		}),
	},
	create: creation<PushData, { directive_id: string; sequence: number }>({
		role: "server",
		input: z.object({ directive_id: ID, sequence: z.number().int() }),
		key: (input) => `${input.directive_id}:${input.sequence}`,
		guard: ({ deps, input }) => {
			if (held(deps, input.directive_id)?.state !== "queued") return "the inbox holds no queued directive with this id";
			return inboxOf(deps)?.sequenceOf(input.directive_id) === input.sequence ? null : "the sequence does not match the inbox's";
		},
		data: ({ deps, input }) => {
			const record = held(deps, input.directive_id);
			if (record === null) throw new Error("the inbox lost the directive between guard and record");
			return {
				directiveId: input.directive_id,
				sessionId: record.directive.targetSessionId,
				sequence: input.sequence,
				bodyHash: sha(record.directive.body),
				deliveredAt: null,
				queuedAt: new Date(record.queuedAtMs).toISOString(),
			};
		},
		effect: async ({ deps, record }) => {
			const queuedAtMs = Date.parse(record.data.queuedAt);
			controlOf(deps)?.publishDirective({
				directiveId: record.data.directiveId,
				sessionId: record.data.sessionId,
				sequence: record.data.sequence,
				bodyHash: record.data.bodyHash,
				queuedAtMs,
				expiresAtMs: queuedAtMs + DIRECTIVE_TTL_MS,
			});
		},
	}),
	actions: {
		subscribe: action<PushData, ProofInput | undefined>({
			from: ["published"],
			to: "subscribed",
			role: "surface",
			input: PROOF,
			guard: ({ deps, record, actor, input }) => sessionProof(deps, actor, record.data.sessionId, input?.session_binding),
			effect: async ({ deps, record }) => controlOf(deps)?.advanceDirective(record.data.directiveId, "subscribed"),
		}),
		/** The hook injects the body only when this answers ok and not replayed, so push and long-poll inject once. */
		confirm: action<PushData, ProofInput | undefined>({
			from: ["subscribed"],
			to: "delivered",
			role: "surface",
			input: PROOF,
			guard: ({ deps, record, actor, input }) => sessionProof(deps, actor, record.data.sessionId, input?.session_binding),
			data: ({ deps, record, actor }) => ({ ...record.data, deliveredAt: nowIso(deps), via: actor.isServer ? "poll" : "push" }),
			effect: async ({ deps, record }) => controlOf(deps)?.advanceDirective(record.data.directiveId, "delivered"),
			event: "steering.delivered",
		}),
		retire: action<PushData, unknown>({
			from: ["published", "delivered"],
			to: "retired",
			role: "server",
			input: NONE,
			guard: ({ deps, record }) => retirable(deps, record.state, record.data),
			effect: async ({ deps, record }) => controlOf(deps)?.advanceDirective(record.data.directiveId, "retired"),
		}),
	},
	observe: {
		wants: (event) => actionOf(event) === STEERING_QUEUED_ACTION,
		handle: async (event, context) => {
			const id = text(event.payload, "directive_id");
			const sequence = id === null ? null : (inboxOf(context.deps)?.sequenceOf(id) ?? null);
			if (id !== null && sequence !== null) await context.features.create(PUSH, { directive_id: id, sequence });
		},
	},
	sweep: {
		everySeconds: 15,
		run: async (context) => {
			for (const record of await records<PushData>(context, PUSH, { state: ["published", "delivered"] })) {
				if (retirable(context.deps, record.state, record.data) === null) await context.features.act(PUSH, record.key, "retire");
			}
		},
	},
});

/** The queued directives of a session the push client already injected: long poll and piggyback leave them out. */
export async function pushedDirectives(features: FeatureApi, inbox: SteeringInbox, sessionId: string): Promise<ReadonlySet<string>> {
	const pushed = new Set<string>();
	for (const { sequence, record } of inbox.queuedFor(sessionId)) {
		const row = await features.get<PushData>(PUSH, `${record.directive.id}:${sequence}`);
		if (row?.data.via === "push") pushed.add(record.directive.id);
	}
	return pushed;
}

/**
 * Takes a directive's one injection for a long poll, so a later push confirm is refused. False when the push client
 * confirmed it first. A store that cannot answer lets the long poll deliver.
 */
export async function claimForPoll(features: FeatureApi, inbox: SteeringInbox, directiveId: string): Promise<boolean> {
	const sequence = inbox.sequenceOf(directiveId);
	if (sequence === null) return true;
	const key = `${directiveId}:${sequence}`;
	const row = await features.create<PushData>(PUSH, { directive_id: directiveId, sequence });
	if (!row.ok) return true;
	if (row.record.state === "published") await features.act(PUSH, key, "subscribe");
	const confirmed = await features.act<PushData>(PUSH, key, "confirm");
	const now = confirmed.ok ? confirmed.record : await features.get<PushData>(PUSH, key);
	return now?.data.via !== "push";
}

export const DELIVERY_MODULES: readonly FeatureModule[] = [deliveryReceipts, pushDelivery];
