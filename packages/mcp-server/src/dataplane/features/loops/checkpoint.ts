/** CF-LOOPS-08: the checkpoint of a wide loop as server-written segment notes under one manifest. */
import { z } from "zod";
import { resumeFrom } from "../../../loop-phase-checkpoint.ts";
import { type NodeState, stateAsOf, stampedTransitions } from "../../../loop-state-as-of.ts";
import type { LoopCheckpointManifest } from "../../catalogue/loops.ts";
import { action, creation, feature, type FeatureRecord, type ServerContext, walkLedger, writerOf } from "../../engine/types.ts";
import { rulingsFor } from "./integrity.ts";
import { actionOf, eachRecord, FOLD_MAX, GraphId, graphOf, ledgerAll, None, recordsOf, RepoInput, sha } from "./shared.ts";

export const MANIFEST = "CF-LOOPS-08";
export const SEGMENT_ACTION = "loops.checkpoint.segment";
/** A graph wider than this gets no single phase snapshot. */
export const WIDE_NODES = 150;
/** Serialised size of one segment's nodes, below the ledger's payload cap. */
const SEGMENT_CHARS = 12_000;
/** How far before its manifest's creation a segment note may be timed: the clock difference between instances. */
const SKEW_MS = 3_600_000;

export type ManifestData = LoopCheckpointManifest & { readonly missing?: number };

const sessionOf = (graphId: string): string => `loop-checkpoint:${graphId}`;
const keyOf = (graphId: string, throughSeq: number): string => `${graphId}|${String(throughSeq).padStart(12, "0")}`;

async function transitionsOf(context: ServerContext, graphId: string) {
	const events = await ledgerAll(context.deps, { graph_id: graphId, action: "loop.transition" });
	return stampedTransitions(events.reverse().map((event) => ({ ...event, ts: Date.parse(event.ts) })), null).events;
}

function split(nodes: readonly NodeState[]): NodeState[][] {
	const segments: NodeState[][] = [];
	let size = 0;
	for (const node of nodes) {
		const chars = JSON.stringify(node).length + 1;
		let last = segments.at(-1);
		if (last === undefined || size + chars > SEGMENT_CHARS) {
			last = [];
			segments.push(last);
			size = 0;
		}
		last.push(node);
		size += chars;
	}
	return segments;
}

/**
 * The server's notes of one manifest's segments, keyed by `throughSeq:index`. Only notes as new as the manifest are read,
 * newest first and no further than the last segment wanted, so the graph's older checkpoints are not reloaded.
 */
async function segmentNotes(context: ServerContext, record: Pick<FeatureRecord<ManifestData>, "data" | "createdAt">): Promise<Map<string, { eventId: string; nodes: NodeState[] }>> {
	const { graphId, throughSeq, segments } = record.data;
	const notes = new Map<string, { eventId: string; nodes: NodeState[] }>();
	const since = new Date(Date.parse(record.createdAt) - SKEW_MS).toISOString();
	for await (const event of walkLedger(context.deps, { session_id: sessionOf(graphId), since }, FOLD_MAX)) {
		const { through_seq, index, nodes } = event.payload;
		if (through_seq !== throughSeq || writerOf(event) !== "server" || actionOf(event) !== SEGMENT_ACTION || !Array.isArray(nodes)) continue;
		const key = `${throughSeq}:${String(index)}`;
		// Newest first: the newest note of a segment is the one that stands.
		if (!notes.has(key)) notes.set(key, { eventId: event.id, nodes: nodes as NodeState[] });
		if (notes.size >= segments.length) break;
	}
	return notes;
}

type Check = { readonly ok: true; readonly nodes: NodeState[]; readonly eventIds: string[] } | { readonly ok: false; readonly missing: number; readonly altered: number };

function verify(data: ManifestData, notes: ReadonlyMap<string, { eventId: string; nodes: NodeState[] }>): Check {
	const nodes: NodeState[] = [];
	const eventIds: string[] = [];
	let missing = 0;
	let altered = 0;
	for (const segment of data.segments) {
		const note = notes.get(`${data.throughSeq}:${segment.index}`);
		if (note === undefined) missing += 1;
		else if (sha(note.nodes) !== segment.digest) altered += 1;
		else {
			eventIds.push(note.eventId);
			nodes.push(...note.nodes);
		}
	}
	return missing === 0 && altered === 0 ? { ok: true, nodes, eventIds } : { ok: false, missing, altered };
}

