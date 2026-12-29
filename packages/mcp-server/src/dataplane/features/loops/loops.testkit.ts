/** Fixtures for the loops tests: a movable clock, stamped ledger events and graphs. */
import type { Substrate } from "../../../service.ts";
import type { GraphNode, GraphView, SubstrateEvent, Surface } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import { type Actor, type FeatureModule, type ServerContext, type TestHarnessOptions, WRITER_FIELD, type Writer } from "../../engine/types.ts";

export const who = (surface: string, isOperator = false): Actor => ({ surface: surface as Surface, isOperator, isServer: false });
export const operator = who("codex", true);
export const runner = who("claude-code");
export const peer = who("cursor");

export function graph(graphId: string, nodes: readonly Partial<GraphNode>[], repo: string | null = null): GraphView {
	const blank: GraphNode = { graph_id: graphId, node_id: "n1", linear_issue_id: null, linear_identifier: null, notion_page: null, state: "started", claimed_by: null, claimed_at: null, claim_session: null, lease_id: null, lease_expires_at: null, lease_heartbeat_at: null, lease_epoch: 0 };
	return { graph_id: graphId, notion_task_page: null, repo, branch: null, surface: null, status: null, pr_url: null, created: null, updated: null, nodes: nodes.map((node) => ({ ...blank, ...node })), steps: [], edges: [] };
}

export function world(modules: readonly FeatureModule[], options: { substrate?: Partial<Substrate>; config?: TestHarnessOptions["config"] } = {}) {
	let time = Date.parse("2026-01-01T00:00:00.000Z");
	let sequence = 0;
	const ledger: SubstrateEvent[] = [];
	const graphs = new Map<string, GraphView>();
	const substrate = { getGraph: async (id: string) => graphs.get(id) ?? null, listDeadLetters: () => ({ dead_letters: [], count: 0 }), ...options.substrate } as Partial<Substrate>;
	let captured: ServerContext | undefined;
	// The harness hands its server context only to modules: the first module's observer keeps it for the exported helpers.
	const probed = modules.map((module, index): FeatureModule => {
		if (index !== 0) return module;
		const { observe } = module;
		return {
			...module,
			observe: {
				wants: (event) => event.id === "probe" || (observe?.wants(event) ?? false),
				handle: async (event, context) => {
					if (event.id === "probe") captured = context;
					else await observe?.handle(event, context);
				},
			},
		};
	});
	const harness = testHarness(probed, { ledger, now: () => new Date(time), substrate, ...(options.config === undefined ? {} : { config: options.config }) });

	/** Appends an event to the ledger without delivering it to observers. */
	const append = (fields: Partial<SubstrateEvent> & { payload: Record<string, unknown> }, writer: Writer | null = "claude-code" as Surface): SubstrateEvent => {
		sequence += 1;
		const event: SubstrateEvent = {
			id: `evt_${String(sequence).padStart(8, "0")}`,
			ts: new Date(time).toISOString(),
			surface: writer === null || writer === "server" ? "substrate" : writer,
			session_id: null,
			graph_id: null,
			node_id: null,
			linear_identifier: null,
			step: null,
			repo: null,
			branch: null,
			actor: "agent",
			kind: "note",
			summary: "",
			hash: "",
			prev: null,
			...fields,
			payload: writer === null ? fields.payload : { ...fields.payload, [WRITER_FIELD]: writer },
		};
		ledger.push(event);
		return event;
	};
	const transition = (graphId: string, nodeId: string, seq: number, from: string, to: string, writer: Surface = "claude-code" as Surface, sessionId: string | null = null): SubstrateEvent =>
		append({ graph_id: graphId, node_id: nodeId, session_id: sessionId, payload: { action: "loop.transition", schema_version: "1", correlation_id: "run-1", idempotency_key: `${graphId}:${nodeId}:${seq}:${to}`, graph_id: graphId, node_id: nodeId, from_state: from, to_state: to, actor: writer, evidence_refs: [], wall_ts: new Date(time).toISOString(), seq, phase: "execute" } }, writer);

	/** A server context for exported gates, over the harness's own ledger reads. */
	const server = async (): Promise<ServerContext> => {
		if (captured === undefined) {
			await harness.observe({ id: "probe", ts: new Date(0).toISOString(), surface: "substrate", session_id: null, graph_id: null, node_id: null, linear_identifier: null, step: null, repo: null, branch: null, actor: "agent", kind: "note", summary: "", payload: {}, hash: "", prev: null });
		}
		if (captured === undefined) throw new Error("no server context");
		return { deps: captured.deps, lock: captured.lock, features: harness.features };
	};
	return {
		harness,
		ledger,
		graphs,
		append,
		transition,
		server,
		advance: (seconds: number) => {
			time += seconds * 1000;
		},
		now: () => new Date(time),
	};
}
