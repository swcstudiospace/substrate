/**
 * The Substrate face of the Graph Phase Continuum (ADR 0028): stored `loop.transition` events folded through the kernel
 * phase machine, one node per `graph_id` and `node_id`. The events are each node's history: already in the ledger,
 * append-only and never rewritten. A node's kernel state is derived here and nowhere else. Pure.
 */
import { createPhaseNode, type PhaseEvent, type PhaseNode, type PhaseState } from "@continuum/kernel";
import { normalizeIdentifier } from "../event.ts";
import { EVENT_REF } from "./evidence.ts";

/** Loop and swarm state vocabularies to kernel states (wave-4 contract 1.0.0). */
export const GPC_STATE_MAP: Readonly<Record<string, PhaseState>> = {
	PHASE_QUEUED: "proposed",
	not_run: "proposed",
	undiscussed: "proposed",
	PHASE_DISCUSSED: "active",
	PHASE_PLANNED: "active",
	PHASE_EXECUTING: "active",
	PHASE_IN_REVIEW: "active",
	PHASE_MERGED: "active",
	discussing: "active",
	discussed: "active",
	planning: "active",
	planned: "active",
	executing: "active",
	verification: "active",
	human_needed: "gated",
	PHASE_BLOCKED: "held",
	blocked_hold: "held",
	conflict_hold: "held",
	held: "held",
	paused_user_choice: "held",
	gaps_found: "held",
	failed: "held",
	PHASE_AUDITED: "landed",
	passed: "landed",
	passed_with_recorded_debt: "landed",
};

/** Holds that are a block (a kind of hold in the kernel), by the state entered. */
const BLOCKING = new Set(["PHASE_BLOCKED", "blocked_hold", "conflict_hold"]);
/** Holds out of a gate that answer it "no". */
const REJECTING = new Set(["failed", "gaps_found"]);

export interface GpcTransition {
	/** The transition's idempotency key: stable across replays, so records derived from it are too. */
	key: string;
	graph_id: string;
	node_id: string;
	from_state: string;
	to_state: string;
	actor: string;
	evidence_refs: readonly string[];
	wall_ts: string;
	seq: number;
}

export interface GpcRecord {
	/** `<graph>/<node>/<transition key>#<step>`: node-scoped, so one key reused across nodes cannot collide. */
	id: string;
	graph_id: string;
	node_id: string;
	node_seq: number;
	event: PhaseEvent["type"];
	from_state: PhaseState;
	to_state: PhaseState;
	/** The state a hold was entered from, on records into `held`. */
	origin: PhaseState | null;
	evidence_ref: string | null;
	at: string;
	source_key: string;
	/** Writer seq of the source transition: ledger head order is (seq, at, source_key), never key order alone. */
	seq: number;
}

export type GpcRefusalCode = "unknown-state" | "state-mismatch" | "illegal-transition" | "unresolved-evidence" | "unrecordable" | "graph-mismatch";

export interface GpcRefusal {
	code: GpcRefusalCode;
	key: string;
	from_state: string;
	to_state: string;
	detail: string;
}

export interface GpcNodeFold {
	graph_id: string;
	node_id: string;
	state: PhaseState;
	hold_origin: PhaseState | null;
	records: GpcRecord[];
	refusals: GpcRefusal[];
}