/** Writes the segments a manifest still lacks and completes it. The nodes are folded again at its sequence, so a retry writes the same notes. */
async function finish(context: ServerContext, record: FeatureRecord<ManifestData>): Promise<void> {
	const { graphId, throughSeq } = record.data;
	const notes = await segmentNotes(context, record);
	const segments = split(stateAsOf(await transitionsOf(context, graphId), { basis: "seq", value: throughSeq }).nodes);
	for (const [index, nodes] of segments.entries()) {
		if (notes.has(`${throughSeq}:${index}`)) continue;
		const written = await context.deps.substrate.emit(
			{ surface: "substrate", kind: "note", summary: `loop checkpoint segment ${index + 1} of ${segments.length}`, session_id: sessionOf(graphId), idempotency_key: `lckpt:${sha(graphId, throughSeq, index).slice(0, 40)}`, payload: { action: SEGMENT_ACTION, through_seq: throughSeq, index, nodes } },
			{ writer: "server" },
		);
		if (!written.stored) throw new Error("a checkpoint segment could not be stored");
	}
	const check = verify(record.data, await segmentNotes(context, record));
	if (check.ok) await context.features.act(MANIFEST, record.key, "complete", {});
	else if (check.altered > 0) await context.features.act(MANIFEST, record.key, "corrupt", {});
}

/** Checkpoints a graph at its newest transition. Idempotent per sequence. */
export async function checkpointLoop(context: ServerContext, graphId: string): Promise<void> {
	const state = stateAsOf(await transitionsOf(context, graphId), { basis: "seq", value: Number.MAX_SAFE_INTEGER });
	if (state.through_seq === null) return;
	const graph = await graphOf(context, graphId);
	const segments = split(state.nodes).map((nodes, index) => ({ index, eventId: "", digest: sha(nodes), nodes: nodes.length }));
	const made = await context.features.create<ManifestData>(MANIFEST, { graphId, repo: graph?.repo ?? null, throughSeq: state.through_seq, segments, nodeCount: state.nodes.length });
	if (made.ok && made.record.state === "writing") await finish(context, made.record);
}

export interface Resume {
	readonly nodes: NodeState[];
	readonly through_seq: number | null;
	/** False when no complete checkpoint exists or a transition number is missing and nobody ruled on it. */
	readonly complete: boolean;
	readonly manifest: string | null;
	readonly ruled: { seq: number; kind: string; ruling: string }[];
}

/** The newest complete manifest that still verifies, plus the transitions after it, with sequence rulings honoured. */
export async function resumeLoop(context: ServerContext, graphId: string): Promise<Resume> {
	const manifests = (await recordsOf<ManifestData>(context, MANIFEST, { keyPrefix: `${graphId}|`, state: "complete" })).sort((a, b) => b.data.throughSeq - a.data.throughSeq);
	const rulings = await rulingsFor(context, graphId);
	const lost = new Set(rulings.filter((ruling) => ruling.kind === "gap").map((ruling) => ruling.seq));
	const winners = new Map(rulings.filter((ruling) => ruling.ruledEventId !== undefined).map((ruling) => [ruling.seq, ruling.ruledEventId]));
	const events = await ledgerAll(context.deps, { graph_id: graphId, action: "loop.transition" });
	const kept = events.reverse().filter((event) => {
		const seq = event.payload["seq"];
		const winner = typeof seq === "number" ? winners.get(seq) : undefined;
		return winner === undefined || winner === event.id;
	});
	const tail = stampedTransitions(kept.map((event) => ({ ...event, ts: Date.parse(event.ts) })), null).events;
	const ruled = rulings.map((ruling) => ({ seq: ruling.seq, kind: ruling.kind, ruling: ruling.ruling }));
	for (const manifest of manifests) {
		const check = verify(manifest.data, await segmentNotes(context, manifest));
		if (!check.ok) {
			await context.features.act(MANIFEST, manifest.key, "corrupt", {});
			continue;
		}
		// A transition numbered at or below the checkpoint can land after it was taken: the ledger is then the truth up to that number.
		const folded = stateAsOf(tail, { basis: "seq", value: manifest.data.throughSeq }).nodes;
		const nodes = sha(folded) === sha(check.nodes) ? check.nodes : folded;
		const snapshot = { state: Object.fromEntries(nodes.map((node) => [node.node_id, node.state ?? ""])), phases: Object.fromEntries(nodes.flatMap((node) => (node.phase === null ? [] : [[node.node_id, node.phase] as const]))), cursor: manifest.data.throughSeq, captured_at: manifest.createdAt };
		const resumed = resumeFrom(snapshot, tail);
		return { nodes: resumed.nodes, through_seq: resumed.through_seq, complete: resumed.gap_seqs.every((seq) => lost.has(seq)), manifest: manifest.key, ruled };
	}
	const folded = stateAsOf(tail, { basis: "seq", value: Number.MAX_SAFE_INTEGER });
	return { nodes: folded.nodes, through_seq: folded.through_seq, complete: false, manifest: null, ruled };
}

