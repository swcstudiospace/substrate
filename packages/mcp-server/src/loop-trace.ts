/**
 * FSM Program SB-5 (F4): the five-layer loop trace, assembled from a graph's
 * ledger rows beside the graph queries in `loop-graph-query.ts`.
 *
 * Pure handlers: ledger rows in, data out. The wiring (`mcp.ts`) fetches the
 * graph's rows once (`queryEventsFor`, payloads included, ascending) and the
 * stored graph view; everything here is classification and assembly.
 *
 * The layer taxonomy is Swarm X10's (`swarm/loop_trace.py`, shipped):
 * `ultrathink`, `swarm`, `workbook`, `realm`, `pstack` — one trace concept
 * across the stack, so the hosted assembly and Swarm's local assembly agree
 * on what a layer is. Classification is by payload shape (SB-5 CONTEXT,
 * decision 2):
 *
 * - F1 contract events (`payload.kind === "transition"` with a string
 *   `payload.table`): the table's prefix names the owning layer, with one
 *   exception — `swarm.workbook` is the workbook layer, not the swarm layer.
 *   A table with any other prefix is unclassified: counted, and named by
 *   table in the answer, never forced into a layer.
 * - Substrate envelope transitions (`payload.action === "loop.transition"`,
 *   parsed by `parseLoopTransition` exactly as the graph queries parse
 *   them): a state carrying the `pstack:` prefix (the loop-pstack mapper
 *   preserves the host state that way) is the pstack layer; the rest are
 *   the ultrathink layer, the GSPL phase loop being the reference FSM.
 * - Tee markers: rows with `payload.swarm_type === "loop.transition"` and
 *   no F1 fields. Swarm's tee (`substrate_tee.py:build_event`) copies only
 *   `correlation_id` / `msg_id` / `swarm_type` today, so a tee'd F1
 *   transition arrives with its table/from/to/seq dropped. Such a row
 *   evidences the swarm layer without transition detail: it is a marker,
 *   never dressed up as a transition entry.
 *
 * Ordering is the ledger stream position (`ledger_pos`, the row's 0-based
 * position in the graph's ascending stream). Each entry also carries its
 * native seq when the source event has one, plus `seq_space`, because the
 * envelope's per-graph seq and Swarm's per-ledger seq are different spaces
 * and are never silently merged. A layer with no transition entries is
 * reported as `marker-only` or `absent` with a reason — a layer is never
 * synthesised.
 *
 * Redaction (docs/projection-contract.md): ids, states, phases, tables,
 * counters and timestamps only — never payload bodies or summaries.
 */

import { parseLoopTransition, type LoopTransitionEvent } from "./loop-event.ts";
import { projectWithDrift, type DriftSection, type LoopGraph, type LoopGraphDeps } from "./loop-graph-query.ts";
import { DEFAULT_GRAPH_BRIEF_BUDGET_MS } from "./brief-loop-compose.ts";

/** The five loop layers in canonical order (Swarm X10's taxonomy; also the stable tiebreak order). */
export const TRACE_LAYERS = ["ultrathink", "swarm", "workbook", "realm", "pstack"] as const;
export type TraceLayer = (typeof TRACE_LAYERS)[number];

/** One transition in one layer, ordered by ledger position. */
export interface TraceEntry {
	layer: TraceLayer;
	ledger_pos: number;
	event_id: string | null;
	node_id: string | null;
	/** The source event's own sequence, when it carries one; never mixed across `seq_space`s. */
	seq: number | null;
	/** `"envelope"` for substrate loop transitions, `"f1:<table>"` for F1 contract events, null when no seq. */
	seq_space: string | null;
	/** Envelope transitions only: the GSPL phase the node was in. */
	phase: string | null;
	/** F1 contract events only: the registered table the transition was legal under. */
	table: string | null;
	from_state: string | null;
	to_state: string | null;
	/** Envelope transitions only. */
	actor: string | null;
	wall_ts: string | null;
	/** Envelope transitions only: true for a legacy projection diff, false for an FSM emission. */
	inferred: boolean | null;
}

/** A ledger row that evidences a layer without carrying transition detail (a tee marker). */
export interface TraceMarker {
	layer: TraceLayer;
	ledger_pos: number;
	event_id: string | null;
	node_id: string | null;
}

