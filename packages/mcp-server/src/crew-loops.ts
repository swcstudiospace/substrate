/**
 * Multi-agent loop crews (Substrate 40 F34, SPE-51552): the phases of one loop claimable by different agents, the fabric enforcing the handoff contract at every seam.
 *
 * No storage of its own. A phase is the existing graph node `<loop>/<phase>` (phase one of discuss, plan, execute, verify, ship), claimed with the existing lease
 * (heartbeat, fencing, steal, audit); a seam is the existing `requires` or `gated_by` edge from a later phase to the one before it. The delta is two gates at
 * `graph_claim` on a phase node, both off unless `SUBSTRATE_CREW_LOOPS` is shadow or enforce:
 *   1. capability: the operator-declared per-phase requirements (`SUBSTRATE_CREW_PHASE_REQUIRES`) against F6's operator-declared surface registry;
 *   2. seam: to claim a downstream phase the claimant must hold a handoff packet from the upstream phase (F4): it verifies, it is addressed to the claimant, it carries a
 *      Definition of Done and an anchor, its sender held the upstream node, and, when handoff v2 is on, the claimant has acknowledged it.
 *
 * Pure: the parses, the phase and seam derivation and the seam verdict test without a service. Reading the evidence and refusing are the service's.
 */
import { LOOP_PHASES, type LoopPhase } from "./loop-event.ts";
import { requirementsOf } from "./capability-routing.ts";
import type { ParseOutcome } from "./repo-scope.ts";

export const CREW_MODES = ["off", "shadow", "enforce"] as const;
export type CrewMode = (typeof CREW_MODES)[number];

/** `SUBSTRATE_CREW_LOOPS`: off unless `shadow` or `enforce` (case- and space-insensitive). */
export function parseCrewMode(raw: string | undefined): CrewMode {
	const value = raw?.trim().toLowerCase() ?? "";
	return value === "shadow" || value === "enforce" ? value : "off";
}

/** `SUBSTRATE_CREW_PHASE_REQUIRES`: a JSON object from phase to capability tokens. Operator-declared, so a node's holder cannot relax its own requirements. */
export function parseCrewPhaseRequires(raw: string | undefined): ParseOutcome<Map<LoopPhase, string[]>> {
	const out = new Map<LoopPhase, string[]>();
	if (raw === undefined || raw.trim() === "") return { ok: true, value: out };
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		return { ok: false, problem: "SUBSTRATE_CREW_PHASE_REQUIRES is not valid JSON" };
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return { ok: false, problem: "SUBSTRATE_CREW_PHASE_REQUIRES must be a JSON object keyed by phase" };
	for (const [phase, tokens] of Object.entries(parsed)) {
		if (!(LOOP_PHASES as readonly string[]).includes(phase)) return { ok: false, problem: `SUBSTRATE_CREW_PHASE_REQUIRES key ${JSON.stringify(phase)} is not a loop phase` };
		const required = requirementsOf({ requires: tokens });
		if (!required.ok) return { ok: false, problem: `SUBSTRATE_CREW_PHASE_REQUIRES.${phase}: ${required.problem}` };
		out.set(phase as LoopPhase, required.value);
	}
	return { ok: true, value: out };
}

const PHASE_NODE = /^(.+)\/(discuss|plan|execute|verify|ship)$/;

/** The loop and phase a node id names (`<loop>/<phase>`, the last segment), or null for any other node. */
export function crewPhaseOf(nodeId: string): { loop: string; phase: LoopPhase } | null {
	const match = PHASE_NODE.exec(nodeId);
	return match?.[1] === undefined || match[2] === undefined ? null : { loop: match[1], phase: match[2] as LoopPhase };
}

export const phaseIndex = (phase: LoopPhase): number => LOOP_PHASES.indexOf(phase);

