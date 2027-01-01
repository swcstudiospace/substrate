/** Shared by the governance tests: a service answered from memory, over the engine's in-memory store. */
import type { SQL } from "bun";
import { loadConfig, type SubstrateConfig } from "../../../config.ts";
import { InMemoryHtilBusDriver, type HtilQuestionRow } from "../../../loop-htil-bus.ts";
import type { Substrate } from "../../../service.ts";
import { stub } from "../../../test-support.ts";
import type { EventInput, GraphNode, GraphView, MemoryEntry, NodeState, SubstrateEvent, Surface } from "../../../types.ts";
import { testHarness } from "../../engine/testing.ts";
import { WRITER_FIELD, type Actor, type ServerContext } from "../../engine/types.ts";
import type { GovernancePorts } from "./common.ts";
import { governanceModules } from "./index.ts";

export const actor = (surface: Surface, isOperator = false): Actor => ({ surface, isOperator, isServer: false });
export const omp = actor("omp");
export const codex = actor("codex");
export const claude = actor("claude-code");
export const operator = actor("cursor", true);
export const operator2 = actor("muse", true);
export const server: Actor = { surface: "substrate", isOperator: false, isServer: true };
export const START = Date.parse("2026-01-10T00:00:00.000Z");

export function node(graphId: string, nodeId: string, over: Partial<GraphNode> = {}): GraphNode {
	return { graph_id: graphId, node_id: nodeId, linear_issue_id: null, linear_identifier: null, notion_page: null, state: "started", claimed_by: null, claimed_at: null, claim_session: null, lease_id: null, lease_expires_at: null, lease_heartbeat_at: null, lease_epoch: 1, ...over };
}

let sequence = 0;
export function ledgerEvent(fields: { surface?: Surface; writer?: Surface | "server"; kind?: SubstrateEvent["kind"]; graph_id?: string; session_id?: string; payload?: Record<string, unknown>; ts?: string }): SubstrateEvent {
	sequence += 1;
	const payload = { ...fields.payload, ...(fields.writer === undefined ? {} : { [WRITER_FIELD]: fields.writer }) };
	const action = fields.payload?.["action"];
	return { id: `evt-gov-${sequence}`, ts: fields.ts ?? new Date(START + sequence).toISOString(), surface: fields.surface ?? "omp", session_id: fields.session_id ?? null, graph_id: fields.graph_id ?? null, node_id: null, linear_identifier: null, step: null, repo: null, branch: null, actor: "agent", kind: fields.kind ?? "note", summary: "test event", payload, ...(typeof action === "string" ? { action } : {}), hash: "0".repeat(64), prev: null };
}

