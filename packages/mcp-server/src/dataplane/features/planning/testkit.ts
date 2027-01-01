/** Fakes of the service methods the planning features call, for their tests. */
import { HtilBus, InMemoryHtilBusDriver, type HtilBusOptions } from "../../../loop-htil-bus.ts";
import { redact } from "../../../redact.ts";
import type { Substrate } from "../../../service.ts";
import { stub } from "../../../test-support.ts";
import type { EventInput, GraphView, NodeState, SubstrateEvent, Surface } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import { stampWriter } from "../../engine/writer.ts";
import type { Actor, FeatureModule } from "../../engine/types.ts";

export const agent = (surface: Surface): Actor => ({ surface, isOperator: false, isServer: false });
export const operator = (surface: Surface): Actor => ({ surface, isOperator: true, isServer: false });

export interface SectionRow {
	readonly scope: string;
	readonly subject: string;
	readonly version: number;
	readonly text: string;
	readonly writer: string;
}

export interface GraphSeed {
	readonly repo?: string | null;
	readonly nodes: Record<string, NodeState | null>;
	readonly edges?: readonly [string, string, "requires" | "blocks" | "gated_by"][];
	readonly claimedBy?: Surface;
}

const subjectOf = (doc: string, section: string): string => `planning-doc:${doc}#${section}`;