/** The upstream phase nodes a downstream phase node waits on across a seam: a `requires` or `gated_by` edge to an earlier phase of the same loop. `blocks`, cross-loop and backward edges are not seams. */
export function seamsFor(edges: ReadonlyArray<{ from_node: string; to_node: string; kind: string }>, nodeId: string): string[] {
	const down = crewPhaseOf(nodeId);
	if (down === null) return [];
	return edges
		.filter((edge) => edge.from_node === nodeId && (edge.kind === "requires" || edge.kind === "gated_by"))
		.filter((edge) => {
			const up = crewPhaseOf(edge.to_node);
			return up !== null && up.loop === down.loop && phaseIndex(up.phase) < phaseIndex(down.phase);
		})
		.map((edge) => edge.to_node)
		.sort();
}

/** The nodes and `requires` edges of a crew: `phases` strictly increasing in canonical order, a subset allowed (plan, execute, verify). */
export function planCrew(loop: unknown, phases: unknown): ParseOutcome<{ nodes: string[]; edges: Array<{ from_node: string; to_node: string; kind: "requires" }> }> {
	if (typeof loop !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(loop)) return { ok: false, problem: "loop must be a loop id: letters, digits, dots, underscores, colons or hyphens, no slash" };
	if (!Array.isArray(phases) || phases.length < 2 || phases.length > LOOP_PHASES.length || !phases.every((p) => (LOOP_PHASES as readonly string[]).includes(p as string))) {
		return { ok: false, problem: `phases must be 2 to ${LOOP_PHASES.length} loop phases (${LOOP_PHASES.join(", ")})` };
	}
	const list = phases as LoopPhase[];
	for (let i = 1; i < list.length; i++) if (phaseIndex(list[i] as LoopPhase) <= phaseIndex(list[i - 1] as LoopPhase)) return { ok: false, problem: "phases must be strictly increasing in the canonical order" };
	const nodes = list.map((phase) => `${loop}/${phase}`);
	const edges = nodes.slice(1).map((node, i) => ({ from_node: node, to_node: nodes[i] as string, kind: "requires" as const }));
	return { ok: true, value: { nodes, edges } };
}

export type SeamReason = "no-packet" | "packet-unverified" | "wrong-receiver" | "contract-gaps" | "sender-not-holder" | "unacked";

/** What the service read about one handoff packet at a seam. */
export interface PacketFacts {
	event_id: string;
	verified: boolean;
	to_surface: string;
	to_session: string | null;
	dod_count: number;
	anchored: boolean;
	from_surface: string;
	/** The sender holds (held) the upstream node: a ledger claim event by that surface on it. */
	sender_claimed: boolean;
	/** The claimant acknowledged this packet. Only demanded when `requireAck`. */
	acked: boolean;
}

export type SeamVerdict = { ok: true; packet_event_id: string } | { ok: false; reason: SeamReason; packet_event_id?: string };

function packetReason(packet: PacketFacts, claimant: { surface: string; session_id: string }, requireAck: boolean): SeamReason | null {
	if (!packet.verified) return "packet-unverified";
	if (packet.to_surface !== claimant.surface || (packet.to_session !== null && packet.to_session !== claimant.session_id)) return "wrong-receiver";
	if (packet.dod_count === 0 || !packet.anchored) return "contract-gaps";
	if (!packet.sender_claimed) return "sender-not-holder";
	if (requireAck && !packet.acked) return "unacked";
	return null;
}

/** Whether the claimant holds a packet that satisfies the seam contract. `packets` newest first: the first that passes wins, and otherwise the newest packet's reason is the one reported. */
export function seamVerdict(packets: readonly PacketFacts[], claimant: { surface: string; session_id: string }, requireAck: boolean): SeamVerdict {
	let first: SeamVerdict | null = null;
	for (const packet of packets) {
		const reason = packetReason(packet, claimant, requireAck);
		if (reason === null) return { ok: true, packet_event_id: packet.event_id };
		first ??= { ok: false, reason, packet_event_id: packet.event_id };
	}
	return first ?? { ok: false, reason: "no-packet" };
}
