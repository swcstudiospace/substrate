/** CF-LOOPS-10 and 11: transitions written by someone who did not hold the node, and transition numbers that are missing or used twice. */
import { z } from "zod";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import type { LoopForeignTransition, LoopSeqAnomaly } from "../../catalogue/loops.ts";
import { action, creation, feature, type FeatureRecord, type ServerContext, writerOf } from "../../engine/types.ts";
import { actionOf, eachRecord, GraphId, graphOf, ledgerAll, type Move, moveOf, movesOf, NodeId, None, Reason, recordsOf, RepoInput, sha, SurfaceName, TAKES } from "./shared.ts";

export const FOREIGN = "CF-LOOPS-10";
export const ANOMALY = "CF-LOOPS-11";
const DROPS = new Set(["released", "forced", "revoked", "expired"]);
/** The most dead letters one listing returns. */
const DEAD_LETTERS_MAX = 500;

/* CF-LOOPS-10 */

interface Holder {
	readonly surface: Surface;
	readonly sessionId: string | null;
	readonly epoch: number;
}

const before = (a: SubstrateEvent, b: { ts: string; eventId: string }): boolean => Date.parse(a.ts) < Date.parse(b.ts) || (a.ts === b.ts && a.id < b.eventId);

/** Who held the node at the transition, from the server's claim and release events in ledger order; null when nobody did. Throws when the ledger does not answer. */
async function holderAt(context: ServerContext, graphId: string, move: Move): Promise<Holder | null> {
	const history = await ledgerAll(context.deps, { graph_id: graphId, node_id: move.nodeId, until: move.ts });
	for (const event of history) {
		const action = actionOf(event);
		const epoch = event.payload["lease_epoch"];
		if (writerOf(event) !== "server" || action === null || typeof epoch !== "number" || !before(event, move)) continue;
		// Newest first: the first claim or release decides.
		if (TAKES.has(action)) return { surface: event.surface, sessionId: event.session_id, epoch };
		if (DROPS.has(action)) return null;
	}
	return null;
}

const writerName = (move: Move): Surface => (move.writer === null || move.writer === "server" ? move.surface : move.writer);
const isForeign = (holder: Holder, move: Move): boolean => writerName(move) !== holder.surface || (move.sessionId !== null && holder.sessionId !== null && move.sessionId !== holder.sessionId);

export type ForeignData = LoopForeignTransition & { readonly leftState: string; readonly seq: number; readonly correctedBy?: string; readonly reason?: string };

const sighting = z.strictObject({
	graphId: GraphId,
	repo: RepoInput,
	nodeId: NodeId,
	eventId: z.string().max(200),
	writer: SurfaceName,
	writerSession: z.string().max(200).nullable(),
	holder: SurfaceName,
	holderSession: z.string().max(200).nullable(),
	leaseEpoch: z.number().int(),
	leftState: z.string().max(100),
	seq: z.number().int(),
});

async function detect(context: ServerContext, event: SubstrateEvent): Promise<void> {
	const move = moveOf(event);
	const graphId = event.graph_id;
	if (move === null || graphId === null || move.writer === "server") return;
	const holder = await holderAt(context, graphId, move);
	if (holder === null || !isForeign(holder, move)) return;
	const graph = await graphOf(context, graphId);
	await context.features.create(FOREIGN, { graphId, repo: graph?.repo ?? null, nodeId: move.nodeId, eventId: event.id, writer: writerName(move), writerSession: move.sessionId, holder: holder.surface, holderSession: holder.sessionId, leaseEpoch: holder.epoch, leftState: move.to, seq: move.seq });
}

const correction = async (context: ServerContext, data: ForeignData): Promise<Move | undefined> =>
	(await movesOf(context, data.graphId)).find((move) => move.nodeId === data.nodeId && move.seq > data.seq && move.from === data.leftState && writerName(move) === data.holder);

const ruling = (to: "accepted" | "disowned") =>
	action<ForeignData, { reason: string }>({
		from: ["detected"],
		to,
		role: "surface",
		input: z.strictObject({ reason: Reason }),
		guard: ({ record, actor }) => {
			if (actor.isOperator) return null;
			if (actor.surface === record.data.writer) return "the writer of the step cannot rule on it";
			return actor.surface === record.data.holder ? null : "only the holder at that time, or an operator, rules";
		},
		data: ({ record, input, actor }) => ({ ...record.data, ruling: `${to} by ${actor.surface}`, reason: input.reason }),
		event: `loops.foreign_write.${to}`,
	});

