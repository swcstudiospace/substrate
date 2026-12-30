/** CF-LOOPS-09: a worktree checkpoint bound to the loop position it was taken at, so a rollback shows which phases lost their work. */
import { z } from "zod";
import { LOOP_PHASE_SNAPSHOT_ACTION, parseSnapshotNote } from "../../../loop-phase-checkpoint.ts";
import { SESSION_CHECKPOINT_ACTION, SESSION_ROLLBACK_ACTION } from "../../../session-events.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { LoopWorktreeBinding } from "../../catalogue/loops.ts";
import { action, creation, feature, type FeatureRecord, type ServerContext, writerOf } from "../../engine/types.ts";
import { MANIFEST, type ManifestData } from "./checkpoint.ts";
import { actionOf, eachRecord, GraphId, graphRefusal, ledgerAll, movesOf, NodeId, None, Reason, recordsOf, RepoInput, sha } from "./shared.ts";

export const BINDING = "CF-LOOPS-09";

export type BindingData = LoopWorktreeBinding & {
	readonly movedNodes?: readonly string[];
	/** The loop's sequence when the rollback was taken into account. */
	readonly divergedAtSeq?: number;
	readonly rulings?: readonly { nodeId: string; by: string; reason: string }[];
	readonly abandonReason?: string;
};

const bound = z.strictObject({ sessionId: z.string().min(1).max(200), checkpointId: z.string().regex(/^ckpt_[0-9a-z]{26}$/), graphId: GraphId, repo: RepoInput });
const keyOf = (input: { sessionId: string; checkpointId: string; graphId: string }): string => `${input.checkpointId}|${sha(input.sessionId, input.graphId)}`;

const noteOf = async (context: ServerContext, data: Pick<LoopWorktreeBinding, "sessionId" | "checkpointId">, owner: string, name: string, field: string): Promise<SubstrateEvent | undefined> =>
	(await ledgerAll(context.deps, { session_id: data.sessionId })).find((event) => actionOf(event) === name && event.payload[field] === data.checkpointId && writerOf(event) === owner);

/** The sequence of the newest snapshot the server holds for the graph, or null. */
async function snapshotSeq(context: ServerContext, graphId: string): Promise<{ seq: number; eventId: string } | null> {
	const manifests = await recordsOf<ManifestData>(context, MANIFEST, { keyPrefix: `${graphId}|`, state: "complete" });
	const manifest = manifests.reduce<FeatureRecord<ManifestData> | undefined>((best, next) => (best === undefined || next.data.throughSeq > best.data.throughSeq ? next : best), undefined);
	let best = manifest === undefined ? null : { seq: manifest.data.throughSeq, eventId: manifest.data.segments[0]?.eventId ?? manifest.key };
	for (const event of await ledgerAll(context.deps, { action: LOOP_PHASE_SNAPSHOT_ACTION })) {
		if (writerOf(event) !== "server") continue;
		const parsed = parseSnapshotNote(event.payload, graphId);
		if (parsed === null) continue;
		if (best === null || parsed.cursor > best.seq) best = { seq: parsed.cursor, eventId: event.id };
		break;
	}
	return best;
}

/** Each node moved past the bound sequence, with the highest sequence it reached. */
async function movedPast(context: ServerContext, data: BindingData): Promise<Map<string, number>> {
	const moved = new Map<string, number>();
	for (const move of await movesOf(context, data.graphId)) if (move.seq > data.throughSeq) moved.set(move.nodeId, Math.max(move.seq, moved.get(move.nodeId) ?? 0));
	return moved;
}

/** Nodes moved past the bound sequence with neither a transition recorded since the rollback nor a ruling. */
async function unreconciled(context: ServerContext, data: BindingData, rulings: BindingData["rulings"]): Promise<string[]> {
	const latest = await movedPast(context, data);
	const ruled = new Set((rulings ?? []).map((ruling) => ruling.nodeId));
	return (data.movedNodes ?? []).filter((node) => !ruled.has(node) && (latest.get(node) ?? 0) <= (data.divergedAtSeq ?? 0));
}

const rolledBack = (context: ServerContext, record: FeatureRecord<BindingData>) => noteOf(context, record.data, record.owner, SESSION_ROLLBACK_ACTION, "to_ckpt_id");