export type LayerPresence = "present" | "marker-only" | "absent";

/** One layer's status in an answer: what was found, and why not, when nothing was. */
export interface LayerStatus {
	layer: TraceLayer;
	presence: LayerPresence;
	entries: number;
	markers: number;
	/** Why the layer is not `present`; null when it is. */
	reason: string | null;
}

/** F1 events whose table names no known layer: counted, and their tables named. */
export interface UnclassifiedTables {
	table: string;
	count: number;
}

/** The row window the assembly saw: the graph queries' fetch cap, and whether it was reached. */
export interface TraceRowWindow {
	returned: number;
	cap: number;
	cap_reached: boolean;
}

/** Assembly latency, measured by the caller's clock against the brief budget (SB-5.3). */
export interface TraceLatency {
	assembly_ms: number;
	budget_ms: number;
	within_budget: boolean;
}

/** One node's trace in the per-graph form: its entries in ledger order, plus its layer statuses. */
export interface NodeTrace {
	node_id: string | null;
	entries: TraceEntry[];
	layers: LayerStatus[];
}

/** The per-graph trace answer (`graph_trace`). */
export interface GraphTraceAnswer {
	graph_id: string;
	nodes: NodeTrace[];
	layers: LayerStatus[];
	unclassified: UnclassifiedTables[];
	refused_transitions: number;
	rows: TraceRowWindow;
	drift: DriftSection;
	latency: TraceLatency;
}

/** The per-node trace answer (`graph_node_trace`). Drift stays the graph's: it is a graph property. */
export interface NodeTraceAnswer {
	graph_id: string;
	node_id: string;
	entries: TraceEntry[];
	layers: LayerStatus[];
	unclassified: UnclassifiedTables[];
	refused_transitions: number;
	rows: TraceRowWindow;
	drift: DriftSection;
	latency: TraceLatency;
}

/** Why a layer reads `absent`, per layer (CONTEXT decision 5). */
const ABSENT_REASONS: Record<TraceLayer, string> = {
	ultrathink:
		"no envelope transitions recorded for this graph (the phase loop has not emitted, or none has been carried into the ledger)",
	swarm: "no swarm-layer transitions recorded for this graph",
	workbook: "no workbook step transitions recorded for this graph",
	realm: "no realm-layer events recorded for this graph; Realm reaches the ledger only by host-carried projection and none has been carried for this graph",
	pstack: "no pstack host-state transitions recorded for this graph",
};

/** Why a layer reads `marker-only`, per layer. Only the swarm layer has a marker source today. */
const MARKER_ONLY_REASONS: Record<TraceLayer, string> = {
	ultrathink: "envelope transitions reached the ledger without parseable detail",
	swarm: "swarm transitions reached the ledger as tee markers without their F1 fields (the tee does not carry table/from/to/seq yet)",
	workbook: "workbook transitions reached the ledger without transition detail",
	realm: "realm events reached the ledger without transition detail",
	pstack: "pstack transitions reached the ledger without transition detail",
};

/** An object value as a record, or null when it is not a plain object. */
function asRecord(value: unknown): Record<string, unknown> | null {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	return value as Record<string, unknown>;
}

/** A string field, or null when absent or not a string. */
function stringOrNull(value: unknown): string | null {
	return typeof value === "string" ? value : null;
}

/** An integer field, or null when absent, not a number, or not an integer. */
function intOrNull(value: unknown): number | null {
	return typeof value === "number" && Number.isInteger(value) ? value : null;
}

/** The payload object of one ledger row, or null when the row carries none (the graph queries' rule). */
function payloadOf(row: unknown): Record<string, unknown> | null {
	const record = asRecord(row);
	if (record === null) return null;
	if ("payload" in record) {
		const payload = asRecord(record.payload);
		if (payload !== null) return payload;
	}
	if (typeof record.graph_id === "string" && typeof record.node_id === "string") return record;
	return null;
}

/** The layer an F1 table names, or null when the table's prefix names no known layer. */
function layerForTable(table: string): TraceLayer | null {
	if (table === "swarm.workbook") return "workbook";
	const prefix = table.split(".")[0];
	if (prefix === "ultrathink" || prefix === "swarm" || prefix === "realm" || prefix === "pstack") return prefix;
	return null;
}

