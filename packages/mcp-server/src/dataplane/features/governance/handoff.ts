/** CF-GOVERNANCE-09 handoff Definition of Done carry-through and CF-GOVERNANCE-10 stranded handoff recovery. */
import { z } from "zod";
import type { GovernanceDodLineVerdict, GovernanceDodObligation, GovernanceHandoffReissue, GovernanceStrandedHandoff } from "../../catalogue/governance.ts";
import { signHandoff, type HandoffPacket, type HandoffSignature } from "../../../handoff.ts";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { action, creation, feature, writerOf, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { attempt, events, holds, Id, isTerminal, nodeOf, parties, Reason, records, stash } from "./common.ts";

const DOD = "CF-GOVERNANCE-09";
const STRANDED = "CF-GOVERNANCE-10";
export const DOD_JUDGEMENT_ACTION = "governance.handoff_dod.judge";

export interface DodData extends GovernanceDodObligation {
	readonly sender: Surface;
	readonly dod: readonly string[];
	readonly signedAt: string;
	readonly verdicts: readonly GovernanceDodLineVerdict[];
}
export interface StrandedData extends GovernanceStrandedHandoff, Partial<Omit<GovernanceHandoffReissue, "originalHandoffId">> {
	readonly graphId: string;
	readonly nodeId: string;
	readonly lastError: string | null;
}

interface Packet {
	readonly event: SubstrateEvent;
	readonly packet: HandoffPacket;
}
function packetOf(event: SubstrateEvent): Packet | null {
	const packet = event.payload["handoff"] as HandoffPacket | undefined;
	if (event.kind !== "handoff" || typeof packet?.handoff_id !== "string" || typeof packet.from?.surface !== "string" || typeof packet.to?.surface !== "string" || !Array.isArray(packet.dod)) return null;
	return { event, packet };
}
async function packets(context: ServerContext, graphId?: string): Promise<Packet[]> {
	return (await events(context, { kind: "handoff", ...(graphId === undefined ? {} : { graph_id: graphId }) })).flatMap((event) => packetOf(event) ?? []);
}
const verified = (context: ServerContext, packet: HandoffPacket) => context.deps.substrate.verifyHandoffPacket(packet);

const Judgement = z.strictObject({ line: z.string().min(1).max(400), status: z.enum(["evidenced", "waived"]), evidenceEventIds: z.array(Id).max(16).default([]) });
type Judgement = z.infer<typeof Judgement>;
const Judge = z.strictObject({ lines: z.array(Judgement).max(24).default([]) });
type Judge = z.infer<typeof Judge>;

/** Lines judged by anyone but the receiver, with evidence the ledger can read: from `given` and from stamped judgement notes. */
async function judge(context: ServerContext, data: DodData, given: readonly Judgement[], by: Surface | null): Promise<GovernanceDodLineVerdict[]> {
	const notes = await events(context, { action: DOD_JUDGEMENT_ACTION, graph_id: data.graphId });
	const offered: { judgement: Judgement; by: Surface }[] = by === null ? [] : given.map((judgement) => ({ judgement, by }));
	for (const note of notes) {
		const writer = writerOf(note);
		const parsed = Judgement.safeParse({ line: note.payload["line"], status: note.payload["status"], evidenceEventIds: note.payload["evidenceEventIds"] });
		if (writer !== null && writer !== "server" && parsed.success && note.payload["handoff_id"] === data.handoffId) offered.push({ judgement: parsed.data, by: writer });
	}
	const known = new Set((await events(context, { graph_id: data.graphId })).map((event) => event.id));
	return data.dod.map((line) => {
		const found = offered.find(
			(item) => item.by !== data.receiver && item.judgement.line === line && (item.judgement.status === "waived" || (item.judgement.evidenceEventIds.length > 0 && item.judgement.evidenceEventIds.every((id) => known.has(id)))),
		);
		return found === undefined ? { line, status: "unmet", evidenceEventIds: [], judgedBy: null } : { line, status: found.judgement.status, evidenceEventIds: found.judgement.evidenceEventIds, judgedBy: found.by };
	});
}

const DodInput = z.strictObject({ graphId: Id, nodeId: Id, handoffId: Id });
type DodInput = z.infer<typeof DodInput>;
const Waive = z.strictObject({ reason: Reason.optional() });
type Waive = z.infer<typeof Waive>;
const none = z.strictObject({});
const judged = stash<GovernanceDodLineVerdict[]>();

const evidence = (from: "accepted" | "breached") =>
	action<DodData, Judge>({
		from: [from],
		to: "evidenced",
		role: "surface",
		input: Judge,
		async guard(context) {
			const { record, actor, input } = context;
			if (actor.surface === record.data.receiver) return "the receiver never judges its own line";
			const verdicts = await judge(context, record.data, input.lines, actor.isServer ? null : actor.surface);
			const unmet = verdicts.filter((verdict) => verdict.status === "unmet").map((verdict) => verdict.line);
			return unmet.length === 0 ? judged.put(context, verdicts) : `unmet: ${unmet.join("; ")}`;
		},
		data: (context) => ({ ...context.record.data, verdicts: judged.take(context) ?? context.record.data.verdicts }),
		event: "governance.handoff_dod.evidenced",
	});

const dod = feature<DodData>({
	id: DOD,
	read: parties<DodData>((data) => [data.sender, data.receiver]),
	create: creation<DodData, DodInput>({
		role: "server",
		input: DodInput,
		key: (input) => `${input.graphId}|${input.nodeId}|${input.handoffId}`,
		async guard(context) {
			const found = (await packets(context, context.input.graphId)).find((item) => item.packet.handoff_id === context.input.handoffId && item.packet.node_id === context.input.nodeId);
			if (found === undefined) return "no such packet";
			if (!verified(context, found.packet).ok) return "the packet signature does not verify";
			return found.packet.dod.length > 0 ? null : "the packet states no Definition of Done";
		},
		async data(context) {
			const { graphId, nodeId, handoffId } = context.input;
			const found = (await packets(context, graphId)).find((item) => item.packet.handoff_id === handoffId);
			if (found === undefined) throw new Error("the packet cannot be read");
			const { packet } = found;
			return { handoffId, graphId, nodeId, sender: packet.from.surface, receiver: packet.to.surface, packetEventId: found.event.id, dod: packet.dod, signedAt: packet.ts, verdicts: [] };
		},
		async effect(context) {
			await attempt(context, DOD, context.record.key, ["accept"]);
		},
		event: "governance.handoff_dod.opened",
	}),
	actions: {
		accept: action<DodData, Record<string, never>>({
			from: ["pending"],
			to: "accepted",
			role: "surface",
			input: none,
			async guard(context) {
				const { record, actor } = context;
				if (actor.surface === record.data.receiver) return null;
				const node = await nodeOf(context, record.data.graphId, record.data.nodeId);
				return holds(context, node, record.data.receiver as Surface) ? null : "the receiver neither holds the node nor accepted";
			},
		}),
		evidence: evidence("accepted"),
		recover: evidence("breached"),
		breach: action<DodData, Record<string, never>>({
			from: ["accepted"],
			to: "breached",
			role: "server",
			input: none,
			async guard(context) {
				const { data } = context.record;
				if ((await nodeOf(context, data.graphId, data.nodeId))?.state !== "completed") return "the node is not completed";
				const verdicts = await judge(context, data, [], null);
				return verdicts.some((verdict) => verdict.status === "unmet") ? judged.put(context, verdicts) : "every line is judged";
			},
			data: (context) => ({ ...context.record.data, verdicts: judged.take(context) ?? context.record.data.verdicts }),
			event: "governance.handoff_dod.breached",
		}),
		waive: action<DodData, Waive>({
			from: ["pending", "accepted"],
			to: "waived",
			role: "surface",
			input: Waive,
			async guard(context) {
				const { record, actor, input } = context;
				const { data } = record;
				if (record.state === "accepted") {
					if (!actor.isOperator && actor.surface !== data.sender) return "only the sender or an operator waives";
					return input.reason === undefined ? "a waiver needs a reason" : null;
				}
				// The signed packet names its graph; the event's `graph_id` is whatever its emitter said.
				const newer = (await packets(context, data.graphId)).some(
					(item) => item.packet.graph_id === data.graphId && item.packet.node_id === data.nodeId && item.packet.handoff_id !== data.handoffId && item.packet.from.surface === data.sender && item.packet.ts > data.signedAt && verified(context, item.packet).ok,
				);
				return newer ? null : "no newer verified packet replaces this one";
			},
			event: "governance.handoff_dod.waived",
		}),
	},
	observe: {
		wants: (event) => event.kind === "handoff",
		async handle(event, context) {
			const packet = packetOf(event)?.packet;
			if (typeof packet?.graph_id === "string" && typeof packet.node_id === "string") await context.features.create(DOD, { graphId: packet.graph_id, nodeId: packet.node_id, handoffId: packet.handoff_id });
		},
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for (const record of await records<DodData>(context, DOD, ["pending", "accepted", "breached"])) {
				const actions = record.state === "pending" ? ["accept", "waive"] : record.state === "accepted" ? ["breach", "evidence"] : ["recover"];
				await attempt(context, DOD, record.key, actions);
			}
		},
	},
});