/** Why a bound record may be released without a rollback: the session closed, or the checkpoint is gone. */
async function releasable(context: ServerContext, record: FeatureRecord<BindingData>): Promise<string | null> {
	if ((await rolledBack(context, record)) !== undefined) return "the checkpoint was rolled back to";
	const events = await ledgerAll(context.deps, { session_id: record.data.sessionId });
	// Only the binding's owner or the server ends its session: anyone may name a session id.
	if (events.some((event) => event.kind === "session.end" && (writerOf(event) === record.owner || writerOf(event) === "server"))) return null;
	const kept = events.some((event) => actionOf(event) === SESSION_CHECKPOINT_ACTION && event.payload["ckpt_id"] === record.data.checkpointId);
	return kept ? "the session is open and the checkpoint is kept" : null;
}

async function follow(context: ServerContext, record: FeatureRecord<BindingData>): Promise<void> {
	if (record.state === "diverged") {
		await context.features.act(BINDING, record.key, "reconcile", {});
		return;
	}
	const moved = await context.features.act(BINDING, record.key, "diverge", {});
	if (!moved.ok) await context.features.act(BINDING, record.key, "release", {});
}

const rulingsInput = z.strictObject({ rulings: z.array(z.strictObject({ nodeId: NodeId, reason: Reason })).max(500).default([]) });

export const bindingModule = feature<BindingData>({
	id: BINDING,
	create: creation<BindingData, z.output<typeof bound>>({
		role: "surface",
		input: bound,
		key: keyOf,
		repo: (input) => input.repo,
		guard: async ({ input, actor, ...context }) => {
			const refused = await graphRefusal(context, input.graphId, input.repo);
			if (refused !== null) return refused;
			if ((await noteOf(context, input, actor.surface, SESSION_CHECKPOINT_ACTION, "ckpt_id")) === undefined) return "your surface recorded no such checkpoint for this session";
			return (await snapshotSeq(context, input.graphId)) === null ? "the graph has no snapshot to bind to" : null;
		},
		data: async ({ input: { repo: _repo, ...input }, ...context }) => {
			const snapshot = await snapshotSeq(context, input.graphId);
			if (snapshot === null) throw new Error("the graph has no snapshot");
			return { ...input, snapshotEventId: snapshot.eventId, throughSeq: snapshot.seq };
		},
		event: "loops.binding.bound",
	}),
	actions: {
		diverge: action<BindingData, z.output<typeof None>>({
			from: ["bound"],
			to: "diverged",
			role: "server",
			input: None,
			guard: async (context) => {
				if ((await rolledBack(context, context.record)) === undefined) return "no rollback to the checkpoint is recorded";
				return (await movedPast(context, context.record.data)).size > 0 ? null : "the loop has no transition past the bound sequence";
			},
			data: async (context) => {
				const moved = await movedPast(context, context.record.data);
				return { ...context.record.data, movedNodes: [...moved.keys()].sort(), divergedAtSeq: Math.max(...moved.values()) };
			},
			event: "loops.binding.diverged",
		}),
		release: action<BindingData, z.output<typeof None>>({
			from: ["bound"],
			to: "released",
			role: "server",
			input: None,
			guard: (context) => releasable(context, context.record),
			event: "loops.binding.released",
		}),
		abandon: action<BindingData, { reason: string }>({
			from: ["diverged"],
			to: "released",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			data: ({ record, input }) => ({ ...record.data, abandonReason: input.reason }),
			event: "loops.binding.released",
		}),
		reconcile: action<BindingData, z.output<typeof rulingsInput>>({
			from: ["diverged"],
			to: "reconciled",
			role: "surface",
			input: rulingsInput,
			guard: async (context) => {
				const { actor, record, input } = context;
				if (input.rulings.length > 0 && !actor.isOperator && actor.surface === record.owner) return "a peer or an operator rules on divergence";
				const open = await unreconciled(context, record.data, input.rulings.map((ruling) => ({ ...ruling, by: actor.surface })));
				return open.length === 0 ? null : `unreconciled nodes: ${open.slice(0, 20).join(", ")}`;
			},
			data: ({ record, input, actor }) => ({ ...record.data, rulings: input.rulings.map((ruling) => ({ ...ruling, by: actor.surface })) }),
			event: "loops.binding.reconciled",
		}),
	},
	observe: {
		wants: (event) => event.session_id !== null && (actionOf(event) === SESSION_ROLLBACK_ACTION || event.kind === "session.end"),
		handle: async (event, context) => {
			const target = event.payload["to_ckpt_id"];
			await eachRecord<BindingData>(context, BINDING, { state: "bound", ...(typeof target === "string" ? { keyPrefix: `${target}|` } : {}) }, async (record) => {
				if (record.data.sessionId === event.session_id) await follow(context, record);
			});
		},
	},
	sweep: {
		everySeconds: 120,
		run: (context) => eachRecord<BindingData>(context, BINDING, { state: ["bound", "diverged"] }, (record) => follow(context, record)),
	},
});