/** What one classification pass over a graph's ledger rows produces. */
export interface ClassifiedTrace {
	entries: TraceEntry[];
	markers: TraceMarker[];
	/** The parsed envelope transitions, for the drift computation (the graph queries' input). */
	envelopeEvents: LoopTransitionEvent[];
	refusedTransitions: number;
	unclassified: UnclassifiedTables[];
}

/**
 * Classify a graph's ledger rows into trace entries, markers and the
 * envelope stream, in one pass, in stream order. Never throws: a refused
 * envelope row is counted, an unrecognised F1 table is named, and every
 * other row is simply not trace material.
 */
export function classifyTraceRows(rows: unknown[]): ClassifiedTrace {
	const entries: TraceEntry[] = [];
	const markers: TraceMarker[] = [];
	const envelopeEvents: LoopTransitionEvent[] = [];
	const unclassified = new Map<string, number>();
	let refusedTransitions = 0;

	rows.forEach((row, ledgerPos) => {
		const record = asRecord(row);
		const payload = payloadOf(row);
		if (record === null || payload === null) return;
		const eventId = stringOrNull(record.id);
		const rowTs = stringOrNull(record.ts);
		const rowNodeId = stringOrNull(record.node_id);

		// F1 contract events: kind "transition" with a string table.
		if (payload.kind === "transition" && typeof payload.table === "string") {
			const table = payload.table;
			const layer = layerForTable(table);
			if (layer === null) {
				unclassified.set(table, (unclassified.get(table) ?? 0) + 1);
				return;
			}
			const entity = asRecord(payload.entity);
			const seq = intOrNull(payload.seq);
			entries.push({
				layer,
				ledger_pos: ledgerPos,
				event_id: eventId,
				node_id: rowNodeId ?? stringOrNull(payload.node_id) ?? (entity === null ? null : stringOrNull(entity.id)),
				seq,
				seq_space: seq === null ? null : `f1:${table}`,
				phase: null,
				table,
				from_state: stringOrNull(payload.from),
				to_state: stringOrNull(payload.to),
				actor: null,
				wall_ts: rowTs,
				inferred: null,
			});
			return;
		}

		// Substrate envelope transitions: an explicit action, or the bare
		// envelope fingerprint (graph + node + seq) with no conflicting action.
		const action = payload.action;
		const envelopeCandidate =
			action === "loop.transition" ||
			(action === undefined &&
				typeof payload.graph_id === "string" &&
				typeof payload.node_id === "string" &&
				typeof payload.seq === "number");
		if (envelopeCandidate) {
			const source = payload.source;
			const parsed = parseLoopTransition(
				payload,
				source === "emitted" || source === "inferred" ? source : undefined,
			);
			if (parsed.type === "refused") {
				refusedTransitions += 1;
				return;
			}
			const event = parsed.event;
			envelopeEvents.push(event);
			const pstack =
				event.from_state.startsWith("pstack:") || event.to_state.startsWith("pstack:");
			entries.push({
				layer: pstack ? "pstack" : "ultrathink",
				ledger_pos: ledgerPos,
				event_id: eventId,
				node_id: rowNodeId ?? event.node_id,
				seq: event.seq,
				seq_space: "envelope",
				phase: event.phase,
				table: null,
				from_state: event.from_state,
				to_state: event.to_state,
				actor: event.actor,
				wall_ts: event.wall_ts,
				inferred: event.inferred,
			});
			return;
		}

		// Tee markers: a swarm loop.transition record whose F1 fields the tee
		// did not carry. Presence without detail — a marker, never an entry.
		if (payload.swarm_type === "loop.transition") {
			markers.push({
				layer: "swarm",
				ledger_pos: ledgerPos,
				event_id: eventId,
				node_id: rowNodeId ?? stringOrNull(payload.node_id),
			});
		}
	});

	return {
		entries,
		markers,
		envelopeEvents,
		refusedTransitions,
		unclassified: [...unclassified.entries()]
			.map(([table, count]) => ({ table, count }))
			.sort((a, b) => a.table.localeCompare(b.table)),
	};
}

