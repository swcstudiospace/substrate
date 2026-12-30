/** CF-PLANNING-12: critical and high findings still outstanding hold their graph's landings. */
import { z } from "zod";
import type { PlanningBlockerHold, PlanningBlockerWaiver } from "../../catalogue/planning.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import type { FindingData } from "./findings.ts";
import { allRecords, Empty, graphGranted, graphView, holdsClaim, Id, importChain, isoAfter, isPast, Short } from "./shared.ts";

const ID = "CF-PLANNING-12";
const FINDINGS = "CF-PLANNING-13";

export interface BlockerData extends PlanningBlockerHold {
	readonly waivers: readonly PlanningBlockerWaiver[];
}

export interface Blocker {
	readonly ref: string;
	/** The surfaces that wrote a fix for it: none of them may waive it. */
	readonly fixers: readonly string[];
}

const blocking = (severity: string | null): boolean => severity === "critical" || severity === "high";

/** The outstanding blockers of a graph. Throws when the findings cannot be read whole. */
export async function outstandingBlockers(context: ServerContext, graphId: string): Promise<Blocker[]> {
	const records = await allRecords<FindingData>(context, FINDINGS);
	const found = new Map<string, Set<string>>();
	for (const record of records) {
		const { data } = record;
		if (data.node_kind === "finding" && data.graph_id === graphId && blocking(data.severity) && record.state !== "verified" && record.state !== "dismissed") found.set(record.key, new Set());
	}
	for (const { data } of records) if (data.node_kind === "fix") for (const target of data.targets) found.get(target)?.add(data.by);
	return [...found].map(([ref, fixers]) => ({ ref, fixers: [...fixers] })).sort((a, b) => a.ref.localeCompare(b.ref));
}

/** The blockers no unexpired waiver covers. */
const unwaived = (context: ServerContext, data: BlockerData, blockers: readonly Blocker[]): Blocker[] =>
	blockers.filter((blocker) => !data.waivers.some((waiver) => waiver.findingRef === blocker.ref && !isPast(context, waiver.expiresAt)));

async function step(context: ServerContext, record: FeatureRecord<BlockerData>): Promise<FeatureRecord<BlockerData>> {
	const moves = record.state === "clear" ? ["raise"] : record.state === "blocking" ? ["clear"] : ["settle", "lapse"];
	for (const move of moves) {
		const moved = await context.features.act<BlockerData>(ID, record.key, move);
		if (moved.ok) return moved.record;
	}
	return record;
}

/** Brings every hold of a graph up to its findings. */
export async function syncBlockers(context: ServerContext, graphId: string): Promise<void> {
	await context.lock(`planning-blockers:${graphId}`, async () => {
		for (const record of await allRecords<BlockerData>(context, ID, { keyPrefix: `${graphId}|` })) await step(context, record);
	});
}

/**
 * What a landing asks. Under `enforce` an outstanding, unwaived blocker or an unreadable verdict fold refuses it; under
 * `shadow` the hold is recorded and the landing goes on. The hold is created before the findings are read, so a finding
 * recorded at the same time lands on it.
 */
export async function planningBlockerRefusal(context: ServerContext, landing: { graphId: string; nodeId: string }, mode: "shadow" | "enforce"): Promise<string | null> {
	try {
		// Records still only on the old chain count too. Before the lock: an imported finding syncs the holds itself.
		if (context.deps.config.verdicts) await importChain(context);
		return await context.lock(`planning-blockers:${landing.graphId}`, async () => {
			const made = await context.features.create<BlockerData>(ID, landing);
			if (!made.ok) throw new Error(made.error);
			const record = await step(context, made.record);
			const blockers = await outstandingBlockers(context, landing.graphId);
			const open = unwaived(context, record.data, blockers);
			return open.length === 0 || mode === "shadow" ? null : `blocker findings are outstanding: ${open.map((blocker) => blocker.ref).join(", ")}`;
		});
	} catch (cause) {
		return mode === "shadow" ? null : `the verdicts cannot be read, so the landing is unverified (${cause instanceof Error ? cause.message.slice(0, 200) : "unknown"})`;
	}
}