export function world(options: { ports?: GovernancePorts; substrate?: Partial<Substrate>; config?: Partial<SubstrateConfig> } = {}) {
	let ms = START;
	const now = () => new Date(ms);
	const bus = new InMemoryHtilBusDriver();
	const graphs = new Map<string, GraphView>();
	const memory: MemoryEntry[] = [];
	const teachables: MemoryEntry[] = [];
	const ledger: SubstrateEvent[] = [];
	/** Set to make the server's own writes fail. */
	const faults = { memory: false, emit: false };
	const hooks: { onWrite?: (scope: string) => void } = {};

	const write = (entry: Partial<MemoryEntry> & { scope: string; text: string }): MemoryEntry => {
		sequence += 1;
		const stored = { id: `mem-${sequence}`, kind: "fact", writer: "omp", actor: "agent", trust: "observed", ttl: "permanent", created: now().toISOString(), version: 1, entry_hash: "h", needs_reverification: false, ...entry } as MemoryEntry;
		for (const old of memory) if (stored.subject !== undefined && old.scope === stored.scope && old.subject === stored.subject && old.superseded_by === undefined) old.superseded_by = stored.id;
		memory.unshift(stored);
		return stored;
	};

	/** Answers the one query the features make of `memory_entries`: live entries naming a digest. */
	const sql = stub<SQL>((_strings: TemplateStringsArray, digest: string) =>
		Promise.resolve(memory.filter((entry) => entry.superseded_by === undefined && (entry.text.includes(digest) || entry.subject?.includes(digest) === true)).map((entry) => ({ id: entry.id }))));

	const substrate = stub<Substrate>({
		getGraph: async (id: string) => graphs.get(id) ?? null,
		searchMemoryPage: async (request: { scope?: string; query?: string; subject_prefix?: string; include_superseded?: boolean }) => ({
			entries: memory.filter(
				(entry) =>
					(request.scope === undefined || entry.scope === request.scope) &&
					(request.include_superseded === true || entry.superseded_by === undefined) &&
					(request.subject_prefix === undefined || entry.subject?.startsWith(request.subject_prefix) === true) &&
					entry.text.includes(request.query ?? ""),
			),
			next: null,
		}),
		writeMemory: async (request: { scope: string; text: string; subject?: string; idempotency_key?: string; kind: MemoryEntry["kind"]; writer: Surface }) => {
			if (faults.memory) return { outcome: "denied", reason: "gate", verified_persisted: false };
			const entry = memory.find((item) => request.idempotency_key !== undefined && item.idempotency_key === request.idempotency_key) ?? write(request);
			hooks.onWrite?.(request.scope);
			return { outcome: "accepted", reason: "ok", verified_persisted: true, entry };
		},
		emit: async (input: EventInput, emitted: { writer?: Surface | "server" } = {}) => {
			const event = ledgerEvent({ ts: now().toISOString(), ...(emitted.writer === undefined ? {} : { writer: emitted.writer }), ...(input.graph_id == null ? {} : { graph_id: input.graph_id }), ...(input.session_id == null ? {} : { session_id: input.session_id }), ...(input.payload === undefined ? {} : { payload: input.payload }) });
			if (!faults.emit) ledger.push(event);
			return { event, stored: !faults.emit };
		},
		blackboardPost: async (surface: Surface, input: { board: string; kind: MemoryEntry["kind"]; text: string; subject?: string }) => ({
			status: 200,
			body: { ok: true, entry_id: write({ scope: input.board, kind: input.kind, text: input.text, writer: surface, ...(input.subject === undefined ? {} : { subject: input.subject }) }).id },
		}),
		teachablesForSurface: async (surface: string) => teachables.filter((entry) => entry.writer === surface && entry.superseded_by === undefined),
		...options.ports,
		...options.substrate,
	});
	const config = options.config ?? {};
	const harness = testHarness(governanceModules({ htil: () => bus }), { now, ledger, substrate, config, sql });

	const setGraph = (id: string, nodes: GraphNode[], over: Partial<GraphView> = {}): void => {
		graphs.set(id, { graph_id: id, notion_task_page: null, repo: null, branch: null, surface: null, status: null, pr_url: null, created: new Date(START).toISOString(), updated: null, nodes, steps: [], edges: [], ...over });
	};
	const setState = (graphId: string, nodeId: string, state: NodeState): void => {
		const found = graphs.get(graphId)?.nodes.find((item) => item.node_id === nodeId);
		if (found !== undefined) found.state = state;
	};
	const ask = async (row: Partial<HtilQuestionRow> & { question_id: string }): Promise<HtilQuestionRow> => {
		const at = now().toISOString();
		const full: HtilQuestionRow = { fingerprint: "a".repeat(64), project: "p", graph_id: "g1", node_id: "n1", correlation_id: null, header: "Ship", question: "Ship it?", why: null, options: [{ label: "yes" }, { label: "no" }], default_answer: null, blocking: true, severity: "normal", status: "open", asked_at: at, due_at: at, askers: [{ project: "p", graph_id: "g1", node_id: "n1", question_id: row.question_id, asked_at: at }], answer: null, answered_by: null, answered_at: null, expired_at: null, created_at: at, updated_at: at, ...row };
		if (!(await bus.insertQuestion(full))) await bus.updateQuestion(full);
		return full;
	};
	/** Stores the answer on the bus with the note the server stamps for the surface that submitted it. */
	const answer = async (questionId: string, value: string, by: Surface, writer: Surface = by): Promise<void> => {
		const row = await bus.getQuestion(questionId);
		if (row === null) return;
		await bus.updateQuestion({ ...row, status: "answered", answer: value, answered_by: by, answered_at: now().toISOString() });
		ledger.push(ledgerEvent({ writer, session_id: `htil:${questionId}`, payload: { action: "loop.htil.answer", question_id: questionId, answer: value }, ts: now().toISOString() }));
	};
	const context: ServerContext = { features: harness.features, lock: harness.lock, deps: { substrate, config: { ...loadConfig({}), ...config }, sql: null, now, ledger: async () => ledger } };
	return {
		harness,
		bus,
		memory,
		teachables,
		ledger,
		faults,
		hooks,
		write,
		setGraph,
		setState,
		ask,
		answer,
		context,
		now,
		advance: (seconds: number) => {
			ms += seconds * 1000;
		},
	};
}

export async function stateOf(w: ReturnType<typeof world>, feature: `CF-GOVERNANCE-${string}`, key: string): Promise<string | undefined> {
	return (await w.harness.features.get(feature, key))?.state;
}
