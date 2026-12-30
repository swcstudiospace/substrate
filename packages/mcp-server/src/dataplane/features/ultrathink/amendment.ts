/** CF-ULTRATHINK-01: amend a planned graph while it runs. */
import { z } from "zod";
import type { Surface } from "../../../types.ts";
import type { PlanAmendment } from "../../catalogue/ultrathink.ts";
import { action, creation, feature, writerOf, type ActionContext, type ServerContext } from "../../engine/types.ts";
import {
	AMENDMENT, allRecords, claimRevision, facts, isLive, loadGraph, nodeIdSchema, ownerRefusal, planHead, planIdSchema, planOwnerRefusal, recordKey,
	repoRefusal, repoSchema, textSchema, tokenSchema, actionOf,
} from "./shared.ts";

export interface AmendmentData extends Pick<PlanAmendment, "baseRevision" | "reason"> {
	readonly planSessionId: string;
	readonly invalidatedNodes: readonly string[];
	/** Digests of acceptance criteria whose text this amendment changes. */
	readonly changedCriteria: readonly string[];
	readonly proposedBy: Surface;
	readonly ownerOverride: boolean;
	readonly revision?: number;
	readonly supersededBy?: string;
	readonly rejectedBy?: Surface;
	readonly rejectedWhy?: string;
}

const proposal = z.object({
	planSessionId: planIdSchema,
	clientKey: tokenSchema,
	baseRevision: z.number().int().min(1),
	invalidates: z.array(nodeIdSchema).max(64),
	changedCriteria: z.array(z.string().regex(/^[0-9a-f]{32}$/)).max(64).default([]),
	reason: textSchema,
	ownerOverride: z.boolean().default(false),
	repo: repoSchema,
});

async function completedInvalidated(context: ServerContext, data: AmendmentData): Promise<string | null> {
	const graph = await loadGraph(context.deps, data.planSessionId);
	const done = graph?.nodes.find((node) => node.state === "completed" && data.invalidatedNodes.includes(node.node_id));
	return done?.node_id ?? null;
}

/** Live holders of invalidated nodes that have not acknowledged this amendment. A lapsed lease releases its node. */
async function unacknowledged(context: ServerContext, key: string, data: AmendmentData): Promise<Surface[]> {
	const graph = await loadGraph(context.deps, data.planSessionId);
	if (graph === null) throw new Error(`plan ${data.planSessionId} cannot be read`);
	const acks = await facts(context.deps, data.planSessionId, "ultrathink.plan.amend.ack");
	const now = context.deps.now();
	const waiting: Surface[] = [];
	for (const node of graph.nodes) {
		if (!data.invalidatedNodes.includes(node.node_id) || !isLive(node, now)) continue;
		const holder = node.claimed_by;
		if (holder !== null && !acks.some((ack) => writerOf(ack) === holder && ack.payload["amendment"] === key)) waiting.push(holder);
	}
	return waiting;
}

/** Applies every amendment of the plan whose executors are all accounted for; guards refuse the rest. */
async function tryApply(context: ServerContext, keys: readonly string[]): Promise<void> {
	for (const key of keys) await context.features.act(AMENDMENT, key, "apply");
}

async function afterApplied(context: ActionContext<AmendmentData, unknown> & { moved: { data: AmendmentData } }): Promise<void> {
	const { record, features } = context;
	const { planSessionId } = record.data;
	const revision = context.moved.data.revision ?? 0;
	const pending = await allRecords<AmendmentData>(context, AMENDMENT, { state: "awaiting_ack", keyPrefix: `${planSessionId}|` });
	for (const other of pending) {
		if (other.key !== record.key && other.data.baseRevision < revision) await features.act(AMENDMENT, other.key, "supersede");
	}
	const proven = await allRecords(context, "CF-ULTRATHINK-15", { state: "proven", keyPrefix: `${planSessionId}|` });
	for (const claim of proven) {
		await features.act("CF-ULTRATHINK-15", claim.key, "void", { amendment: record.key });
	}
}