export const foreignModule = feature<ForeignData>({
	id: FOREIGN,
	read: "surface",
	create: creation<ForeignData, z.output<typeof sighting>>({
		role: "server",
		input: sighting,
		key: (input) => `${input.graphId}|${sha(input.eventId)}`,
		repo: (input) => input.repo,
		data: ({ input: { repo: _repo, ...data } }) => data,
		event: "loops.foreign_write.detected",
	}),
	actions: {
		accept: ruling("accepted"),
		disown: ruling("disowned"),
		correct: action<ForeignData, z.output<typeof None>>({
			from: ["disowned"],
			to: "corrected",
			role: "server",
			input: None,
			guard: async (context) => ((await correction(context, context.record.data)) === undefined ? "the holder has not moved the node on" : null),
			data: async (context) => {
				const move = await correction(context, context.record.data);
				return { ...context.record.data, ...(move === undefined ? {} : { correctedBy: move.eventId }) };
			},
			event: "loops.foreign_write.corrected",
		}),
	},
	observe: {
		wants: (event) => event.graph_id !== null && actionOf(event) === "loop.transition",
		handle: async (event, context) => {
			await detect(context, event);
			await eachRecord<ForeignData>(context, FOREIGN, { keyPrefix: `${event.graph_id}|`, state: "disowned" }, async (record) => {
				await context.features.act(FOREIGN, record.key, "correct", {});
			});
		},
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			// The queue of transitions whose history could not be read: detection is idempotent per event.
			const since = new Date(context.deps.now().getTime() - 86_400_000).toISOString();
			for (const event of await ledgerAll(context.deps, { action: "loop.transition", since })) await detect(context, event);
			await eachRecord<ForeignData>(context, FOREIGN, { state: "disowned" }, async (record) => {
				await context.features.act(FOREIGN, record.key, "correct", {});
			});
		},
	},
});

/* CF-LOOPS-11 */

export type AnomalyData = LoopSeqAnomaly & { readonly emitters: readonly Surface[]; readonly reason?: string };

const GAPS_MAX = 100;

interface Found {
	readonly seq: number;
	readonly kind: "gap" | "collision";
	readonly eventIds: string[];
	readonly emitters: Surface[];
}

function anomaliesIn(moves: readonly Move[]): { found: Found[]; present: Set<number> } {
	const bySeq = new Map<number, Move[]>();
	for (const move of moves) {
		const same = bySeq.get(move.seq);
		if (same === undefined) bySeq.set(move.seq, [move]);
		else same.push(move);
	}
	const found: Found[] = [];
	const seqs = [...bySeq.keys()].sort((a, b) => a - b);
	for (const seq of seqs) {
		const same = bySeq.get(seq) ?? [];
		if (same.length > 1) found.push({ seq, kind: "collision", eventIds: same.map((move) => move.eventId).sort(), emitters: [...new Set(same.map(writerName))] });
	}
	let gaps = 0;
	for (let index = 1; index < seqs.length && gaps < GAPS_MAX; index += 1) {
		for (let seq = (seqs[index - 1] as number) + 1; seq < (seqs[index] as number) && gaps < GAPS_MAX; seq += 1, gaps += 1) found.push({ seq, kind: "gap", eventIds: [], emitters: [] });
	}
	return { found, present: new Set(seqs) };
}

/** Opens the graph's anomalies and fills the gaps whose number has arrived. */
export async function scanSequence(context: ServerContext, graphId: string): Promise<void> {
	const { found, present } = anomaliesIn(await movesOf(context, graphId));
	const graph = await graphOf(context, graphId);
	for (const entry of found) await context.features.create(ANOMALY, { graphId, repo: graph?.repo ?? null, ...entry, eventIds: entry.eventIds.slice(0, 50), emitters: entry.emitters.slice(0, 50) });
	for (const record of await recordsOf<AnomalyData>(context, ANOMALY, { keyPrefix: `${graphId}|`, state: ["open", "ruled_lost"] })) {
		if (record.data.kind === "gap" && present.has(record.data.seq)) await context.features.act(ANOMALY, record.key, "fill", {});
	}
}

export interface Ruling {
	readonly seq: number;
	readonly kind: "gap" | "collision";
	readonly ruling: string;
	readonly ruledEventId?: string;
}

