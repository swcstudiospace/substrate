/** CF-STEERING-18: pending directives fitted into the context budget, highest priority first. */
import { z } from "zod";
import { redact } from "../../../redact.ts";
import { steeringNoticeFor } from "../../../planning/steering-delivery.ts";
import type { SteeringDirective } from "../../../planning/steering.ts";
import type { SteeringContextItem } from "../../catalogue/steering.ts";
import { action, creation, feature, query, type Action, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { heldByContention } from "./contention.ts";
import { ID, BINDING, held, inboxOf, records, sessionAnswer, sessionProof } from "./lib.ts";

const ITEMS = "CF-STEERING-18";
/** The tokens a pointer line costs. */
const POINTER_TOKENS = 16;

export type ContextData = SteeringContextItem & { sessionId: string };

const PRIORITY = { high: 0, normal: 1, low: 2 } as const;

const tokensOf = (body: string): number => Math.ceil(body.length / 4) + 8;

interface Assembly {
	included: SteeringDirective[];
	pointers: SteeringDirective[];
	omitted: number;
}

/** Greedy fit in order: a pause first, then priority, then arrival. */
async function assemble(context: ServerContext, sessionId: string, budget: number): Promise<Assembly> {
	const contended = await heldByContention(context, sessionId);
	const queued = (inboxOf(context.deps)?.queuedFor(sessionId) ?? [])
		.filter((entry) => !contended.has(entry.record.directive.id))
		.map((entry) => ({ sequence: entry.sequence, directive: entry.record.directive }))
		.sort((a, b) => Number(b.directive.action === "pause") - Number(a.directive.action === "pause") || PRIORITY[a.directive.priority] - PRIORITY[b.directive.priority] || a.sequence - b.sequence);
	const result: Assembly = { included: [], pointers: [], omitted: 0 };
	let left = budget;
	for (const { directive } of queued) {
		const cost = tokensOf(directive.body);
		if (cost <= left) {
			result.included.push(directive);
			left -= cost;
		} else if (POINTER_TOKENS <= left) {
			result.pointers.push(directive);
			left -= POINTER_TOKENS;
		} else result.omitted += 1;
	}
	return result;
}

const budgetInput = z.object({ budget_tokens: z.number().int().min(0).max(100_000), session_binding: BINDING });

interface BudgetInput {
	budget_tokens: number;
	session_binding?: string | undefined;
}

const fit = (from: readonly string[], to: "included" | "truncated"): Action<ContextData, unknown> =>
	action<ContextData, BudgetInput>({
		from,
		to,
		role: "surface",
		input: budgetInput,
		guard: async (context) => {
			const { deps, record, actor, input } = context;
			const refusal = await sessionProof(deps, actor, record.data.sessionId, input.session_binding);
			if (refusal !== null) return refusal;
			const plan = await assemble(context, record.data.sessionId, input.budget_tokens);
			const chosen = to === "included" ? plan.included : plan.pointers;
			return chosen.some((directive) => directive.id === record.data.directive.id) ? null : `the budget does not leave this directive ${to}`;
		},
		...(to === "included" ? { event: "context.steering.included" } : {}),
	});

export const contextItems = feature<ContextData>({
	id: ITEMS,
	create: creation<ContextData, { session_id: string; directive_id: string; session_binding?: string | undefined }>({
		role: "surface",
		input: z.object({ session_id: ID, directive_id: ID, session_binding: BINDING }),
		key: (input) => `${input.session_id}:${input.directive_id}`,
		guard: async ({ deps, input, actor }) => {
			const refusal = await sessionProof(deps, actor, input.session_id, input.session_binding);
			if (refusal !== null) return refusal;
			const record = held(deps, input.directive_id);
			return record?.state === "queued" && record.directive.targetSessionId === input.session_id ? null : "no such directive is queued for this session";
		},
		data: ({ deps, input }) => {
			const record = held(deps, input.directive_id);
			if (record === null) throw new Error("the inbox lost the directive between guard and record");
			const { directive } = record;
			return { sessionId: input.session_id, directive, priority: PRIORITY[directive.priority], tokens: tokensOf(directive.body) };
		},
	}),
	actions: {
		include: fit(["queued", "truncated"], "included"),
		truncate: fit(["queued"], "truncated"),
		consume: action<ContextData, { session_binding?: string | undefined } | undefined>({
			from: ["included"],
			to: "consumed",
			role: "surface",
			input: z.object({ session_binding: BINDING }).optional(),
			guard: async ({ deps, record, actor, input }) => {
				const refusal = await sessionProof(deps, actor, record.data.sessionId, input?.session_binding);
				if (refusal !== null) return refusal;
				return sessionAnswer(held(deps, record.data.directive.id)) !== null ? null : "the session has not answered the directive";
			},
		}),
	},
	queries: {
		/** The steering block for one turn. When the records cannot be read the fixed piggyback notice stands in. */
		assemble: query<{ session_id: string; budget_tokens: number; session_binding?: string | undefined }>({
			role: "surface",
			input: budgetInput.extend({ session_id: ID }),
			run: async (context) => {
				const { deps, actor, input } = context;
				const refusal = await sessionProof(deps, actor, input.session_id, input.session_binding);
				if (refusal !== null) return { refused: refusal };
				try {
					await records<ContextData>(context, ITEMS, { keyPrefix: `${input.session_id}:`, limit: 1 });
					const plan = await assemble(context, input.session_id, input.budget_tokens);
					return {
						included: plan.included.map((directive) => ({ id: directive.id, priority: directive.priority, action: directive.action, body: redact(directive.body) })),
						pointers: plan.pointers.map((directive) => ({ id: directive.id, priority: directive.priority, read_with: `steering_list session_id=${input.session_id}, directive ${directive.id}` })),
						omitted: plan.omitted,
					};
				} catch {
					const inbox = inboxOf(deps);
					return { fallback: inbox === null ? null : steeringNoticeFor(inbox, input.session_id, deps.now().getTime()) };
				}
			},
		}),
	},
});

export const CONTEXT_MODULES: readonly FeatureModule[] = [contextItems];