export const amendmentModule = feature<AmendmentData>({
	id: AMENDMENT,
	read: "surface",
	create: creation<AmendmentData, z.infer<typeof proposal>>({
		role: "surface",
		input: proposal,
		key: (input) => recordKey(input.planSessionId, input.clientKey),
		repo: (input) => input.repo,
		guard: async (context) => {
			const { input, deps } = context;
			if (input.ownerOverride && (await planOwnerRefusal(context, input.planSessionId)) !== null) return "only the plan owner may override invalidating completed work";
			return (await ownerRefusal(context, input.planSessionId)) ?? repoRefusal(deps, input.planSessionId, input.repo);
		},
		data: ({ input, actor }) => ({
			planSessionId: input.planSessionId,
			baseRevision: input.baseRevision,
			invalidatedNodes: input.invalidates,
			changedCriteria: input.changedCriteria,
			reason: input.reason,
			proposedBy: actor.surface,
			ownerOverride: input.ownerOverride,
		}),
		event: "ultrathink.plan.amend.proposed",
	}),
	actions: {
		submit: action<AmendmentData, unknown>({
			from: ["proposed"],
			to: "awaiting_ack",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { data } = context.record;
				const refusal = await ownerRefusal(context, data.planSessionId);
				if (refusal !== null) return refusal;
				const head = await planHead(context, data.planSessionId);
				if (head !== data.baseRevision) return `baseRevision ${data.baseRevision} is not the plan head ${head}`;
				const done = data.ownerOverride ? null : await completedInvalidated(context, data);
				return done === null ? null : `completed node ${done} is invalidated without an owner override`;
			},
			// Nothing to acknowledge: apply at once. Otherwise the acks or the sweep apply it.
			effect: async (context) => tryApply(context, [context.record.key]),
		}),
		/** The owner's decision to invalidate completed work, on a proposal made without the override. */
		override: action<AmendmentData, unknown>({
			from: ["proposed"],
			to: "awaiting_ack",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { data } = context.record;
				const refusal = await planOwnerRefusal(context, data.planSessionId);
				// The server's own proposals move to the current head; a surface's was written against its base.
				if (refusal !== null || data.proposedBy === "substrate") return refusal;
				const head = await planHead(context, data.planSessionId);
				return head === data.baseRevision ? null : `baseRevision ${data.baseRevision} is not the plan head ${head}`;
			},
			data: async (context) => ({ ...context.record.data, ownerOverride: true, baseRevision: await planHead(context, context.record.data.planSessionId) }),
			effect: async (context) => tryApply(context, [context.record.key]),
		}),
		reject_invalid: action<AmendmentData, unknown>({
			from: ["proposed"],
			to: "rejected",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { data } = context.record;
				if (data.ownerOverride || (await completedInvalidated(context, data)) === null) return "no completed node is invalidated without an override";
				return ownerRefusal(context, data.planSessionId);
			},
			data: ({ record, actor }) => ({ ...record.data, rejectedBy: actor.surface, rejectedWhy: "invalidates completed work without an owner override" }),
		}),
		apply: action<AmendmentData, unknown>({
			from: ["awaiting_ack"],
			to: "applied",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { record, deps, actor } = context;
				const { data } = record;
				const waiting = await unacknowledged(context, record.key, data);
				if (waiting.length > 0) return `waiting for acknowledgement from ${waiting.join(", ")}`;
				const head = await planHead(context, data.planSessionId);
				if (head !== data.baseRevision) return `the plan head moved to ${head}`;
				const won = await claimRevision(deps, actor.surface, data.planSessionId, head + 1, record.key);
				return won ? null : `another amendment took revision ${head + 1}`;
			},
			data: ({ record }) => ({ ...record.data, revision: record.data.baseRevision + 1 }),
			effect: afterApplied,
			event: "ultrathink.plan.amend.applied",
		}),
		supersede: action<AmendmentData, unknown>({
			from: ["awaiting_ack"],
			to: "superseded",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const head = await planHead(context, context.record.data.planSessionId);
				return head > context.record.data.baseRevision ? null : "no newer amendment has been applied";
			},
			data: async (context) => {
				const { record } = context;
				const applied = await allRecords<AmendmentData>(context, AMENDMENT, { state: "applied", keyPrefix: `${record.data.planSessionId}|` });
				const winner = applied.find((other) => other.data.revision === record.data.baseRevision + 1);
				return winner === undefined ? record.data : { ...record.data, supersededBy: winner.key };
			},
		}),
		reject: action<AmendmentData, { why: string }>({
			from: ["awaiting_ack"],
			to: "rejected",
			role: "surface",
			input: z.object({ why: textSchema }),
			guard: (context) => planOwnerRefusal(context, context.record.data.planSessionId),
			data: ({ record, actor, input }) => ({ ...record.data, rejectedBy: actor.surface, rejectedWhy: input.why }),
		}),
	},
	observe: {
		wants: (event) => actionOf(event) === "ultrathink.plan.amend.ack",
		handle: async (event, context) => {
			const key = event.payload["amendment"];
			if (typeof key === "string") await tryApply(context, [key]);
		},
	},
	sweep: {
		everySeconds: 30,
		run: async (context) => {
			const pending = await allRecords<AmendmentData>(context, AMENDMENT, { state: "awaiting_ack" });
			if (pending.length === 0) return;
			// Releases the nodes of executors whose leases lapsed.
			await context.deps.substrate.reapExpiredLeases();
			await tryApply(context, pending.map((record) => record.key));
		},
	},
});