/** Whether the receiver acknowledged `handoffId` in a note signed with a configured key. */
async function acknowledged(context: ServerContext, handoffId: string, receiver: string): Promise<string | null> {
	for (const event of await events(context, { action: "handoff.ack" })) {
		const payload = event.payload;
		const signature = payload["signature"] as { key_id?: unknown; value?: unknown; signed_at?: unknown } | null | undefined;
		if (payload["action"] !== "handoff.ack" || payload["handoff_id"] !== handoffId || payload["acked_by"] !== receiver || typeof signature?.key_id !== "string" || typeof signature.signed_at !== "string") continue;
		const key = context.deps.config.handoffKeys.get(signature.key_id);
		if (key === undefined) continue;
		const { substrate_writer: _writer, ...body } = payload;
		const expected = signHandoff<Record<string, unknown> & { signature: HandoffSignature | null }>({ ...body, signature: null }, { key_id: signature.key_id, key }, new Date(signature.signed_at)).signature?.value;
		if (expected === signature.value) return event.id;
	}
	return null;
}

const StrandedInput = z.strictObject({ packetEventId: Id, graphId: Id, nodeId: Id });
type StrandedInput = z.infer<typeof StrandedInput>;
const sent = stash<string>();
const failures = new Map<string, string>();
const strandedLock = ({ record }: { record: { key: string } }) => `stranded|${record.key}`;

