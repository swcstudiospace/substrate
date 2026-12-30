/** CF-PLANNING-04: the journal of each checkout's planning position, with a regression flagged once. */
import { z } from "zod";
import type { Position, PositionResult } from "../../../planning/position.ts";
import type { PlanningPositionEntry, PlanningPositionRegression } from "../../catalogue/planning.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { allRecords, digestOf, Id, RepoName, Short } from "./shared.ts";

const ID = "CF-PLANNING-04";

export interface PositionData extends PlanningPositionEntry {
	readonly digest: string;
	readonly regression?: PlanningPositionRegression;
	/** The position a regression fell back from. */
	readonly regressedFrom?: Fields;
}

const Input = z.strictObject({
	checkoutKey: Id,
	milestone: Short.nullable(),
	phase: z.string().max(32).nullable(),
	plan: Short.nullable(),
	status: Short.nullable(),
	phasesDone: z.number().int().min(0).nullable(),
	/** How many entries of this position the checkout already has. */
	occurrence: z.number().int().min(0).default(0),
	repo: RepoName.nullable().default(null),
});
type Input = z.infer<typeof Input>;

/** Optional service capability: the `owner/name` of a configured checkout, so repository scope applies to its journal. */
export interface CheckoutRepoPort {
	planningCheckoutRepo?(checkoutKey: string): Promise<string | null>;
}

type Fields = Pick<PlanningPositionEntry, "milestone" | "phase" | "plan" | "status" | "phasesDone">;

const digestFields = (fields: Fields): string => digestOf([fields.milestone, fields.phase, fields.plan, fields.status, fields.phasesDone]).slice(0, 32);
const label = (fields: Fields): string => `${fields.milestone ?? "-"} phase ${fields.phase ?? "-"} plan ${fields.plan ?? "-"}`;

/** Fewer phases done, or an earlier phase, within one milestone. */
export function isRegression(previous: Fields, next: Fields): boolean {
	if (previous.milestone !== next.milestone) return false;
	if (previous.phasesDone !== null && next.phasesDone !== null && next.phasesDone < previous.phasesDone) return true;
	return previous.phase !== null && next.phase !== null && Number(next.phase) < Number(previous.phase);
}

const entriesOf = (context: ServerContext, checkoutKey: string) => allRecords<PositionData>(context, ID, { keyPrefix: `${checkoutKey}|` });

export const positionJournal: FeatureModule = feature<PositionData>({
	id: ID,
	read: "surface",
	create: creation<PositionData, Input>({
		role: "server",
		input: Input,
		key: (input) => `${input.checkoutKey}|${digestFields(input)}${input.occurrence === 0 ? "" : `|${input.occurrence}`}`,
		repo: (input) => input.repo,
		data: ({ input, deps }) => {
			const { occurrence: _o, repo: _r, ...fields } = input;
			return { ...fields, digest: digestFields(input), observedAt: deps.now().toISOString() };
		},
		event: "planning.position.moved",
	}),
	actions: {
		regress: action<PositionData, { previousKey: string }>({
			from: ["current"],
			to: "regressed",
			role: "server",
			input: z.strictObject({ previousKey: z.string().max(256) }),
			async guard(context) {
				const previous = await context.features.get<PositionData>(ID, context.input.previousKey);
				return previous !== null && isRegression(previous.data, context.record.data) ? null : "the position did not go backwards";
			},
			async data(context) {
				const previous = await context.features.get<PositionData>(ID, context.input.previousKey);
				return {
					...context.record.data,
					...(previous === null ? {} : { regressedFrom: previous.data }),
					regression: { checkoutKey: context.record.data.checkoutKey, from: previous === null ? "" : label(previous.data), to: label(context.record.data), detectedAt: context.deps.now().toISOString() },
				};
			},
			event: "planning.position.regressed",
		}),
		explain: action<PositionData, { explanation: string }>({
			from: ["regressed"],
			to: "explained",
			role: "surface",
			input: z.strictObject({ explanation: Short }),
			async guard(context) {
				const { actor, record } = context;
				if (actor.isServer || actor.isOperator) return null;
				// A checkout configured on this server is nobody's: a remote registration of its key proves nothing.
				if (context.deps.config.planningCheckouts?.some((configured) => configured.key === record.data.checkoutKey)) return "only an operator explains a regression of a configured checkout";
				const checkout = await context.features.get("CF-PLANNING-03", record.data.checkoutKey);
				return checkout?.owner === actor.surface ? null : "only the checkout's owner or an operator explains a regression";
			},
			data: ({ record, input }) => ({
				...record.data,
				...(record.data.regression === undefined ? {} : { regression: { ...record.data.regression, explanation: input.explanation } }),
			}),
			event: "planning.position.explained",
		}),
		supersede: action<PositionData, { nextKey: string }>({
			from: ["current", "regressed", "explained"],
			to: "superseded",
			role: "server",
			input: z.strictObject({ nextKey: z.string().max(256) }),
			async guard(context) {
				const next = await context.features.get<PositionData>(ID, context.input.nextKey);
				const { data, state } = context.record;
				if (next === null || next.data.checkoutKey !== data.checkoutKey || next.data.digest === data.digest) return "no later scan yielded a different position";
				const fellFrom = data.regressedFrom;
				return state === "regressed" && fellFrom !== undefined && isRegression(fellFrom, next.data) ? "the position has not returned to where it fell from" : null;
			},
		}),
	},
	sweep: { everySeconds: 60, run: (context) => observePositions(context) },
});

/**
 * Records one scanned position. An incomplete scan or an unparsed STATE.md writes nothing, so a gap is never read as a
 * regression. Returns the key of the entry written, or null.
 */
export async function recordPosition(context: ServerContext, checkoutKey: string, result: PositionResult, truncated: boolean, repo: string | null = null): Promise<string | null> {
	if (truncated || !result.ok) return null;
	const position: Position = result.position;
	if (position.phase === null && position.milestone === null) return null;
	const fields: Fields = {
		milestone: position.milestone,
		phase: position.phase?.number ?? null,
		plan: position.plan,
		status: position.status?.slice(0, 400) ?? null,
		phasesDone: position.progress?.phases_done ?? null,
	};
	return context.lock(`planning-position:${checkoutKey}`, async () => {
		const entries = (await entriesOf(context, checkoutKey)).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
		const live = entries.filter((entry) => entry.state !== "superseded");
		const digest = digestFields(fields);
		const previous: FeatureRecord<PositionData> | undefined = live.at(-1);
		if (previous?.data.digest === digest) return null;
		const made = await context.features.create<PositionData>(ID, { checkoutKey, repo, ...fields, occurrence: entries.filter((entry) => entry.data.digest === digest).length });
		if (!made.ok) throw new Error(made.error);
		if (previous !== undefined && isRegression(previous.data, made.record.data)) await context.features.act(ID, made.record.key, "regress", { previousKey: previous.key });
		for (const entry of live) await context.features.act(ID, entry.key, "supersede", { nextKey: made.record.key });
		return made.record.key;
	});
}

/** Scans every configured checkout once, as the planning observer sees it. */
export async function observePositions(context: ServerContext): Promise<void> {
	const status = await context.deps.substrate.planning.status();
	if (!("checkouts" in status)) return;
	const port: CheckoutRepoPort = context.deps.substrate;
	for (const checkout of status.checkouts) {
		const view = checkout.view;
		if (view.state === "ok" && view.position !== undefined) await recordPosition(context, checkout.key, view.position, view.truncated, (await port.planningCheckoutRepo?.(checkout.key)) ?? null);
	}
}
