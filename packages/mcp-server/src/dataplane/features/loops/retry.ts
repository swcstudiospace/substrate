/** CF-LOOPS-12: how often a phase may fail before it has to wait, and then before someone has to decide. */
import { z } from "zod";
import { retryDecision } from "../../../loop-retry-policy.ts";
import type { LoopRetryBudget } from "../../catalogue/loops.ts";
import { action, creation, feature, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import {
	actionOf, type ClaimRequest, eachRecord, type GateMode, type GateVerdict, gateVerdict, GraphId, graphOf, isDroppedState, isLandedState, isLiveHolder, isRework, type Move, moveOf, movesOf,
	NodeId, None, Reason, RepoInput, sha,
} from "./shared.ts";

export const RETRY = "CF-LOOPS-12";
export const MAX_ATTEMPTS = 5;
const BACKOFF_BASE_MS = 60_000;
const BACKOFF_CAP_MS = 3_600_000;

export type RetryData = LoopRetryBudget;

export const isFailing = (move: Pick<Move, "from" | "to">): boolean => move.to === "failed" || move.to === "gaps_found" || isRework(move);

/** The node's distinct failing transitions, oldest first. */
const failuresOf = async (context: ServerContext, graphId: string, nodeId: string): Promise<Move[]> => (await movesOf(context, graphId)).filter((move) => move.nodeId === nodeId && isFailing(move));

function eligibleAt(failures: readonly Move[], maxAttempts: number): string | null {
	const last = failures.at(-1);
	const decision = retryDecision(Math.max(0, failures.length - 1), { maxAttempts, baseMs: BACKOFF_BASE_MS, capMs: BACKOFF_CAP_MS, jitter: 0 });
	return last === undefined || !decision.retry ? null : new Date(Date.parse(last.ts) + decision.delayMs).toISOString();
}

const counted = async (context: ServerContext & { record: FeatureRecord<RetryData> }): Promise<RetryData> => {
	const { record } = context;
	const failures = await failuresOf(context, record.data.graphId, record.data.nodeId);
	return { ...record.data, attempts: failures.length, failingEventIds: failures.map((move) => move.eventId).slice(-50), eligibleAt: eligibleAt(failures, record.data.maxAttempts) };
};

const nodeOf = async (context: ServerContext, data: RetryData) => (await graphOf(context, data.graphId))?.nodes.find((node) => node.node_id === data.nodeId);

const finished = async (context: ServerContext, data: RetryData): Promise<boolean> => {
	const node = await nodeOf(context, data);
	if (node !== undefined && (isLandedState(node.state) || isDroppedState(node.state))) return true;
	const last = (await movesOf(context, data.graphId)).filter((move) => move.nodeId === data.nodeId).at(-1);
	return last !== undefined && (last.to === "PHASE_MERGED" || last.to === "PHASE_AUDITED");
};

/** Moves one record as far as the recorded transitions and the clock allow. */
async function follow(context: ServerContext, record: FeatureRecord<RetryData>): Promise<void> {
	for (const name of ["resolve", "escalate", "backoff", "eligible"]) {
		const moved = await context.features.act(RETRY, record.key, name, {});
		if (moved.ok) return;
	}
}

const keyOf = (graphId: string, nodeId: string): string => `${graphId}|${sha(nodeId)}`;

async function observeFailure(context: ServerContext, graphId: string, nodeId: string): Promise<void> {
	const existing = await context.features.get<RetryData>(RETRY, keyOf(graphId, nodeId));
	if (existing !== null) return follow(context, existing);
	const failures = await failuresOf(context, graphId, nodeId);
	if (failures.length === 0) return;
	const graph = await graphOf(context, graphId);
	const made = await context.features.create<RetryData>(RETRY, { graphId, repo: graph?.repo ?? null, nodeId });
	if (made.ok) await follow(context, made.record);
}

/** What `graph_claim` asks before it takes a lease. A live holder's renewal is never gated. Unreadable transitions leave the existing hold standing. */
export async function retryHoldGate(context: ServerContext, claim: ClaimRequest, mode: GateMode): Promise<GateVerdict> {
	if (mode === "off") return {};
	const graph = await graphOf(context, claim.graphId);
	if (isLiveHolder(context, graph?.nodes.find((node) => node.node_id === claim.nodeId), claim.surface, claim.sessionId)) return {};
	await observeFailure(context, claim.graphId, claim.nodeId).catch(() => undefined);
	const record = await context.features.get<RetryData>(RETRY, keyOf(claim.graphId, claim.nodeId));
	if (record === null || (record.state !== "backing_off" && record.state !== "escalated")) return {};
	return gateVerdict(mode, record.state === "escalated" ? "loop-retry-escalated" : "loop-retry-backing-off", { attempts: record.data.attempts, max_attempts: record.data.maxAttempts, eligible_at: record.data.eligibleAt });
}

const tracked = z.strictObject({ graphId: GraphId, repo: RepoInput, nodeId: NodeId });

export const retryModule = feature<RetryData>({
	id: RETRY,
	read: "surface",
	create: creation<RetryData, z.output<typeof tracked>>({
		role: "server",
		input: tracked,
		key: (input) => keyOf(input.graphId, input.nodeId),
		repo: (input) => input.repo,
		guard: async ({ input, ...context }) => ((await failuresOf(context, input.graphId, input.nodeId)).length === 0 ? "the node has no failing transition" : null),
		data: async ({ input: { repo: _repo, ...input }, ...context }) => {
			const failures = await failuresOf(context, input.graphId, input.nodeId);
			return { ...input, attempts: failures.length, maxAttempts: MAX_ATTEMPTS, failingEventIds: failures.map((move) => move.eventId).slice(-50), eligibleAt: eligibleAt(failures, MAX_ATTEMPTS) };
		},
		event: "loops.retry.backing_off",
	}),
	actions: {
		eligible: action<RetryData, z.output<typeof None>>({
			from: ["backing_off"],
			to: "eligible",
			role: "server",
			input: None,
			guard: async (context) => {
				const failures = await failuresOf(context, context.record.data.graphId, context.record.data.nodeId);
				if (failures.length >= context.record.data.maxAttempts) return "the attempts are spent";
				const at = eligibleAt(failures, context.record.data.maxAttempts);
				return at !== null && context.deps.now().getTime() >= Date.parse(at) ? null : "the delay has not passed";
			},
			data: counted,
			event: "loops.retry.eligible",
		}),
		backoff: action<RetryData, z.output<typeof None>>({
			from: ["eligible"],
			to: "backing_off",
			role: "server",
			input: None,
			guard: async (context) => {
				const { data } = context.record;
				const count = (await failuresOf(context, data.graphId, data.nodeId)).length;
				return count > data.attempts && count < data.maxAttempts ? null : "no further failing transition under the maximum";
			},
			data: counted,
			event: "loops.retry.backing_off",
		}),
		escalate: action<RetryData, z.output<typeof None>>({
			from: ["backing_off", "eligible"],
			to: "escalated",
			role: "server",
			input: None,
			guard: async (context) => ((await failuresOf(context, context.record.data.graphId, context.record.data.nodeId)).length >= context.record.data.maxAttempts ? null : "attempts remain"),
			data: counted,
			event: "loops.retry.escalated",
		}),
		grant: action<RetryData, { attempts: number; reason: string }>({
			from: ["escalated"],
			to: "eligible",
			role: "surface",
			input: z.strictObject({ attempts: z.number().int().min(1).max(20).default(1), reason: Reason }),
			guard: async (context) => {
				const { actor, record } = context;
				if (actor.isOperator) return null;
				const node = await nodeOf(context, record.data);
				const failures = await failuresOf(context, record.data.graphId, record.data.nodeId);
				return node?.claimed_by === actor.surface || failures.some((move) => (move.writer ?? move.surface) === actor.surface) ? "a node's holder cannot grant itself attempts" : null;
			},
			data: async (context) => {
				const data = await counted(context);
				return { ...data, maxAttempts: data.attempts + context.input.attempts, eligibleAt: context.deps.now().toISOString(), grantReason: context.input.reason };
			},
			event: "loops.retry.eligible",
		}),
		resolve: action<RetryData, z.output<typeof None>>({
			from: ["backing_off", "eligible", "escalated"],
			to: "resolved",
			role: "server",
			input: None,
			guard: async (context) => ((await finished(context, context.record.data)) ? null : "the node has neither landed nor been canceled"),
			event: "loops.retry.resolved",
		}),
	},
	observe: {
		wants: (event) => event.graph_id !== null && actionOf(event) === "loop.transition",
		handle: async (event, context) => {
			const move = moveOf(event);
			if (move === null || event.graph_id === null) return;
			if (isFailing(move)) return observeFailure(context, event.graph_id, move.nodeId);
			const record = await context.features.get<RetryData>(RETRY, keyOf(event.graph_id, move.nodeId));
			if (record !== null && record.state !== "resolved") await follow(context, record);
		},
	},
	sweep: {
		everySeconds: 30,
		run: (context) => eachRecord<RetryData>(context, RETRY, { state: ["backing_off", "eligible", "escalated"] }, (record) => follow(context, record)),
	},
});