/** What replay and resume honour, and label the result with. */
export async function rulingsFor(context: ServerContext, graphId: string): Promise<Ruling[]> {
	const ruled = await recordsOf<AnomalyData>(context, ANOMALY, { keyPrefix: `${graphId}|`, state: ["ruled_lost", "ruled_winner"] });
	return ruled.map(({ data }) => ({ seq: data.seq, kind: data.kind, ruling: data.ruling ?? "", ...(data.ruledEventId === undefined ? {} : { ruledEventId: data.ruledEventId }) })).sort((a, b) => a.seq - b.seq);
}

const arrived = async (context: ServerContext, data: AnomalyData): Promise<boolean> => (await movesOf(context, data.graphId)).some((move) => move.seq === data.seq);

/** Why the dead-letter store does not allow ruling this transition number lost, or null. A store too large to search whole proves nothing. */
function deadLetterRefusal(context: ServerContext, data: AnomalyData): string | null {
	const { dead_letters, count } = context.deps.substrate.listDeadLetters({ limit: DEAD_LETTERS_MAX });
	if (dead_letters.some((letter) => letter.event.graph_id === data.graphId && letter.event.payload["seq"] === data.seq)) return "the dead-letter store holds the event: redrive it";
	return count > dead_letters.length ? `the dead-letter store holds ${count} entries, more than can be searched: redrive or discard some first` : null;
}

const anomaly = z.strictObject({ graphId: GraphId, repo: RepoInput, seq: z.number().int(), kind: z.enum(["gap", "collision"]), eventIds: z.array(z.string().max(200)).max(50), emitters: z.array(SurfaceName).max(50) });

export const anomalyModule = feature<AnomalyData>({
	id: ANOMALY,
	read: "surface",
	create: creation<AnomalyData, z.output<typeof anomaly>>({
		role: "server",
		input: anomaly,
		key: (input) => `${input.graphId}|${input.seq}|${input.kind}`,
		repo: (input) => input.repo,
		data: ({ input: { repo: _repo, ...data } }) => data,
		event: "loops.sequence.opened",
	}),
	actions: {
		fill: action<AnomalyData, z.output<typeof None>>({
			from: ["open", "ruled_lost"],
			to: "filled",
			role: "server",
			input: None,
			guard: async (context) => (context.record.data.kind === "gap" && (await arrived(context, context.record.data)) ? null : "the missing sequence has not been observed"),
			event: "loops.sequence.filled",
		}),
		ruleLost: action<AnomalyData, { reason: string }>({
			from: ["open"],
			to: "ruled_lost",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			guard: async (context) => {
				if (context.record.data.kind !== "gap") return "only a gap is ruled lost";
				const parked = deadLetterRefusal(context, context.record.data);
				if (parked !== null) return parked;
				return (await arrived(context, context.record.data)) ? "the missing sequence has arrived" : null;
			},
			data: ({ record, input, actor }) => ({ ...record.data, ruling: `lost, ruled by ${actor.surface}`, reason: input.reason }),
			// The event may have arrived between the guard and the move.
			effect: async (context) => {
				await context.features.act(ANOMALY, context.moved.key, "fill", {});
			},
			event: "loops.sequence.ruled_lost",
		}),
		ruleWinner: action<AnomalyData, { eventId: string }>({
			from: ["open"],
			to: "ruled_winner",
			role: "surface",
			input: z.strictObject({ eventId: z.string().min(1).max(200) }),
			guard: ({ record, actor, input }) => {
				if (record.data.kind !== "collision") return "only a collision has a winner";
				if (!actor.isOperator && record.data.emitters.includes(actor.surface)) return "an emitter of the collision may not rule alone";
				return record.data.eventIds.includes(input.eventId) ? null : "not one of the colliding events";
			},
			data: ({ record, input, actor }) => ({ ...record.data, ruledEventId: input.eventId, ruling: `winner picked by ${actor.surface}` }),
			event: "loops.sequence.ruled_winner",
		}),
	},
	observe: {
		wants: (event) => event.graph_id !== null && actionOf(event) === "loop.transition",
		handle: async (event, context) => {
			if (event.graph_id !== null) await scanSequence(context, event.graph_id);
		},
	},
	sweep: {
		everySeconds: 120,
		run: async (context) => {
			const graphs = new Set<string>();
			await eachRecord<AnomalyData>(context, ANOMALY, { state: ["open", "ruled_lost"] }, async (record: FeatureRecord<AnomalyData>) => {
				graphs.add(record.data.graphId);
			});
			for (const graphId of graphs) await scanSequence(context, graphId);
		},
	},
});
