/**
 * CF-CORE-14 cross-run budget reservation. A pool's daily token allowance is the loop budget an owner set for it with
 * `loop_budget_set` (graph `<poolKey>`); usage of the UTC day is what the day's reservations hold or settled.
 */
import { z } from "zod";
import { BUDGET_SET_ACTION, budgetSessionOf, foldBudgets } from "../../../loop-budget.ts";
import type { BudgetReservation, IsoTime, RunId } from "../../catalogue/core.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { addSeconds, allRecords, Empty, Id, LEDGER_DOWN, LIST_LIMIT, past, readLedger } from "./shared.ts";
import { runEnded } from "./run.ts";

const BUDGET = "CF-CORE-14";

export interface BudgetData extends Pick<BudgetReservation, "runId" | "tokens" | "poolKey"> {
	readonly ordinal: number;
	readonly expiresAt: IsoTime;
	readonly used?: number;
	readonly remaining?: number;
}

const BudgetInput = z.strictObject({
	runId: Id,
	ordinal: z.number().int().min(1).max(1_000_000),
	poolKey: Id,
	tokens: z.number().int().min(1).max(1_000_000_000_000),
	ttlSeconds: z.number().int().min(60).max(86_400).default(3600),
});
type BudgetInput = z.infer<typeof BudgetInput>;

/** Tokens left for this request: the limit less what the day already holds and what older requests are waiting for. */
async function remainingFor(context: ServerContext, record: FeatureRecord<BudgetData>): Promise<{ remaining: number } | { error: string }> {
	const { poolKey } = record.data;
	const rows = await readLedger(context, { session_id: budgetSessionOf(poolKey), action: BUDGET_SET_ACTION });
	if (rows === null) return { error: LEDGER_DOWN };
	const limit = foldBudgets(rows.toReversed().map((event) => ({ surface: event.surface, ts: event.ts, payload: event.payload }))).get("loop")?.limits.maxTokens;
	if (limit === undefined || limit === null) return { error: `no token limit is set for the pool ${poolKey}` };
	const day = record.createdAt.slice(0, 10);
	let spent = 0;
	for await (const other of todays(context, day)) {
		if (other.key === record.key || other.data.poolKey !== poolKey || other.createdAt.slice(0, 10) !== day) continue;
		const older = other.createdAt < record.createdAt || (other.createdAt === record.createdAt && other.key < record.key);
		if (other.state === "settled") spent += other.data.used ?? 0;
		else if (other.state === "reserved" || older) spent += other.data.tokens;
	}
	return { remaining: Math.max(0, limit - spent) };
}

/** Every reservation that may count against `day`, most recently changed first: one unchanged since before it was made before it. */
async function* todays(context: ServerContext, day: string): AsyncGenerator<FeatureRecord<BudgetData>> {
	let after: FeatureRecord<BudgetData> | undefined;
	for (;;) {
		const page: FeatureRecord<BudgetData>[] = await context.features.list<BudgetData>(BUDGET, { state: ["requested", "reserved", "settled"], limit: LIST_LIMIT, ...(after === undefined ? {} : { after }) });
		yield* page;
		after = page.at(-1);
		if (page.length < LIST_LIMIT || after === undefined || after.updatedAt.slice(0, 10) < day) return;
	}
}

const budget = feature<BudgetData>({
	id: BUDGET,
	read: "surface",
	create: creation<BudgetData, BudgetInput>({
		role: "surface",
		input: BudgetInput,
		key: (input) => `${input.runId}|${input.ordinal}`,
		conflict: ({ record, actor }) => (actor.isServer || actor.surface === record.owner ? null : "another surface holds this key"),
		data: ({ input, deps }) => ({
			runId: input.runId as RunId,
			ordinal: input.ordinal,
			poolKey: input.poolKey,
			tokens: input.tokens,
			expiresAt: addSeconds(deps.now(), input.ttlSeconds),
		}),
		async effect(context) {
			if (!(await context.features.act(BUDGET, context.record.key, "reserve", {})).ok) await context.features.act(BUDGET, context.record.key, "deny", {});
		},
	}),
	actions: {
		reserve: action<BudgetData, Record<string, never>>({
			from: ["requested"],
			to: "reserved",
			role: "surface",
			input: Empty,
			event: "core.budget.reserved",
			async guard(context) {
				if (past(context, context.record.data.expiresAt)) return "the request expired before it could be reserved";
				const left = await remainingFor(context, context.record);
				if ("error" in left) return left.error;
				return left.remaining >= context.record.data.tokens ? null : `the pool has ${left.remaining} tokens left`;
			},
		}),
		deny: action<BudgetData, Record<string, never>>({
			from: ["requested"],
			to: "denied",
			role: "surface",
			input: Empty,
			async guard(context) {
				if (past(context, context.record.data.expiresAt)) return null;
				const left = await remainingFor(context, context.record);
				if ("error" in left) return left.error;
				return left.remaining < context.record.data.tokens ? null : "the balance covers the request";
			},
			async data(context) {
				const left = await remainingFor(context, context.record);
				return { ...context.record.data, ...("remaining" in left ? { remaining: left.remaining } : {}) };
			},
		}),
		settle: action<BudgetData, { used: number }>({
			from: ["reserved"],
			to: "settled",
			role: "owner",
			input: z.strictObject({ used: z.number().int().min(0).max(1_000_000_000_000) }),
			event: "core.budget.settled",
			data: ({ record, input }) => ({ ...record.data, used: input.used }),
		}),
		release: action<BudgetData, Record<string, never>>({
			from: ["reserved"],
			to: "released",
			role: "owner",
			input: Empty,
			async guard(context) {
				if (past(context, context.record.data.expiresAt)) return null;
				const ended = await runEnded(context, context.record.data.runId, context.record.createdAt);
				if (ended === null) return LEDGER_DOWN;
				return ended ? null : "the run is still going and the reservation has not expired";
			},
		}),
	},
	observe: {
		wants: (event) => event.kind === "session.end",
		async handle(event, context) {
			if (event.graph_id === null) return;
			for (const record of await allRecords<BudgetData>(context, BUDGET, { keyPrefix: `${event.graph_id}|`, state: "reserved" })) {
				await context.features.act(BUDGET, record.key, "release", {});
			}
		},
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for (const record of await allRecords<BudgetData>(context, BUDGET, { state: ["requested", "reserved"] })) {
				if (record.state === "reserved") await context.features.act(BUDGET, record.key, "release", {});
				// A request the ledger could not answer for stays `requested` and counts against the pool until decided.
				else if (!(await context.features.act(BUDGET, record.key, "reserve", {})).ok) await context.features.act(BUDGET, record.key, "deny", {});
			}
		},
	},
});

export const budgetModules: readonly FeatureModule[] = [budget];
