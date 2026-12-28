/** CF-ULTRATHINK-04 prompt work queue and CF-ULTRATHINK-05 token ceiling extensions. */
import { z } from "zod";
import type { Surface } from "../../../types.ts";
import { action, creation, feature, query, trustedRunner, walkRecords, writerOf } from "../../engine/types.ts";
import { allRecords, boundRefusal, digest, facts, loadGraph, planIdSchema, recordKey, repoRefusal, repoSchema, tokenSchema } from "./shared.ts";

const PROMPT = "CF-ULTRATHINK-04";
const CEILING = "CF-ULTRATHINK-05";

export interface PromptData {
	readonly planSessionId: string;
	readonly stage: string;
	readonly attempt: number;
	/** What a valid answer is: at most `maxChars`, and a JSON object with `requiredKeys` when any are named. */
	readonly maxChars: number;
	readonly requiredKeys: readonly string[];
	readonly retryCap: number;
	readonly tries: number;
	readonly fence: number;
	readonly claimant?: Surface;
	readonly leaseUntil?: string;
	readonly receipt?: string;
	readonly reasons?: readonly string[];
}

const work = z.object({
	planSessionId: planIdSchema,
	stage: tokenSchema,
	attempt: z.number().int().min(1).max(1000),
	maxChars: z.number().int().min(1).max(200_000).default(100_000),
	requiredKeys: z.array(z.string().min(1).max(100)).max(32).default([]),
	retryCap: z.number().int().min(1).max(10).default(3),
	repo: repoSchema,
});
const lease = z.object({ leaseSeconds: z.number().int().min(10).max(3600).default(300) });
const submission = z.object({ fence: z.number().int().min(1), answer: z.string().max(200_000) });