const planned = z.strictObject({
	graphId: GraphId,
	repo: RepoInput,
	throughSeq: z.number().int().min(0),
	segments: z.array(z.strictObject({ index: z.number().int(), eventId: z.string().max(200), digest: z.string().length(64), nodes: z.number().int() })).max(2000),
	nodeCount: z.number().int(),
});

const higherComplete = async (context: ServerContext, data: ManifestData): Promise<boolean> =>
	(await recordsOf<ManifestData>(context, MANIFEST, { keyPrefix: `${data.graphId}|`, state: "complete" })).some((other) => other.data.throughSeq > data.throughSeq);

async function supersedeOlder(context: ServerContext, graphId: string): Promise<void> {
	for (const record of await recordsOf<ManifestData>(context, MANIFEST, { keyPrefix: `${graphId}|`, state: ["complete", "corrupt"] })) await context.features.act(MANIFEST, record.key, "supersede", {});
}

export const manifestModule = feature<ManifestData>({
	id: MANIFEST,
	read: "surface",
	create: creation<ManifestData, z.output<typeof planned>>({
		role: "server",
		input: planned,
		key: (input) => keyOf(input.graphId, input.throughSeq),
		repo: (input) => input.repo,
		data: ({ input: { repo: _repo, ...data } }) => data,
	}),
	actions: {
		complete: action<ManifestData, z.output<typeof None>>({
			from: ["writing"],
			to: "complete",
			role: "server",
			input: None,
			guard: async (context) => (verify(context.record.data, await segmentNotes(context, context.record)).ok ? null : "a segment note is missing or does not match"),
			data: async (context) => {
				const check = verify(context.record.data, await segmentNotes(context, context.record));
				if (!check.ok) return context.record.data;
				return { ...context.record.data, segments: context.record.data.segments.map((segment, index) => ({ ...segment, eventId: check.eventIds[index] ?? "" })) };
			},
			effect: (context) => supersedeOlder(context, context.record.data.graphId),
			event: "loops.checkpoint.completed",
		}),
		corrupt: action<ManifestData, z.output<typeof None>>({
			from: ["writing", "complete"],
			to: "corrupt",
			role: "server",
			input: None,
			guard: async (context) => {
				const check = verify(context.record.data, await segmentNotes(context, context.record));
				if (check.ok) return "every segment matches";
				// While writing, a missing segment is only not written yet.
				return context.record.state === "writing" && check.altered === 0 ? "no segment digest mismatches" : null;
			},
			event: "loops.checkpoint.corrupt",
		}),
		supersede: action<ManifestData, z.output<typeof None>>({
			from: ["complete", "corrupt"],
			to: "superseded",
			role: "server",
			input: None,
			guard: async (context) => ((await higherComplete(context, context.record.data)) ? null : "no later manifest completed"),
			event: "loops.checkpoint.superseded",
		}),
	},
	observe: {
		wants: (event) => event.graph_id !== null && actionOf(event) === "loop.transition",
		handle: async (event, context) => {
			if (event.graph_id === null) return;
			const graph = await graphOf(context, event.graph_id);
			if (graph !== null && graph.nodes.length > WIDE_NODES) await checkpointLoop(context, event.graph_id);
		},
	},
	sweep: {
		everySeconds: 60,
		run: (context) => eachRecord<ManifestData>(context, MANIFEST, { state: "writing" }, (record) => finish(context, record)),
	},
});