function text(value: unknown): string | null {
	return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** The transition a stored `loop.transition` payload describes, or null when it lacks what the fold needs. */
export function transitionFromPayload(payload: unknown): GpcTransition | null {
	if (payload === null || typeof payload !== "object" || Array.isArray(payload)) return null;
	const record = payload as Record<string, unknown>;
	if (record["action"] !== "loop.transition") return null;
	const key = text(record["idempotency_key"]);
	const graph = text(record["graph_id"]);
	const node = text(record["node_id"]);
	const from = text(record["from_state"]);
	const to = text(record["to_state"]);
	const actor = text(record["actor"]);
	// The door takes epoch milliseconds or a date string; records carry ISO.
	const wall = record["wall_ts"];
	const ms = typeof wall === "number" ? wall : typeof wall === "string" ? Date.parse(wall) : Number.NaN;
	const at = Number.isNaN(new Date(ms).getTime()) ? null : new Date(ms).toISOString();
	const refs = record["evidence_refs"];
	const seq = record["seq"];
	if (key === null || graph === null || node === null || from === null || to === null || actor === null || at === null) return null;
	if (!Array.isArray(refs) || typeof seq !== "number" || !Number.isSafeInteger(seq)) return null;
	return { key, graph_id: graph, node_id: node, from_state: from, to_state: to, actor, evidence_refs: refs.filter((ref): ref is string => typeof ref === "string"), wall_ts: at, seq };
}

function sameStoredTransition(a: GpcTransition, b: GpcTransition): boolean {
	return a.key === b.key && a.graph_id === b.graph_id && a.node_id === b.node_id && a.from_state === b.from_state && a.to_state === b.to_state && a.actor === b.actor && a.wall_ts === b.wall_ts && a.seq === b.seq && a.evidence_refs.length === b.evidence_refs.length && a.evidence_refs.every((ref, i) => ref === b.evidence_refs[i]);
}

/** Writer order (`seq`, then `wall_ts`): an exact replay is one transition; same key with different content is kept, so the fold refuses it instead of silently dropping it. */
export function orderTransitions(transitions: readonly GpcTransition[]): GpcTransition[] {
	const seen = new Map<string, GpcTransition[]>();
	return [...transitions]
		.sort((a, b) => a.seq - b.seq || a.wall_ts.localeCompare(b.wall_ts) || a.key.localeCompare(b.key) || a.graph_id.localeCompare(b.graph_id) || a.node_id.localeCompare(b.node_id) || a.from_state.localeCompare(b.from_state) || a.to_state.localeCompare(b.to_state))
		.filter((transition) => {
			const prior = seen.get(transition.key) ?? [];
			if (prior.some((p) => sameStoredTransition(p, transition))) return false;
			prior.push(transition);
			seen.set(transition.key, prior);
			return true;
		});
}

/** The receipts a landing in `transitions` could cite: what evidence resolution must answer before the fold. */
export function evidenceCandidates(transitions: readonly GpcTransition[]): string[] {
	return [...new Set(transitions.filter((t) => GPC_STATE_MAP[t.to_state] === "landed").flatMap((t) => t.evidence_refs))];
}

type Step = { event: PhaseEvent; evidence_ref?: string };

/**
 * The kernel edges one transition takes from `current`, or the refusal. A working move inside `active` takes none; a
 * review sending work back is a recorded scope reset (hold, repropose, activate), never a backward edge.
 */
function plan(current: PhaseState, origin: PhaseState | undefined, target: PhaseState, transition: GpcTransition, resolved: ReadonlySet<string>): Step[] | { code: GpcRefusalCode; detail: string } {
	const at = transition.wall_ts;
	const reason = `${transition.from_state} -> ${transition.to_state} by ${transition.actor}`;
	const hold: PhaseEvent = BLOCKING.has(transition.to_state) ? { type: "BLOCK", at, reason } : { type: "HOLD", at, reason };
	const activate: Step = { event: { type: "ACTIVATE", at } };
	if (current === "landed") return { code: "illegal-transition", detail: "landed is terminal; new work is a new node" };
	if (target === "landed") {
		if (current !== "active") return { code: "illegal-transition", detail: `only an active node can land, not a ${current} one` };
		const receipt = transition.evidence_refs.find((ref) => resolved.has(ref));
		if (receipt === undefined) {
			const malformed = transition.evidence_refs.filter((ref) => ref.startsWith("event:") && !EVENT_REF.test(ref));
			return { code: "unresolved-evidence", detail: malformed.length > 0 ? `malformed receipt ref(s) ${malformed.slice(0, 3).join(", ")}: a landing needs a receipt that resolves (event:<stored event id> of this graph)` : "a landing needs a receipt that resolves (event:<id> of this graph); no cited stored event of this graph was found" };
		}
		return [{ event: { type: "LAND", at, evidenceRef: receipt }, evidence_ref: receipt }];
	}
	switch (current) {
		case "proposed":
			if (target === "proposed") return [];
			if (target === "active") return [activate];
			if (target === "gated") return [activate, { event: { type: "GATE", at, question: "human_needed" } }];
			return [activate, { event: hold }];
		case "active":
			if (target === "active") {
				if (transition.from_state !== "PHASE_IN_REVIEW" || transition.to_state !== "PHASE_EXECUTING") return [];
				return [{ event: { type: "HOLD", at, reason: `rework: ${reason}` } }, { event: { type: "REPROPOSE", at, note: "review returned the work" } }, activate];
			}
			if (target === "gated") return [{ event: { type: "GATE", at, question: "human_needed" } }];
			if (target === "held") return [{ event: hold }];
			return { code: "illegal-transition", detail: "an active node returns to proposed only through a hold" };
		case "gated":
			if (target === "gated") return [];
			if (target === "active") return [{ event: { type: "GATE_APPROVE", at } }];
			if (target === "held") return [{ event: REJECTING.has(transition.to_state) ? { type: "GATE_REJECT", at, reason } : hold }];
			return { code: "illegal-transition", detail: "a gate is answered before the node is reproposed" };
		case "held":
			if (target === "held") return [];
			if (target === "proposed") return [{ event: { type: "REPROPOSE", at, note: reason } }];
			// Verification found gaps and work restarts: a recorded scope reset, not a resume.
			if (target === "active" && transition.from_state === "gaps_found") return [{ event: { type: "REPROPOSE", at, note: `rework: ${reason}` } }, activate];
			// RESUME returns to the recorded origin and nowhere else; the loop's resume target is detail inside it.
			if (origin === "gated") {
				if (target === "gated") return [{ event: { type: "RESUME", at } }];
				return { code: "illegal-transition", detail: "the hold was entered from a gate: resume returns to the gate, which needs its answer first" };
			}
			return target === "gated" ? [{ event: { type: "RESUME", at } }, { event: { type: "GATE", at, question: "human_needed" } }] : [{ event: { type: "RESUME", at } }];
	}
}

/** Takes a node from `proposed` to the state its first stored transition starts from (a loop may predate its record). */
function preamble(from: PhaseState, transition: GpcTransition): Step[] {
	const at = transition.wall_ts;
	const activate: Step = { event: { type: "ACTIVATE", at } };
	if (from === "active") return [activate];
	if (from === "gated") return [activate, { event: { type: "GATE", at, question: "human_needed" } }];
	// A hold entered by answering a gate "no" (failed/gaps_found) came from the gate, not from active work:
	// reconstruct activate -> gate -> reject so its origin is gated and a later resume-to-gate is not lost.
	if (from === "held" && REJECTING.has(transition.from_state)) return [activate, { event: { type: "GATE", at, question: "human_needed" } }, { event: { type: "GATE_REJECT", at, reason: `${transition.from_state} before the first recorded transition` } }];
	if (from === "held") return [activate, { event: { type: BLOCKING.has(transition.from_state) ? "BLOCK" : "HOLD", at, reason: "held before the first recorded transition" } }];
	return [];
}

/**
 * One node's incremental fold: a single kernel actor fed transitions in writer order. Reused across candidates so a
 * check costs one actor per node, not one per (candidate x history). A refused transition leaves the node where it
 * was and is reported. Callers must apply transitions in `orderTransitions` order.
 */
export class GpcNodeFolder {
	private readonly node: PhaseNode;
	private readonly records: GpcRecord[] = [];
	private readonly refusals: GpcRefusal[] = [];
	private readonly seenKeys = new Map<string, string>();

	constructor(
		private readonly graphId: string,
		private readonly nodeId: string,
		private readonly resolved: ReadonlySet<string>,
	) {
		this.node = createPhaseNode({ nodeId: `${graphId}/${nodeId}`, title: nodeId, owner: graphId });
	}

	/** Applies one transition; returns the refusals it added (usually none), so a caller can spot a new one. */
	apply(transition: GpcTransition): GpcRefusal[] {
		const before = this.refusals.length;
		const node = this.node;
		const applySteps = (steps: readonly Step[]) => {
			for (const [step, { event, evidence_ref }] of steps.entries()) {
				const taken = node.send(event);
				if (taken === null) throw new Error(`gpc: kernel refused a planned ${event.type} from ${node.state()} (${transition.key})`);
				this.records.push({
					id: `${this.graphId}/${this.nodeId}/${transition.key}#${step}`,
					graph_id: this.graphId,
					node_id: this.nodeId,
					node_seq: this.records.length + 1,
					event: event.type,
					from_state: taken.from as PhaseState,
					to_state: taken.to as PhaseState,
					origin: (taken.origin as PhaseState | undefined) ?? null,
					evidence_ref: evidence_ref ?? null,
					at: transition.wall_ts,
					source_key: transition.key,
					seq: transition.seq,
				});
			}
		};
		const refuse = (code: GpcRefusalCode, detail: string) => this.refusals.push({ code, key: transition.key, from_state: transition.from_state, to_state: transition.to_state, detail });
		if ((normalizeIdentifier(transition.graph_id) ?? transition.graph_id) !== (normalizeIdentifier(this.graphId) ?? this.graphId)) {
			refuse("graph-mismatch", `transition belongs to graph ${transition.graph_id}, not ${this.graphId}`);
			return this.refusals.slice(before);
		}
		if (!Number.isSafeInteger(transition.seq)) {
			refuse("unrecordable", `seq ${transition.seq} is not a safe integer and cannot be recorded as BIGINT`);
			return this.refusals.slice(before);
		}
		const signature = JSON.stringify([transition.graph_id, transition.node_id, transition.from_state, transition.to_state, transition.actor, transition.wall_ts, transition.seq, transition.evidence_refs]);
		const prior = this.seenKeys.get(transition.key);
		if (prior !== undefined) {
			if (prior === signature) return this.refusals.slice(before);
			refuse("unrecordable", `idempotency key ${transition.key} is already used for a different transition`);
			return this.refusals.slice(before);
		}
		this.seenKeys.set(transition.key, signature);
		const from = GPC_STATE_MAP[transition.from_state];
		const target = GPC_STATE_MAP[transition.to_state];
		if (from === undefined || target === undefined) {
			refuse("unknown-state", "not a state the continuum maps");
			return this.refusals.slice(before);
		}
		const fresh = this.records.length === 0 && node.state() === "proposed";
		const current = fresh ? from : node.state();
		if (from !== current) {
			refuse("state-mismatch", `the transition starts from ${from} but the node is ${current}`);
			return this.refusals.slice(before);
		}
		// A fresh node's plan must use the origin its preamble will actually record, not undefined: a gate-origin
		// hold must not resume straight into active work the kernel would send back to the gate.
		const freshOrigin = fresh && from === "held" ? (REJECTING.has(transition.from_state) ? ("gated" as PhaseState) : ("active" as PhaseState)) : undefined;
		const planned = plan(current, fresh ? freshOrigin : (node.holdOrigin() as PhaseState | undefined), target, transition, this.resolved);
		if (!Array.isArray(planned)) {
			refuse(planned.code, planned.detail);
			return this.refusals.slice(before);
		}
		// The implied history is applied only once the transition itself is legal, so a refused one leaves no records.
		applySteps(fresh ? [...preamble(from, transition), ...planned] : planned);
		return this.refusals.slice(before);
	}

	snapshot(): GpcNodeFold {
		return { graph_id: this.graphId, node_id: this.nodeId, state: this.node.state(), hold_origin: (this.node.holdOrigin() as PhaseState | undefined) ?? null, records: [...this.records], refusals: [...this.refusals] };
	}
}

/** One node's history folded through the kernel. A refused transition leaves the node where it was and is reported. */
export function foldNode(graphId: string, nodeId: string, transitions: readonly GpcTransition[], resolved: ReadonlySet<string>): GpcNodeFold {
	const folder = new GpcNodeFolder(graphId, nodeId, resolved);
	for (const transition of transitions) folder.apply(transition);
	return folder.snapshot();
}

/** Every node of a graph's transitions, keyed by node id. Transitions are ordered and de-duplicated first. */
export function foldGraph(graphId: string, transitions: readonly GpcTransition[], resolved: ReadonlySet<string>): Map<string, GpcNodeFold> {
	const byNode = new Map<string, GpcTransition[]>();
	for (const transition of orderTransitions(transitions)) {
		const list = byNode.get(transition.node_id);
		if (list === undefined) byNode.set(transition.node_id, [transition]);
		else list.push(transition);
	}
	return new Map([...byNode].map(([nodeId, list]) => [nodeId, foldNode(graphId, nodeId, list, resolved)]));
}
