/** CF-LOOPS-02: what became of a halt advice, judged from the recorded transitions. */
import { z } from "zod";
import { HALT_ADVISED_ACTION } from "../../../loop-health.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import type { LoopHaltAdvice } from "../../catalogue/loops.ts";
import { action, type ActionContext, creation, feature, type ServerContext, writerOf } from "../../engine/types.ts";
import { actionOf, eachRecord, GraphId, graphOf, isExecutionEntry, ledgerAll, type Move, moveOf, movesOf, NodeId, None, Reason, RepoInput, sha, SurfaceName, textOf } from "./shared.ts";

export const HALT = "CF-LOOPS-02";
export const HALT_GRACE_S = 900;

export type HaltData = LoopHaltAdvice & {
	readonly adviceAt: string;
	readonly loopSurfaces: readonly Surface[];
	/** The execution entry that made the record ignored. */
	readonly transitionEventId?: string;
};

const opening = z.strictObject({
	graphId: GraphId,
	repo: RepoInput,
	signature: z.string().min(1).max(500),
	convergence: z.enum(["exhausted", "churning", "stalled", "over-budget"]),
	nodeId: NodeId.nullable(),
	adviceEventId: z.string().min(1).max(200),
	adviceAt: z.iso.datetime({ offset: true }),
	lastSeqAtAdvice: z.number().int(),
	loopSurfaces: z.array(SurfaceName).max(64),
});

const graceEnds = (data: HaltData): number => Date.parse(data.adviceAt) + HALT_GRACE_S * 1000;
/** Execution entries on the advised node (any node when the advice names none) after the advice. */
const entriesAfter = (data: HaltData, moves: readonly Move[]): Move[] => moves.filter((move) => isExecutionEntry(move) && move.seq > data.lastSeqAtAdvice && (data.nodeId === null || move.nodeId === data.nodeId));
const violationOf = (data: HaltData, moves: readonly Move[]): Move | undefined => entriesAfter(data, moves).find((move) => Date.parse(move.ts) > graceEnds(data));

async function openAdvice(context: ServerContext, event: SubstrateEvent): Promise<void> {
	const signature = textOf(event, "signature");
	const graphId = event.graph_id;
	if (actionOf(event) !== HALT_ADVISED_ACTION || writerOf(event) !== "server" || signature === null || graphId === null) return;
	const moves = await movesOf(context, graphId);
	const surfaces = new Set<Surface>(moves.map((move) => (move.writer === null || move.writer === "server" ? move.surface : move.writer)));
	const graph = await graphOf(context, graphId);
	for (const node of graph?.nodes ?? []) if (node.claimed_by !== null) surfaces.add(node.claimed_by);
	surfaces.delete("substrate");
	const before = moves.filter((move) => Date.parse(move.ts) <= Date.parse(event.ts));
	await context.features.create(HALT, {
		graphId,
		repo: graph?.repo ?? null,
		signature,
		convergence: textOf(event, "convergence"),
		nodeId: textOf(event, "node_id"),
		adviceEventId: event.id,
		adviceAt: event.ts,
		lastSeqAtAdvice: before.reduce((max, move) => Math.max(max, move.seq), 0),
		loopSurfaces: [...surfaces].slice(0, 64),
	});
}

/** Moves one record as far as the recorded transitions allow: ignored on a late execution entry, complied once the grace passed without one. */
async function judge(context: ServerContext, key: string, data: HaltData): Promise<void> {
	const moves = await movesOf(context, data.graphId);
	const violation = violationOf(data, moves);
	if (violation !== undefined) await context.features.act(HALT, key, "ignore", {});
	else if (context.deps.now().getTime() > graceEnds(data) && entriesAfter(data, moves).length === 0) await context.features.act(HALT, key, "comply", {});
}

const after = async (context: ActionContext<HaltData, unknown>): Promise<number> => entriesAfter(context.record.data, await movesOf(context, context.record.data.graphId)).length;

export const haltModule = feature<HaltData>({
	id: HALT,
	read: "surface",
	create: creation<HaltData, z.output<typeof opening>>({
		role: "server",
		input: opening,
		key: (input) => `${input.graphId}|${sha(input.signature)}`,
		repo: (input) => input.repo,
		data: ({ input: { repo: _repo, ...data } }) => ({ ...data, transitionsAfter: 0 }),
		event: "loops.halt.opened",
	}),
	actions: {
		acknowledge: action<HaltData, z.output<typeof None>>({
			from: ["open"],
			to: "acknowledged",
			role: "surface",
			input: None,
			guard: ({ record, actor }) => (actor.isServer || record.data.loopSurfaces.includes(actor.surface) ? null : "only a surface of this loop answers its advice"),
			event: "loops.halt.acknowledged",
		}),
		override: action<HaltData, { reason: string }>({
			from: ["open", "acknowledged"],
			to: "overridden",
			role: "surface",
			input: z.strictObject({ reason: Reason }),
			guard: ({ record, actor }) => (actor.isOperator || !record.data.loopSurfaces.includes(actor.surface) ? null : "a peer or an operator records why the loop continues"),
			data: ({ record, input }) => ({ ...record.data, overrideReason: input.reason }),
			event: "loops.halt.overridden",
		}),
		comply: action<HaltData, z.output<typeof None>>({
			from: ["open", "acknowledged"],
			to: "complied",
			role: "server",
			input: None,
			guard: async (context) => {
				if (context.deps.now().getTime() <= graceEnds(context.record.data)) return "the grace period has not passed";
				return (await after(context)) === 0 ? null : "the node entered execution after the advice";
			},
			event: "loops.halt.complied",
		}),
		ignore: action<HaltData, z.output<typeof None>>({
			from: ["open", "acknowledged"],
			to: "ignored",
			role: "server",
			input: None,
			guard: async (context) => (violationOf(context.record.data, await movesOf(context, context.record.data.graphId)) === undefined ? "no execution entry after the grace period" : null),
			data: async (context) => {
				const moves = await movesOf(context, context.record.data.graphId);
				const violation = violationOf(context.record.data, moves);
				return { ...context.record.data, transitionsAfter: entriesAfter(context.record.data, moves).length, ...(violation === undefined ? {} : { transitionEventId: violation.eventId }) };
			},
			event: "loops.halt.ignored",
		}),
	},
	observe: {
		wants: (event) => event.graph_id !== null && (actionOf(event) === HALT_ADVISED_ACTION || (actionOf(event) === "loop.transition" && event.payload["to_state"] === "PHASE_EXECUTING")),
		handle: async (event, context) => {
			if (actionOf(event) === HALT_ADVISED_ACTION) return openAdvice(context, event);
			const move = moveOf(event);
			if (move === null || event.graph_id === null) return;
			await eachRecord<HaltData>(context, HALT, { keyPrefix: `${event.graph_id}|`, state: ["open", "acknowledged"] }, (record) => judge(context, record.key, record.data));
		},
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			// Advices whose observation was lost: creating one again replays.
			const since = new Date(context.deps.now().getTime() - 86_400_000).toISOString();
			for (const event of await ledgerAll(context.deps, { action: HALT_ADVISED_ACTION, since })) await openAdvice(context, event);
			await eachRecord<HaltData>(context, HALT, { state: ["open", "acknowledged"] }, (record) => judge(context, record.key, record.data));
		},
	},
});