const refsNow = async (context: ServerContext & { record: FeatureRecord<BlockerData> }): Promise<string[]> => (await outstandingBlockers(context, context.record.data.graphId)).map((blocker) => blocker.ref);
const raised = async (context: ServerContext & { record: FeatureRecord<BlockerData> }): Promise<BlockerData> => ({ ...context.record.data, findingRefs: await refsNow(context), heldAt: context.deps.now().toISOString() });
const noneLeft = async (context: ServerContext & { record: FeatureRecord<BlockerData> }): Promise<string | null> => ((await refsNow(context)).length === 0 ? null : "a finding is not yet verified or dismissed");

const Input = z.strictObject({ graphId: Id, nodeId: Id });
type Input = z.infer<typeof Input>;

export const blockerHolds: FeatureModule = feature<BlockerData>({
	id: ID,
	read: "surface",
	create: creation<BlockerData, Input>({
		role: "server",
		input: Input,
		key: (input) => `${input.graphId}|${input.nodeId}`,
		data: ({ input, deps }) => ({ ...input, findingRefs: [], heldAt: deps.now().toISOString(), waivers: [] }),
	}),
	actions: {
		raise: action<BlockerData, object>({
			from: ["clear"],
			to: "blocking",
			role: "server",
			input: Empty,
			guard: async (context) => ((await refsNow(context)).length > 0 ? null : "no critical or high finding is outstanding"),
			data: raised,
			event: "planning.blocker.raised",
		}),
		clear: action<BlockerData, object>({ from: ["blocking"], to: "clear", role: "server", input: Empty, guard: noneLeft, data: (context) => ({ ...context.record.data, findingRefs: [] }), event: "planning.blocker.cleared" }),
		waive: action<BlockerData, { reason: string; ttlSeconds: number }>({
			from: ["blocking"],
			to: "waived",
			role: "surface",
			input: z.strictObject({ reason: Short, ttlSeconds: z.number().int().min(60).max(30 * 86_400).default(86_400) }),
			async guard(context) {
				const { actor, record, deps } = context;
				if (!(await graphGranted(deps, actor, record.data.graphId))) return "the graph is outside this surface's scope";
				if (!actor.isOperator && holdsClaim(await graphView(deps, record.data.graphId), actor.surface)) return "a claim holder of the graph cannot waive what blocks its own landings";
				const blockers = await outstandingBlockers(context, record.data.graphId);
				if (blockers.length === 0) return "nothing is outstanding";
				return blockers.some((blocker) => blocker.fixers.includes(actor.surface)) ? "the surface that wrote a fix cannot waive its finding" : null;
			},
			async data(context) {
				const { record, actor, input } = context;
				const expiresAt = isoAfter(context, input.ttlSeconds);
				const waivers = (await refsNow(context)).map((findingRef) => ({ graphId: record.data.graphId, findingRef, waivedBy: actor.surface, reason: input.reason, expiresAt }));
				return { ...record.data, waivers, findingRefs: waivers.map((waiver) => waiver.findingRef) };
			},
			event: "planning.blocker.waived",
		}),
		lapse: action<BlockerData, object>({
			from: ["waived"],
			to: "blocking",
			role: "server",
			input: Empty,
			guard: async (context) =>
				unwaived(context, context.record.data, await outstandingBlockers(context, context.record.data.graphId)).length > 0 ? null : "every outstanding finding is under an unexpired waiver",
			data: raised,
			event: "planning.blocker.raised",
		}),
		settle: action<BlockerData, object>({ from: ["waived"], to: "clear", role: "server", input: Empty, guard: noneLeft, data: (context) => ({ ...context.record.data, findingRefs: [] }), event: "planning.blocker.cleared" }),
	},
	observe: {
		wants: (event) => (event.action ?? event.payload["action"]) === "verdict.record",
		async handle(event, context) {
			await importChain(context);
			if (event.graph_id !== null) await syncBlockers(context, event.graph_id);
		},
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			const graphs = new Set((await allRecords<BlockerData>(context, ID)).map((record) => record.data.graphId));
			for (const graphId of graphs) await syncBlockers(context, graphId);
		},
	},
});
