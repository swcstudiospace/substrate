/**
 * Swarm-lane cognition (v1.17 phase 114, MF16): a lane's finish is observed in the Nexus (Anda F19).
 *
 * Shipped: one outcome observation per lane settlement (`graph <g> node <n> outcome <o>: <summary>`, keyed
 * `lane:<g>:<n>:<o>`), written in the surface's space. A refused write resolves with its named reason; the caller logs it.
 *
 * Blocked, not shipped: the playbook tally and its `playbook:` hint. A count is only monotone if it is read exactly from
 * append-only records. The NexusPort offers no exact read by key or by exact filter for an observation:
 *   - `recall` is fuzzy and capped (a count over its hits can fall when the cap or the ranking moves);
 *   - `probe` answers whether a topic is known, not how many records it has;
 *   - `attention` lists commitments and watches, not observations;
 *   - `revise` and `forget` act on an assertion id and mutate memory;
 *   - `exactRead` (off by default) takes an element id, which an observer does not have for its own records;
 *   - `executeKip` is the raw escape hatch; the repo's own reads use `FIND ... WHERE { ?c CONCEPT {type} }` and by element id, and no
 *     exact read by client key is in use.
 * So no count is read back, and the brief shows no playbook line. The tally is blocked by the Nexus port until it offers an
 * exact read by key or filter.
 *
 * Open item: `failed` and `blocked` lane outcomes are not mapped. NodeState has no failed or blocked value in this tree
 * (backlog, unstarted, started, started_review, completed, canceled, duplicate), so the completion hook observes only `done`.
 */
import { laneOutcomeObserve, type LaneOutcome } from "./anda/session-cognition.ts";
import type { NexusPort, NexusReason } from "./anda/port.ts";

/** One lane: the surface that holds it, and the graph and node it names. */
export interface LaneClaim {
	surface: string;
	graphId: string;
	nodeId: string;
}

/** The outcome of one lane settlement's observation: accepted, or the named reason it was not. */
export type LaneSettlement = { ok: true } | { ok: false; reason: NexusReason | "input-refused" };

/**
 * Writes one lane outcome in the surface's space, idempotent per (graph, node, outcome). An outcome that forms no observation
 * (invalid surface, empty ids, unknown outcome) is `input-refused`; a nexus refusal carries the nexus's own reason.
 */
export async function settleLaneOutcome(port: NexusPort, claim: LaneClaim, outcome: LaneOutcome, summary: string): Promise<LaneSettlement> {
	const input = laneOutcomeObserve(claim.surface, claim.graphId, claim.nodeId, outcome, summary);
	if (input === null) return { ok: false, reason: "input-refused" };
	let receipt: Awaited<ReturnType<NexusPort["observe"]>>;
	try {
		receipt = await port.observe(input);
	} catch {
		return { ok: false, reason: "unavailable" };
	}
	if (receipt === null || typeof receipt !== "object") return { ok: false, reason: "unavailable" };
	if (receipt.ok) return { ok: true };
	if (typeof receipt.reason !== "string") return { ok: false, reason: "unavailable" };
	return { ok: false, reason: receipt.reason };
}
