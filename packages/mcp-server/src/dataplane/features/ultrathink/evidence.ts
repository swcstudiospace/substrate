/** CF-ULTRATHINK-15: acceptance criteria bound to tool receipts an independent verifier checks. */
import { z } from "zod";
import type { Surface } from "../../../types.ts";
import { buildToolCallReceipt } from "../../receipts.ts";
import type { ToolCallReceipt } from "../../contracts.ts";
import { action, creation, feature, query, walkLedger, writerOf, type ActionContext, type FeatureDeps, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { AMENDMENT, allRecords, boundRefusal, nodeIdSchema, nodeRefusal, planIdSchema, recordKey, repoRefusal, repoSchema, shortDigest, textSchema, tokenSchema } from "./shared.ts";

const EVIDENCE = "CF-ULTRATHINK-15";

export interface EvidenceData {
	readonly planSessionId: string;
	readonly criterion: string;
	readonly criterionDigest: string;
	readonly nodeId?: string;
	readonly receipts: readonly string[];
	readonly claimedBy?: Surface;
	/** The session the claimant worked in: every receipt must be from it. */
	readonly sessionId?: string;
	readonly verifier?: Surface;
	readonly provenAt?: string;
	readonly proofRoot?: string;
	readonly refutedWhy?: string;
	readonly voidedBy?: string;
}

const receipts = z.array(z.string().regex(/^tcr_[0-9a-f]{32}$/)).max(64);
const criterion = z.object({ planSessionId: planIdSchema, criterion: textSchema, nodeId: nodeIdSchema.optional(), receipts: receipts.default([]), repo: repoSchema });
const claim = z.object({ receipts: receipts.min(1), sessionId: tokenSchema });
const ruling = z.object({ why: textSchema.optional() });
const voiding = z.object({ amendment: z.string().max(256) });

/** Why the cited receipts do not support the claim: each must be a successful call of the claimant's session on this plan. */
async function receiptProblems(deps: FeatureDeps, data: EvidenceData): Promise<{ problems: string[]; found: ToolCallReceipt[] }> {
	const byId = new Map<string, ToolCallReceipt>();
	for await (const event of walkLedger(deps, { graph_id: data.planSessionId, kind: "tool.call" })) {
		// A receipt is the call of the surface that appended it, never of the one an event names.
		if (writerOf(event) !== event.surface) continue;
		const receipt = buildToolCallReceipt(event);
		if (receipt !== null) byId.set(receipt.receipt_id, receipt);
	}
	const problems: string[] = [];
	const found: ToolCallReceipt[] = [];
	for (const id of data.receipts) {
		const receipt = byId.get(id);
		if (receipt === undefined) problems.push(`receipt ${id} is not on this plan`);
		else if (receipt.session_id !== data.sessionId || receipt.surface !== data.claimedBy) problems.push(`receipt ${id} is from another session`);
		else if (receipt.outcome !== "ok") problems.push(`receipt ${id} records a ${receipt.outcome} call`);
		else found.push(receipt);
	}
	return { problems, found };
}

/**
 * Whether a proof made since a criterion was voided stands in for it: the same criterion of the node, or, where the
 * amendment changed its text, another criterion that amendment names.
 */
async function replaced(context: ServerContext, voided: FeatureRecord<EvidenceData>, records: readonly FeatureRecord<EvidenceData>[]): Promise<boolean> {
	const { voidedBy, nodeId, criterionDigest } = voided.data;
	const amendment = voidedBy === undefined ? null : await context.features.get<{ changedCriteria: readonly string[] }>(AMENDMENT, voidedBy);
	const changed = amendment?.data.changedCriteria ?? [];
	return records.some(
		(other) =>
			other.state === "proven" &&
			other.data.nodeId === nodeId &&
			(other.data.provenAt ?? "") >= voided.updatedAt &&
			(other.data.criterionDigest === criterionDigest || (changed.includes(criterionDigest) && changed.includes(other.data.criterionDigest))),
	);
}

const verifierRefusal = (context: ActionContext<EvidenceData, unknown>): string | null =>
	context.actor.surface === context.record.data.claimedBy ? "the claimant cannot verify" : null;

const claimAction = (from: "unclaimed" | "refuted") =>
	action<EvidenceData, z.infer<typeof claim>>({
		from: [from],
		to: "claimed",
		role: "surface",
		input: claim,
		guard: async (context) => {
			const { data } = context.record;
			if (from === "refuted" && context.input.receipts.every((id) => data.receipts.includes(id))) return "attach new receipts";
			return boundRefusal(context, data.planSessionId);
		},
		data: ({ record, input, actor }) => {
			const { refutedWhy: _why, verifier: _verifier, ...rest } = record.data;
			return { ...rest, receipts: [...new Set(input.receipts)], sessionId: input.sessionId, claimedBy: actor.surface };
		},
		event: "ultrathink.criterion.claimed",
	});

export const evidenceModule = feature<EvidenceData>({
	id: EVIDENCE,
	read: "surface",
	create: creation<EvidenceData, z.infer<typeof criterion>>({
		role: "surface",
		input: criterion,
		key: (input) => recordKey(input.planSessionId, shortDigest(input.criterion), shortDigest([...input.receipts].sort())),
		repo: (input) => input.repo,
		guard: async (context) =>
			(await nodeRefusal(context, context.input.planSessionId, context.input.nodeId)) ?? repoRefusal(context.deps, context.input.planSessionId, context.input.repo),
		data: ({ input }) => ({
			planSessionId: input.planSessionId,
			criterion: input.criterion,
			criterionDigest: shortDigest(input.criterion),
			...(input.nodeId === undefined ? {} : { nodeId: input.nodeId }),
			receipts: input.receipts,
		}),
	}),
	actions: {
		claim: claimAction("unclaimed"),
		reclaim: claimAction("refuted"),
		prove: action<EvidenceData, unknown>({
			from: ["claimed"],
			to: "proven",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const refusal = verifierRefusal(context);
				if (refusal !== null) return refusal;
				// Unreadable receipts throw: the claim stays claimed.
				const { problems } = await receiptProblems(context.deps, context.record.data);
				return problems.length === 0 ? null : problems.join("; ");
			},
			data: async (context) => {
				const { found } = await receiptProblems(context.deps, context.record.data);
				return {
					...context.record.data,
					verifier: context.actor.surface,
					provenAt: context.deps.now().toISOString(),
					proofRoot: shortDigest(found.map((receipt) => receipt.event_hash).sort()),
				};
			},
			event: "ultrathink.criterion.proven",
		}),
		refute: action<EvidenceData, z.infer<typeof ruling>>({
			from: ["claimed"],
			to: "refuted",
			role: "surface",
			input: ruling,
			guard: async (context) => {
				const refusal = verifierRefusal(context);
				if (refusal !== null) return refusal;
				const { problems } = await receiptProblems(context.deps, context.record.data);
				return problems.length > 0 || context.input.why !== undefined ? null : "the receipts check out: give the reason they do not support the claim";
			},
			data: async (context) => {
				const { problems } = await receiptProblems(context.deps, context.record.data);
				return { ...context.record.data, verifier: context.actor.surface, refutedWhy: context.input.why ?? problems.join("; ").slice(0, 2000) };
			},
		}),
		void: action<EvidenceData, z.infer<typeof voiding>>({
			from: ["proven"],
			to: "voided",
			role: "surface",
			input: voiding,
			guard: async ({ record, input, features }) => {
				const amendment = await features.get<{ planSessionId: string; invalidatedNodes: readonly string[]; changedCriteria: readonly string[] }>(AMENDMENT, input.amendment);
				if (amendment?.state !== "applied" || amendment.data.planSessionId !== record.data.planSessionId) return "no applied amendment of this plan has that key";
				const changes =
					amendment.data.changedCriteria.includes(record.data.criterionDigest) ||
					(record.data.nodeId !== undefined && amendment.data.invalidatedNodes.includes(record.data.nodeId));
				return changes ? null : "the amendment changes neither the criterion nor its inputs";
			},
			data: ({ record, input }) => ({ ...record.data, voidedBy: input.amendment }),
		}),
	},
	queries: {
		/** A node closes only when every criterion bound to it is proven; a voided one blocks until a newer proof replaces it. */
		closure: query<{ planSessionId: string; nodeId: string }>({
			role: "surface",
			input: z.object({ planSessionId: planIdSchema, nodeId: nodeIdSchema }),
			run: async (context) => {
				const records = await allRecords<EvidenceData>(context, EVIDENCE, { keyPrefix: `${context.input.planSessionId}|` });
				const open: FeatureRecord<EvidenceData>[] = [];
				for (const record of records) {
					if (record.data.nodeId !== context.input.nodeId || record.state === "proven") continue;
					if (record.state === "voided" && (await replaced(context, record, records))) continue;
					open.push(record);
				}
				return { closable: open.length === 0, open: open.map((record) => ({ key: record.key, state: record.state })) };
			},
		}),
	},
});
