import { z } from "zod";
import { action, creation, feature, type ActionContext } from "../../engine/types.ts";
import { digestSchema, keyOf, observations, sessionIdSchema, textSchema } from "./shared.ts";

export interface AuditRepairData {
	readonly projectId: string;
	/** The session whose chain is damaged. */
	readonly sessionId: string;
	readonly symptom: "broken" | "truncated" | "unreadable";
	readonly lastGoodSeq: number;
	readonly headDigest: string;
	readonly fencedAtSeq: number | null;
	readonly openedBy: string | null;
	readonly newSegmentRoot: string | null;
	readonly gapToSeq: number | null;
	readonly why: string | null;
}

const ANCHORED = "realm.audit.anchored";
const PREPARED = "realm.audit.prepared";
/** The head of a chain that proves nothing. */
const GENESIS = "0".repeat(64);

/**
 * What the published anchors say against the local copy: an anchor past the last good entry covers events missing
 * here, and one at that entry must agree with its head. Throws when the ledger does not answer, so nothing reseals.
 */
async function contradiction<I>({ deps, record }: ActionContext<AuditRepairData, I>): Promise<string | null> {
	const { sessionId, projectId, lastGoodSeq, headDigest } = record.data;
	const anchors = await observations(deps, { session_id: sessionId, actions: [ANCHORED], writer: record.owner });
	for (const { payload } of anchors) {
		const through = payload["throughSeq"];
		if (payload["projectId"] !== projectId || typeof through !== "number") continue;
		if (through > lastGoodSeq) return `an anchor covers entries up to ${String(through)}, past the last good entry ${String(lastGoodSeq)}`;
		if (through === lastGoodSeq && payload["root"] !== headDigest) return "the anchored root at the last good entry differs from the local head";
	}
	return null;
}

/** A resealed case is final, so only the segment the daemon prepared, and can therefore install, is accepted. */
async function unprepared({ deps, record, input }: ActionContext<AuditRepairData, z.infer<typeof reseal>>): Promise<string | null> {
	const { sessionId, headDigest } = record.data;
	const prepared = await observations(deps, { session_id: sessionId, actions: [PREPARED], writer: record.owner });
	const matches = prepared.some(
		({ payload }) =>
			payload["record"] === record.key &&
			payload["confirmHeadDigest"] === headDigest &&
			payload["newSegmentRoot"] === input.newSegmentRoot &&
			payload["gapToSeq"] === input.gapToSeq,
	);
	return matches ? null : "the daemon has not prepared a segment with this root and gap";
}

const reseal = z.strictObject({
	/** The second confirmation: the operator restates the head the new segment links to. */
	confirmHeadDigest: digestSchema,
	newSegmentRoot: digestSchema,
	gapToSeq: z.number().int().min(0),
});

export const auditRepair = feature<AuditRepairData>({
	id: "CF-REALM-08",
	create: creation({
		role: "surface",
		input: z.strictObject({
			projectId: z.string().min(1).max(128),
			sessionId: sessionIdSchema,
			symptom: z.enum(["broken", "truncated", "unreadable"]),
			lastGoodSeq: z.number().int().min(0),
			headDigest: digestSchema,
		}),
		// Chains that prove nothing share a head, so those are told apart by session.
		key: (input) =>
			input.headDigest === GENESIS
				? keyOf(input.projectId, input.lastGoodSeq, input.headDigest, input.sessionId)
				: keyOf(input.projectId, input.lastGoodSeq, input.headDigest),
		data: ({ input }) => ({ ...input, fencedAtSeq: null, openedBy: null, newSegmentRoot: null, gapToSeq: null, why: null }),
	}),
	actions: {
		fence: action<AuditRepairData, { fencedAtSeq: number }>({
			from: ["detected"],
			to: "quarantined",
			role: "owner",
			input: z.strictObject({ fencedAtSeq: z.number().int().min(0) }),
			guard: ({ record, input }) => (input.fencedAtSeq >= record.data.lastGoodSeq ? null : "the fence is behind the last good entry"),
			data: ({ record, input }) => ({ ...record.data, fencedAtSeq: input.fencedAtSeq }),
			event: "realm.audit.quarantined",
		}),
		open: action<AuditRepairData, Record<string, never>>({
			from: ["quarantined"],
			to: "adjudicating",
			role: "operator",
			input: z.strictObject({}),
			data: ({ record, actor }) => ({ ...record.data, openedBy: actor.surface }),
		}),
		reseal: action<AuditRepairData, z.infer<typeof reseal>>({
			from: ["adjudicating"],
			to: "resealed",
			role: "operator",
			input: reseal,
			guard: async (context) => {
				const { record, input } = context;
				if (input.confirmHeadDigest !== record.data.headDigest) return "the confirmation does not match the last good head";
				if (input.gapToSeq < record.data.lastGoodSeq) return "the recorded gap ends before the last good entry";
				return (await contradiction(context)) ?? unprepared(context);
			},
			data: ({ record, input }) => ({ ...record.data, newSegmentRoot: input.newSegmentRoot, gapToSeq: input.gapToSeq }),
			event: "realm.audit.resealed",
		}),
		refuse: action<AuditRepairData, { note: string }>({
			from: ["adjudicating"],
			to: "refused",
			role: "operator",
			input: z.strictObject({ note: textSchema }),
			guard: async (context) => ((await contradiction(context)) === null ? "no anchored root contradicts the local copy" : null),
			data: async (context) => ({ ...context.record.data, why: `${(await contradiction(context)) ?? ""}; ${context.input.note}` }),
		}),
	},
});