const stranded = feature<StrandedData>({
	id: STRANDED,
	read: parties<StrandedData>((data) => [data.sender, data.receiver]),
	create: creation<StrandedData, StrandedInput>({
		role: "server",
		input: StrandedInput,
		key: (input) => input.packetEventId,
		async guard(context) {
			const found = (await packets(context, context.input.graphId)).find((item) => item.event.id === context.input.packetEventId);
			if (found === undefined) return "no such packet";
			if (verified(context, found.packet).ok) return "the packet verifies";
			// A reissue signs as the sender, so only a packet the sender itself appended may be reissued.
			if (writerOf(found.event) !== found.packet.from.surface) return "the ledger does not show the named sender appended this packet";
			const node = await nodeOf(context, context.input.graphId, context.input.nodeId);
			if (node === null || isTerminal(node.state)) return "the node is unknown or finished";
			return node.claimed_by === null ? null : "the node is still held";
		},
		async data(context) {
			const { graphId, nodeId, packetEventId } = context.input;
			const found = (await packets(context, graphId)).find((item) => item.event.id === packetEventId);
			if (found === undefined) throw new Error("the packet cannot be read");
			const verdict = verified(context, found.packet);
			const reason = context.deps.config.handoffKeyId === null ? "no signing key is configured" : verdict.ok ? "" : String((verdict as { reason?: unknown }).reason ?? "the packet does not verify");
			return { handoffId: found.packet.handoff_id, eventId: packetEventId, sender: found.packet.from.surface, receiver: found.packet.to.surface, reason, leaseReleased: true, graphId, nodeId, lastError: null };
		},
		event: "governance.handoff_stranded.detected",
	}),
	actions: {
		reissue: action<StrandedData, Record<string, never>>({
			from: ["stranded"],
			to: "reissuing",
			role: "surface",
			input: none,
			lock: strandedLock,
			guard: ({ record, actor }) => (actor.isOperator || actor.surface === record.data.sender ? null : "only the sender or an operator reissues"),
			async effect(context) {
				await attempt(context, STRANDED, context.record.key, ["send", "fail"]);
			},
		}),
		send: action<StrandedData, Record<string, never>>({
			from: ["reissuing"],
			to: "reissued",
			role: "server",
			input: none,
			lock: strandedLock,
			async guard(context) {
				const { record } = context;
				const { data } = record;
				const refuse = (why: string): string => {
					failures.set(record.key, why);
					return why;
				};
				const original = (await packets(context, data.graphId)).find((item) => item.event.id === data.eventId)?.packet;
				if (original === undefined) return refuse("the original packet cannot be read");
				if (context.deps.config.handoffKeyId === null) return refuse("no signing key is configured");
				const result = await context.deps.substrate.handoff({
					from: original.from,
					to: original.to,
					graph_id: data.graphId,
					node_id: data.nodeId,
					linear_identifier: original.linear_identifier,
					repo: original.repo,
					branch: original.branch,
					goal: original.goal,
					files: original.files,
					dod: original.dod,
					blockers: original.blockers,
					notes: original.notes,
					release_lease: false,
				});
				if (!result.stored || !result.signed || !verified(context, result.packet).ok) return refuse(result.error ?? "the reissued packet was not signed and stored");
				failures.delete(record.key);
				return sent.put(context, result.packet.handoff_id);
			},
			data: (context) => ({ ...context.record.data, replacementHandoffId: sent.take(context) ?? "", acknowledgedEventId: null, lastError: null }),
			event: "governance.handoff_stranded.reissued",
		}),
		fail: action<StrandedData, Record<string, never>>({
			from: ["reissuing"],
			to: "stranded",
			role: "server",
			input: none,
			guard: ({ record }) => (failures.has(record.key) ? null : "nothing failed"),
			data: ({ record }) => ({ ...record.data, lastError: failures.get(record.key) ?? null }),
		}),
		takeOver: action<StrandedData, Record<string, never>>({
			from: ["stranded", "reissued"],
			to: "taken_over",
			role: "surface",
			input: none,
			async guard(context) {
				const { record } = context;
				const { data } = record;
				if (holds(context, await nodeOf(context, data.graphId, data.nodeId), data.receiver as Surface)) return null;
				if (record.state === "reissued" && data.replacementHandoffId !== undefined && (await acknowledged(context, data.replacementHandoffId, data.receiver)) !== null) return null;
				return "the receiver has not taken the node";
			},
			event: "governance.handoff_stranded.taken_over",
		}),
		dismiss: action<StrandedData, Record<string, never>>({
			from: ["stranded"],
			to: "dismissed",
			role: "surface",
			input: none,
			async guard(context) {
				const { record, actor } = context;
				if (actor.isOperator) return null;
				const node = await nodeOf(context, record.data.graphId, record.data.nodeId);
				return node !== null && isTerminal(node.state) ? null : "only an operator dismisses while the node is unfinished";
			},
			event: "governance.handoff_stranded.dismissed",
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			// The lease is released after the packet is appended, so detection is a sweep rather than the append itself.
			for (const { event, packet } of await packets(context)) {
				if (packet.graph_id === null || packet.node_id === null || verified(context, packet).ok) continue;
				if ((await context.features.get(STRANDED, event.id)) === null) await context.features.create(STRANDED, { packetEventId: event.id, graphId: packet.graph_id, nodeId: packet.node_id });
			}
			for (const record of await records<StrandedData>(context, STRANDED, ["stranded", "reissuing", "reissued"])) {
				await attempt(context, STRANDED, record.key, record.state === "reissuing" ? ["send", "fail"] : record.state === "stranded" ? ["takeOver", "dismiss"] : ["takeOver"]);
			}
		},
	},
});

export const handoffModules: readonly FeatureModule[] = [dod, stranded];