export function answerProblems(data: Pick<PromptData, "maxChars" | "requiredKeys">, answer: string): string[] {
	const problems: string[] = [];
	if (answer.trim() === "") problems.push("the answer is empty");
	if (answer.length > data.maxChars) problems.push(`the answer exceeds ${data.maxChars} characters`);
	if (data.requiredKeys.length === 0) return problems;
	let parsed: unknown;
	try {
		parsed = JSON.parse(answer);
	} catch {
		return [...problems, "the answer is not JSON"];
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return [...problems, "the answer is not a JSON object"];
	for (const key of data.requiredKeys) if (!(key in parsed)) problems.push(`the answer lacks ${key}`);
	return problems;
}

/** The current claim: the right surface, holding the newest fence, before its lease ran out. */
function claimRefusal(data: PromptData, surface: Surface, fence: number, now: Date): string | null {
	if (data.claimant !== surface) return "this surface does not hold the claim";
	if (data.fence !== fence) return `stale fence ${fence}; the current fence is ${data.fence}`;
	if (data.leaseUntil === undefined || Date.parse(data.leaseUntil) <= now.getTime()) return "the lease expired";
	return null;
}

function released(data: PromptData): PromptData {
	const { claimant: _claimant, leaseUntil: _leaseUntil, ...rest } = data;
	return rest;
}

export const promptQueueModule = feature<PromptData>({
	id: PROMPT,
	read: "surface",
	create: creation<PromptData, z.infer<typeof work>>({
		role: "surface",
		input: work,
		key: (input) => recordKey(input.planSessionId, input.stage, input.attempt),
		repo: (input) => input.repo,
		guard: async (context) => (await boundRefusal(context, context.input.planSessionId)) ?? repoRefusal(context.deps, context.input.planSessionId, context.input.repo),
		data: ({ input }) => ({
			planSessionId: input.planSessionId,
			stage: input.stage,
			attempt: input.attempt,
			maxChars: input.maxChars,
			requiredKeys: input.requiredKeys,
			retryCap: input.retryCap,
			tries: 0,
			fence: 0,
		}),
	}),
	actions: {
		claim: action<PromptData, z.infer<typeof lease>>({
			from: ["pending"],
			to: "claimed",
			role: "surface",
			input: lease,
			guard: (context) => boundRefusal(context, context.record.data.planSessionId),
			data: ({ record, input, actor, deps }) => ({
				...record.data,
				claimant: actor.surface,
				fence: record.data.fence + 1,
				tries: record.data.tries + 1,
				leaseUntil: new Date(deps.now().getTime() + input.leaseSeconds * 1000).toISOString(),
			}),
			event: "ultrathink.prompt.claimed",
		}),
		answer: action<PromptData, z.infer<typeof submission>>({
			from: ["claimed"],
			to: "answered",
			role: "surface",
			input: submission,
			guard: ({ record, input, actor, deps }) => {
				const refusal = claimRefusal(record.data, actor.surface, input.fence, deps.now());
				if (refusal !== null) return refusal;
				const problems = answerProblems(record.data, input.answer);
				return problems.length === 0 ? null : problems.join("; ");
			},
			data: ({ record, input }) => ({ ...record.data, receipt: digest([record.key, input.fence, input.answer]) }),
			event: "ultrathink.prompt.answered",
		}),
		reject: action<PromptData, z.infer<typeof submission>>({
			from: ["claimed"],
			to: "rejected",
			role: "surface",
			input: submission,
			guard: ({ record, input, actor, deps }) => {
				const refusal = claimRefusal(record.data, actor.surface, input.fence, deps.now());
				if (refusal !== null) return refusal;
				return answerProblems(record.data, input.answer).length > 0 ? null : "the answer validates: submit it";
			},
			data: ({ record, input }) => ({ ...record.data, reasons: answerProblems(record.data, input.answer) }),
		}),
		requeue: action<PromptData, unknown>({
			from: ["rejected"],
			to: "pending",
			role: "surface",
			input: z.unknown(),
			guard: ({ record }) => (record.data.tries < record.data.retryCap ? null : "the retry cap is reached"),
			data: ({ record }) => released(record.data),
		}),
		abandon: action<PromptData, unknown>({
			from: ["rejected"],
			to: "abandoned",
			role: "surface",
			input: z.unknown(),
			guard: ({ record }) => (record.data.tries >= record.data.retryCap ? null : "attempts remain: requeue it"),
		}),
		expire: action<PromptData, unknown>({
			from: ["claimed"],
			to: "pending",
			role: "surface",
			input: z.unknown(),
			guard: ({ record, deps }) => (record.data.leaseUntil !== undefined && Date.parse(record.data.leaseUntil) <= deps.now().getTime() ? null : "the lease is still live"),
			data: ({ record }) => released(record.data),
		}),
	},
	sweep: {
		everySeconds: 15,
		run: async (context) => {
			for await (const record of walkRecords(context, PROMPT, { state: "claimed" })) await context.features.act(PROMPT, record.key, "expire");
		},
	},
});

export interface CeilingData {
	readonly planSessionId: string;
	readonly stage: string;
	readonly epoch: number;
	readonly spentTokens: number;
	readonly requestedTokens: number;
	readonly requestedBy: Surface;
	readonly deadline: string;
	readonly grantedTokens?: number;
	readonly decidedBy?: Surface;
	readonly decidedAt?: string;
}

const budgetRequest = z.object({
	planSessionId: planIdSchema,
	stage: tokenSchema,
	epoch: z.number().int().min(0),
	spentTokens: z.number().int().min(0),
	requestedTokens: z.number().int().min(1).max(100_000_000),
	deadlineSeconds: z.number().int().min(60).max(604_800).default(3600),
	repo: repoSchema,
});
const grant = z.object({ tokens: z.number().int().min(1).max(100_000_000) });

const expired = (data: CeilingData, now: Date): boolean => Date.parse(data.deadline) <= now.getTime();

export const ceilingModule = feature<CeilingData>({
	id: CEILING,
	read: "surface",
	create: creation<CeilingData, z.infer<typeof budgetRequest>>({
		role: "surface",
		input: budgetRequest,
		key: (input) => recordKey(input.planSessionId, input.stage, input.epoch),
		repo: (input) => input.repo,
		guard: async (context) => (await boundRefusal(context, context.input.planSessionId)) ?? repoRefusal(context.deps, context.input.planSessionId, context.input.repo),
		data: ({ input, actor, deps }) => ({
			planSessionId: input.planSessionId,
			stage: input.stage,
			epoch: input.epoch,
			spentTokens: input.spentTokens,
			requestedTokens: input.requestedTokens,
			requestedBy: actor.surface,
			deadline: new Date(deps.now().getTime() + input.deadlineSeconds * 1000).toISOString(),
		}),
		event: "ultrathink.budget.requested",
	}),
	actions: {
		grant: action<CeilingData, z.infer<typeof grant>>({
			from: ["requested"],
			to: "granted",
			role: "operator",
			input: grant,
			// The daily remainder is shared by every plan.
			lock: () => "ultrathink:budget",
			guard: async (context) => {
				const { record, input, deps } = context;
				if (expired(record.data, deps.now())) return "the deadline passed";
				const today = deps.now().toISOString().slice(0, 10);
				const owner = (await loadGraph(deps, record.data.planSessionId))?.surface;
				// The remainder is the plan owner's host's, a runner's or an operator's word.
				const [report] = (await facts(deps, record.data.planSessionId, "ultrathink.budget.daily")).filter((event) => {
					const writer = writerOf(event);
					return event.ts.startsWith(today) && writer !== null && (writer === owner || trustedRunner(deps.config, writer));
				});
				const remaining = report?.payload["remaining"];
				if (typeof remaining !== "number") return "today's remaining budget has not been reported; the ceiling stays";
				const others = await allRecords<CeilingData>(context, CEILING, { state: ["granted", "consumed"] });
				let pledged = 0;
				for (const other of others) {
					if (other.data.decidedAt !== undefined && other.data.decidedAt >= (report?.ts ?? "")) pledged += other.data.grantedTokens ?? 0;
				}
				return input.tokens <= remaining - pledged ? null : `${input.tokens} tokens exceed the daily remainder of ${remaining - pledged}`;
			},
			data: ({ record, input, actor, deps }) => ({ ...record.data, grantedTokens: input.tokens, decidedBy: actor.surface, decidedAt: deps.now().toISOString() }),
			event: "ultrathink.budget.decided",
		}),
		deny: action<CeilingData, unknown>({
			from: ["requested"],
			to: "denied",
			role: "operator",
			input: z.unknown(),
			data: ({ record, actor, deps }) => ({ ...record.data, decidedBy: actor.surface, decidedAt: deps.now().toISOString() }),
			event: "ultrathink.budget.decided",
		}),
		expire: action<CeilingData, unknown>({
			from: ["requested"],
			to: "expired",
			role: "surface",
			input: z.unknown(),
			guard: ({ record, deps }) => (expired(record.data, deps.now()) ? null : "the deadline has not passed"),
			event: "ultrathink.budget.decided",
		}),
		consume: action<CeilingData, unknown>({
			from: ["granted"],
			to: "consumed",
			role: "surface",
			input: z.unknown(),
			guard: async ({ record, deps }) => {
				const usage = await facts(deps, record.data.planSessionId, "ultrathink.stage.usage");
				const reported = usage.some((event) => writerOf(event) === record.data.requestedBy && event.payload["request"] === record.key);
				return reported ? null : "the resumed stage has not reported usage";
			},
		}),
	},
	queries: {
		/** The grant a resumed stage may spend: the same answer however often it resumes, and none unless granted. */
		grant: query<{ key: string }>({
			role: "surface",
			input: z.object({ key: z.string().max(256) }),
			run: async (context) => {
				const record = await context.features.get<CeilingData>(CEILING, context.input.key);
				const tokens = record !== null && (record.state === "granted" || record.state === "consumed") ? (record.data.grantedTokens ?? 0) : 0;
				return { state: record?.state ?? "unknown", tokens };
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			for await (const record of walkRecords(context, CEILING, { state: "requested" })) await context.features.act(CEILING, record.key, "expire");
			for await (const record of walkRecords(context, CEILING, { state: "granted" })) await context.features.act(CEILING, record.key, "consume");
		},
	},
});
