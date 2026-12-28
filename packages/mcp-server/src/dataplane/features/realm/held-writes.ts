import { z } from "zod";
import { action, creation, feature, query, walkRecords, type Actor, type FeatureRecord } from "../../engine/types.ts";
import { digestSchema, isoIn, keyOf, passed, sessionIdSchema, surfaceSchema, sweepDue, textSchema } from "./shared.ts";

export interface HeldWriteData {
	readonly sessionId: string;
	readonly path: string;
	readonly beforeDigest: string;
	readonly afterDigest: string;
	readonly rule: string;
	readonly diff: string;
	readonly deadline: string;
	/** The surface of the agent whose write this is, or null when the daemon does not know it. */
	readonly writer: string | null;
	readonly reviewer: string | null;
	readonly decidedBy: string | null;
	readonly why: string | null;
	readonly currentDigest: string | null;
}

const createInput = z.strictObject({
	sessionId: sessionIdSchema,
	path: z.string().min(1).max(4096),
	beforeDigest: digestSchema,
	afterDigest: digestSchema,
	rule: z.string().min(1).max(256),
	/** What the reviewer reads; the staged bytes stay with the daemon. */
	diff: z.string().max(64_000).default(""),
	reviewSeconds: z.number().int().min(1).max(604_800).default(3600),
	/** The agent that wrote; without it only an operator may review. */
	writerSurface: surfaceSchema.optional(),
	/** The same change asked again after an earlier request lapsed, went stale or was applied. */
	generation: z.number().int().min(0).max(1000).default(0),
	repo: z.string().max(200).optional(),
});

const observed = z.strictObject({ observedDigest: digestSchema });

const ID = "CF-REALM-01";

/** The writer cannot approve its own change, and the record's owner is its daemon, not the agent that wrote. */
function reviewRefusal({ data }: FeatureRecord<HeldWriteData>, actor: Actor): string | null {
	if (data.writer === null) return actor.isOperator ? null : "the writer is unknown: only an operator reviews this write";
	return actor.surface === data.writer ? "the writer cannot review its own change" : null;
}

export const heldWrites = feature<HeldWriteData>({
	id: ID,
	// An unclaimed write is visible to every would-be reviewer.
	read: (actor, record) =>
		actor.isOperator || actor.surface === record.owner || actor.surface === record.data.reviewer || record.state === "staged",
	create: creation({
		role: "surface",
		input: createInput,
		key: (input) => keyOf(input.sessionId, input.path, input.beforeDigest, input.afterDigest, input.generation),
		repo: (input) => input.repo,
		data: ({ input, deps }) => ({
			sessionId: input.sessionId,
			path: input.path,
			beforeDigest: input.beforeDigest,
			afterDigest: input.afterDigest,
			rule: input.rule,
			diff: input.diff,
			deadline: isoIn(deps.now(), input.reviewSeconds),
			writer: input.writerSurface ?? null,
			reviewer: null,
			decidedBy: null,
			why: null,
			currentDigest: null,
		}),
		event: "realm.write.held",
	}),
	actions: {
		claim: action<HeldWriteData, Record<string, never>>({
			from: ["staged"],
			to: "under_review",
			role: "peer",
			input: z.strictObject({}),
			guard: ({ record, actor, deps }) =>
				passed(record.data.deadline, deps.now()) ? "the review deadline has passed" : reviewRefusal(record, actor),
			data: ({ record, actor }) => ({ ...record.data, reviewer: actor.surface }),
		}),
		accept: action<HeldWriteData, Record<string, never>>({
			from: ["under_review"],
			to: "approved",
			role: "peer",
			input: z.strictObject({}),
			guard: ({ record, actor }) => (actor.surface === record.data.reviewer ? reviewRefusal(record, actor) : "only the claiming reviewer accepts"),
			data: ({ record, actor }) => ({ ...record.data, decidedBy: actor.surface }),
		}),
		decline: action<HeldWriteData, { why: string }>({
			from: ["under_review"],
			to: "rejected",
			role: "peer",
			input: z.strictObject({ why: textSchema }),
			guard: ({ record, actor }) => (actor.surface === record.data.reviewer ? null : "only the claiming reviewer declines"),
			data: ({ record, actor, input }) => ({ ...record.data, decidedBy: actor.surface, why: input.why }),
		}),
		lapse: action<HeldWriteData, Record<string, never>>({
			from: ["staged"],
			to: "rejected",
			role: "server",
			input: z.strictObject({}),
			guard: ({ record, deps }) => (passed(record.data.deadline, deps.now()) ? null : "the review deadline has not passed"),
			data: ({ record }) => ({ ...record.data, why: "no reviewer before the deadline" }),
		}),
		apply: action<HeldWriteData, z.infer<typeof observed>>({
			from: ["approved"],
			to: "applied",
			role: "owner",
			input: observed,
			// The before digest means the write can go ahead; the after digest means it already did.
			guard: ({ record, input }) =>
				input.observedDigest === record.data.beforeDigest || input.observedDigest === record.data.afterDigest ? null : "the target changed since the write was staged",
			data: ({ record, input }) => ({ ...record.data, currentDigest: input.observedDigest }),
			event: "realm.write.applied",
		}),
		markStale: action<HeldWriteData, z.infer<typeof observed>>({
			from: ["approved"],
			to: "stale",
			role: "owner",
			input: observed,
			guard: ({ record, input }) =>
				input.observedDigest === record.data.beforeDigest || input.observedDigest === record.data.afterDigest ? "the target is unchanged or already applied" : null,
			data: ({ record, input }) => ({ ...record.data, currentDigest: input.observedDigest }),
		}),
	},
	queries: {
		/** A session's approved writes without their `diff`, which would not fit a bridge reply. */
		approved: query<{ sessionId: string }>({
			role: "surface",
			input: z.strictObject({ sessionId: sessionIdSchema }),
			run: async (context) => {
				const { input, actor } = context;
				const out: { key: string; data: Omit<HeldWriteData, "diff"> }[] = [];
				for await (const record of walkRecords<HeldWriteData>(context, ID, { state: "approved", keyPrefix: `${input.sessionId}:` })) {
					if (record.data.sessionId !== input.sessionId || (record.owner !== actor.surface && !actor.isOperator)) continue;
					const { diff: _diff, ...data } = record.data;
					out.push({ key: record.key, data });
				}
				return out;
			},
		}),
	},
	sweep: {
		everySeconds: 30,
		run: (context) => sweepDue<HeldWriteData>(context, ID, "staged", "lapse", (data, now) => passed(data.deadline, now)),
	},
});