export function world(modules: readonly FeatureModule[]) {
	let nowMs = Date.parse("2027-03-01T00:00:00.000Z");
	const now = (): Date => new Date(nowMs);
	const sections: SectionRow[] = [];
	const graphs = new Map<string, GraphView>();
	const ledger: SubstrateEvent[] = [];
	const driver = new InMemoryHtilBusDriver();
	const state = {
		conflicts: [] as unknown[],
		presence: "ok" as "ok" | "unavailable",
		continuum: new Map<string, { node_id: string; state: string; node_seq: number; ledger: string }[]>(),
		repairs: [] as string[],
		repairWorks: true,
		/** The nth section write from now throws once. */
		failWrite: 0,
		/** The next graph registration is stored and then the process "dies". */
		dieAfterRegister: false,
	};
	let sequence = 0;

	const standing = (scope: string, subject: string): SectionRow | undefined => sections.filter((row) => row.scope === scope && row.subject === subject).at(-1);
	const writeSection = (scope: string, doc: string, section: string, text: string, writer: string): number => {
		const version = (standing(scope, subjectOf(doc, section))?.version ?? 0) + 1;
		sections.push({ scope, subject: subjectOf(doc, section), version, text, writer });
		return version;
	};

	const setGraph = (graphId: string, seed: GraphSeed): void => {
		graphs.set(graphId, {
			graph_id: graphId,
			notion_task_page: null,
			repo: seed.repo === undefined ? null : seed.repo,
			branch: null,
			surface: null,
			status: null,
			pr_url: null,
			created: null,
			updated: null,
			nodes: Object.entries(seed.nodes).map(([node_id, nodeState]) => ({ graph_id: graphId, node_id, linear_issue_id: null, linear_identifier: null, notion_page: null, state: nodeState, claimed_by: seed.claimedBy ?? null, claimed_at: null, claim_session: null, lease_id: null, lease_expires_at: null, lease_heartbeat_at: null, lease_epoch: 0 })),
			steps: [],
			edges: (seed.edges ?? []).map(([from_node, to_node, kind]) => ({ graph_id: graphId, from_node, to_node, kind })),
		});
	};

	/** The fields of an event no caller sets. */
	const unset = () => ({ id: `evt_${sequence}`, ts: now().toISOString(), session_id: null, graph_id: null, node_id: null, linear_identifier: null, step: null, repo: null, branch: null, actor: "agent" as const, hash: `hash_${sequence}`, prev: null });

	/** Appends to the ledger, linked to its session's last event as the real hash chain is. */
	const heads = new Map<string | null, string>();
	const chain = (event: SubstrateEvent): void => {
		event.prev = heads.get(event.session_id) ?? null;
		heads.set(event.session_id, event.hash);
		ledger.push(event);
	};

	/** Appends a ledger event as a client door would: stamped with `writer`. */
	const record = (action: string, extra: Partial<SubstrateEvent> & { writer?: Surface | "server" | null; payload?: Record<string, unknown> } = {}): SubstrateEvent => {
		sequence += 1;
		const { writer = "claude-code", payload = {}, ...rest } = extra;
		const event: SubstrateEvent = {
			...unset(),
			surface: writer === null || writer === "server" ? "substrate" : writer,
			kind: "note",
			summary: action,
			action,
			...rest,
			payload: { action, ...payload, ...(writer === null ? {} : { substrate_writer: writer }) },
		};
		chain(event);
		return event;
	};

	const substrate = {
		/** A module's own appends land in the readable ledger, stamped as the ledger stamps them. */
		emit: async (input: EventInput, options: { writer?: Surface | "server" } = {}) => {
			sequence += 1;
			const stamped = stampWriter(input, options.writer);
			const blank = unset();
			const event: SubstrateEvent = {
				...blank,
				ts: stamped.ts ?? blank.ts,
				surface: stamped.surface,
				kind: stamped.kind,
				summary: stamped.summary,
				session_id: stamped.session_id ?? null,
				graph_id: stamped.graph_id ?? null,
				node_id: stamped.node_id ?? null,
				repo: stamped.repo ?? null,
				payload: stamped.payload ?? {},
				...(stamped.action === undefined ? {} : { action: stamped.action }),
			};
			chain(event);
			return { event, stored: true };
		},
		scopedGraphRefusal: async () => null,
		planningSectionRead: async (_surface: Surface, input: { scope: string; doc: string; section: string }) => {
			const row = standing(input.scope, subjectOf(input.doc, input.section));
			return row === undefined ? { status: 404, body: { ok: false } } : { status: 200, body: { ok: true, version: row.version, text: row.text, writer: row.writer } };
		},
		planningSectionWrite: async (surface: Surface, input: { scope: string; doc: string; section: string; text: string; expected_version?: number }) => {
			if (state.failWrite > 0 && --state.failWrite === 0) throw new Error("the process died");
			const current = standing(input.scope, subjectOf(input.doc, input.section))?.version;
			if (current !== input.expected_version) return { status: 409, body: { ok: false, error: "planning-conflict" } };
			// The store keeps a section trimmed and redacted.
			return { status: 200, body: { ok: true, version: writeSection(input.scope, input.doc, input.section, redact(input.text.trim()), surface) } };
		},
		planning: {
			sessions: async () => (state.presence === "ok" ? { state: "ok", clock: { state: "server" }, truncated: false, conflicts: state.conflicts, checkouts: [] } : { state: "unavailable", code: "presence-listing-failed" }),
			status: async () => ({ state: "disabled" }),
		},
		index: {
			getGraph: async (graphId: string) => graphs.get(graphId) ?? null,
			recentGraphs: async () => [...graphs.values()].map((graph) => ({ graph_id: graph.graph_id, repo: graph.repo })),
			htilBus: (options: HtilBusOptions) => new HtilBus(driver, options),
			searchMemoryPage: async (query: { scope: string; subjectPrefix: string }) => ({
				entries: sections.filter((row) => row.scope === query.scope && row.subject.startsWith(query.subjectPrefix)),
				next: null,
			}),
		},
		registerGraph: async (plan: { graph_id: string; repo?: string | null; status?: string; nodes: { node_id: string }[] }) => {
			setGraph(plan.graph_id, { repo: plan.repo ?? null, nodes: Object.fromEntries(plan.nodes.map((node) => [node.node_id, null])) });
			const graph = graphs.get(plan.graph_id);
			if (graph !== undefined) graph.status = plan.status ?? null;
			if (state.dieAfterRegister) {
				state.dieAfterRegister = false;
				throw new Error("the process died");
			}
			return graph;
		},
		graphContinuum: async (_surface: Surface, input: { graph_id: string }) => ({ status: 200, body: { nodes: state.continuum.get(input.graph_id) ?? [] } }),
		repairContinuumStore: async (input: { graphId: string; nodeId: string }) => {
			state.repairs.push(`${input.graphId}/${input.nodeId}`);
			if (state.repairWorks) for (const node of state.continuum.get(input.graphId) ?? []) if (node.node_id === input.nodeId) node.ledger = "agreed";
			return { ok: state.repairWorks };
		},
	};

	const config = {
		htil: { routing: true, escalation: false },
		tokens: new Map<string, Surface>([["t", "cursor"]]),
		operatorTokens: new Set(["t"]),
		verdicts: false,
		planningCheckouts: [] as { key: string; root: string }[],
	};
	const h = testHarness(modules, { now, ledger, substrate: stub<Substrate>(substrate), config });

	return {
		h,
		now,
		state,
		sections,
		graphs,
		ledger,
		driver,
		substrate,
		record,
		config,
		setGraph,
		writeSection,
		sectionText: (scope: string, doc: string, section: string) => standing(scope, subjectOf(doc, section))?.text,
		advance: (seconds: number) => {
			nowMs += seconds * 1000;
		},
		emittedActions: () => [...h.emitted.map((event) => event.action), ...ledger.map((event) => event.action)],
	};
}