/** Layer statuses over a set of entries and markers (one node's, or a whole graph's). */
function layerStatuses(entries: TraceEntry[], markers: TraceMarker[]): LayerStatus[] {
	return TRACE_LAYERS.map((layer) => {
		const layerEntries = entries.filter((entry) => entry.layer === layer).length;
		const layerMarkers = markers.filter((marker) => marker.layer === layer).length;
		if (layerEntries > 0) return { layer, presence: "present", entries: layerEntries, markers: layerMarkers, reason: null };
		if (layerMarkers > 0)
			return { layer, presence: "marker-only", entries: 0, markers: layerMarkers, reason: MARKER_ONLY_REASONS[layer] };
		return { layer, presence: "absent", entries: 0, markers: 0, reason: ABSENT_REASONS[layer] };
	});
}

/** Options every assembly takes: the drift clock, the fetch cap, and the latency clock. */
export interface TraceOptions {
	nowMs: number;
	rowCap: number;
	/** Millisecond clock for the latency measurement; defaults to `performance.now`. */
	clock?: (() => number) | undefined;
}

function latencySince(clock: () => number, started: number): TraceLatency {
	const assemblyMs = Math.max(0, clock() - started);
	return { assembly_ms: assemblyMs, budget_ms: DEFAULT_GRAPH_BRIEF_BUDGET_MS, within_budget: assemblyMs <= DEFAULT_GRAPH_BRIEF_BUDGET_MS };
}

/** `graph_trace`: the whole graph's five-layer trace, grouped by node, with the drift section. */
export function graphTrace(
	deps: LoopGraphDeps,
	graph: LoopGraph,
	rows: unknown[],
	options: TraceOptions,
): GraphTraceAnswer {
	const clock = options.clock ?? (() => performance.now());
	const started = clock();
	const classified = classifyTraceRows(rows);
	const { drift } = projectWithDrift(deps, graph, classified.envelopeEvents, options.nowMs);

	const nodeIds: Array<string | null> = [];
	const byNode = new Map<string | null, { entries: TraceEntry[]; markers: TraceMarker[] }>();
	const bucket = (nodeId: string | null) => {
		let found = byNode.get(nodeId);
		if (found === undefined) {
			found = { entries: [], markers: [] };
			byNode.set(nodeId, found);
			nodeIds.push(nodeId);
		}
		return found;
	};
	for (const entry of classified.entries) bucket(entry.node_id).entries.push(entry);
	for (const marker of classified.markers) bucket(marker.node_id).markers.push(marker);

	return {
		graph_id: graph.graph_id,
		nodes: nodeIds.map((nodeId) => {
			const found = byNode.get(nodeId) ?? { entries: [], markers: [] };
			return { node_id: nodeId, entries: found.entries, layers: layerStatuses(found.entries, found.markers) };
		}),
		layers: layerStatuses(classified.entries, classified.markers),
		unclassified: classified.unclassified,
		refused_transitions: classified.refusedTransitions,
		rows: { returned: rows.length, cap: options.rowCap, cap_reached: rows.length >= options.rowCap },
		drift,
		latency: latencySince(clock, started),
	};
}

/** `graph_node_trace`: one node's five-layer trace, with the graph's drift section. */
export function graphNodeTrace(
	deps: LoopGraphDeps,
	graph: LoopGraph,
	rows: unknown[],
	nodeId: string,
	options: TraceOptions,
): NodeTraceAnswer {
	const clock = options.clock ?? (() => performance.now());
	const started = clock();
	const classified = classifyTraceRows(rows);
	const { drift } = projectWithDrift(deps, graph, classified.envelopeEvents, options.nowMs);
	const entries = classified.entries.filter((entry) => entry.node_id === nodeId);
	const markers = classified.markers.filter((marker) => marker.node_id === nodeId);
	return {
		graph_id: graph.graph_id,
		node_id: nodeId,
		entries,
		layers: layerStatuses(entries, markers),
		unclassified: classified.unclassified,
		refused_transitions: classified.refusedTransitions,
		rows: { returned: rows.length, cap: options.rowCap, cap_reached: rows.length >= options.rowCap },
		drift,
		latency: latencySince(clock, started),
	};
}
