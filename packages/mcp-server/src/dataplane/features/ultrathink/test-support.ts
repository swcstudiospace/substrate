/** A plan world for the ultrathink tests: graphs, reported ledger facts, a clock and the service calls the features make. */
import { eventHash } from "../../../event.ts";
import type { EmitOptions, Substrate } from "../../../service.ts";
import type { EventInput, GraphNode, GraphView, SubstrateEvent, Surface } from "../../../types.ts";
import { WRITER_FIELD, type Actor, type FeatureId, type FeatureRecord, type Outcome, type Writer } from "../../engine/types.ts";
import { testHarness } from "../../engine/testing.ts";
import { ULTRATHINK_MODULES } from "./index.ts";

export const OWNER: Actor = { surface: "omp", isOperator: false, isServer: false };
export const EXECUTOR: Actor = { surface: "codex", isOperator: false, isServer: false };
export const REVIEWER: Actor = { surface: "cursor", isOperator: false, isServer: false };
export const OPERATOR: Actor = { surface: "claude-code", isOperator: true, isServer: false };

export const PLAN = "ut-plan-0000000a";
export const REPO = "swcstudiospace/example";

export function node(id: string, over: Partial<GraphNode> = {}): GraphNode {
	return {
		graph_id: PLAN,
		node_id: id,
		linear_issue_id: null,
		linear_identifier: null,
		notion_page: null,
		state: "unstarted",
		claimed_by: null,
		claimed_at: null,
		claim_session: null,
		lease_id: null,
		lease_expires_at: null,
		lease_heartbeat_at: null,
		lease_epoch: 0,
		...over,
	};
}

export interface ReportOver {
	readonly surface?: Surface;
	/** Who the server stamped as appending it; default the event's surface, null for an unstamped event. */
	readonly writer?: Writer | null;
	readonly graph?: string;
	readonly node?: string;
	readonly repo?: string;
	readonly kind?: SubstrateEvent["kind"];
	readonly session?: string;
	readonly payload?: Record<string, unknown>;
}

export function world() {
	let clock = Date.parse("2026-12-28T10:00:00.000Z");
	const graphs = new Map<string, GraphView>();
	const ledger: SubstrateEvent[] = [];
	const claims = new Map<string, string>();
	const forgotten: string[][] = [];
	let failing = 0;
	let sequence = 0;

	const report = (action: string | null, over: ReportOver = {}): SubstrateEvent => {
		sequence += 1;
		const writer = over.writer === undefined ? (over.surface ?? "omp") : over.writer;
		const unsigned: Omit<SubstrateEvent, "hash"> = {
			id: `evt-${sequence}`,
			ts: new Date(clock).toISOString(),
			surface: over.surface ?? "omp",
			session_id: over.session ?? null,
			graph_id: over.graph ?? PLAN,
			node_id: over.node ?? null,
			linear_identifier: null,
			step: null,
			repo: over.repo ?? null,
			branch: null,
			actor: "agent",
			kind: over.kind ?? "note",
			summary: action ?? "event",
			payload: { ...over.payload, ...(writer === null ? {} : { [WRITER_FIELD]: writer }) },
			prev: null,
			...(action === null ? {} : { action }),
		};
		const event = { ...unsigned, hash: eventHash(unsigned) };
		ledger.unshift(event);
		return event;
	};

	const graph = (id: string, nodes: GraphNode[], over: { surface?: Surface; edges?: Array<[string, string]> } = {}): GraphView => {
		const view: GraphView = {
			graph_id: id,
			notion_task_page: null,
			repo: null,
			branch: null,
			surface: over.surface ?? "omp",
			status: null,
			pr_url: null,
			created: null,
			updated: null,
			nodes: nodes.map((entry) => ({ ...entry, graph_id: id })),
			steps: [],
			// [dependent, dependency]
			edges: (over.edges ?? []).map(([from_node, to_node]) => ({ graph_id: id, from_node, to_node, kind: "requires" })),
		};
		graphs.set(id, view);
		return view;
	};

	const substrate: Partial<Substrate> = {
		getGraph: async (id: string) => graphs.get(id) ?? null,
		writeMemory: async (request) => {
			const subject = `${request.scope}|${request.subject ?? ""}`;
			const holder = claims.get(subject);
			const key = request.idempotency_key ?? "";
			const accepted = holder === undefined || holder === key;
			if (accepted) claims.set(subject, key);
			return {
				outcome: accepted ? "accepted" : "conflict",
				reason: accepted ? "stored" : "version-conflict",
				remedy: "",
				verified_persisted: accepted,
				idempotency_key: key,
				writer: String(request.writer),
			};
		},
		memoryForget: async (request) => {
			forgotten.push(request.entry_ids);
			return {
				forget_id: "forget-1",
				marker: "forgotten:forget-1",
				reason: request.reason,
				at: new Date(clock).toISOString(),
				entry_count: request.entry_ids.length,
				counts: { marked: request.entry_ids.length - failing, already_forgotten: 0, already_superseded: 0, missing: failing },
				plane: {} as never,
				plane_pending: 0,
				entries: [],
				ledger: { emitted: true, idempotency_key: "forget-1" },
			};
		},
		emit: async (input: EventInput, options: EmitOptions = {}) => {
			report(input.action ?? null, { surface: input.surface, writer: options.writer ?? null, ...(input.graph_id === undefined ? {} : { graph: input.graph_id }), payload: input.payload ?? {} });
			return {} as never;
		},
		reapExpiredLeases: async () => {
			for (const view of graphs.values()) {
				for (const entry of view.nodes) {
					if (entry.lease_expires_at !== null && Date.parse(entry.lease_expires_at) <= clock) Object.assign(entry, { claimed_by: null, lease_expires_at: null });
				}
			}
			return [];
		},
	};

	const harness = testHarness(ULTRATHINK_MODULES, { ledger, substrate, now: () => new Date(clock) });

	return {
		harness,
		graph,
		report,
		claims,
		forgotten,
		ledger,
		/** Makes `memoryForget` report this many entries as not found. */
		loseEntries: (count: number) => {
			failing = count;
		},
		advance: (seconds: number) => {
			clock += seconds * 1000;
		},
		/** A lease that lapses `seconds` from now. */
		leased: (id: string, holder: Surface, seconds = 600, over: Partial<GraphNode> = {}): GraphNode =>
			node(id, { claimed_by: holder, lease_expires_at: new Date(clock + seconds * 1000).toISOString(), state: "started", ...over }),
	};
}

export function record<D>(outcome: Outcome<D>): FeatureRecord<D> {
	if (!outcome.ok) throw new Error(`${outcome.code}: ${outcome.error}`);
	return outcome.record;
}

export async function stateOf(harness: ReturnType<typeof world>["harness"], feature: FeatureId, key: string): Promise<string | undefined> {
	return (await harness.features.get(feature, key))?.state;
}
