/**
 * The per-project recall suites (KB Module Programme Wave 2): the acceptance instrument for
 * ingestion. Each suite holds ground-truth probes for one project — a question and the terms a
 * real answer's retrieved context must contain — written from facts in that project's own
 * documentation, the material Wave 3 ingests. A suite passes only when every probe's context
 * comes back carrying its terms and no degraded-extraction sentinel.
 *
 * The sabotage properties are part of the contract and are tested: against an empty corpus every
 * suite fails (no context, or context without the terms), and a blanked extraction — a context
 * carrying the `<|COMPLETE|>` sentinel — fails every probe it touches, named as degraded. A suite
 * that could pass over an empty or degraded corpus would prove nothing, so it cannot.
 *
 * Probes run through the plane's graph query path (hybrid, context-only), the same path
 * `docs_lightrag_query` serves. Term matching is case-insensitive over the joined context text.
 * token-optimisation's suite is deliberately smaller: its documented surface is smaller (the
 * Wave 1 forensic found ten reflect documents and no knowledge base), and a suite padded with
 * guesses would fail honest corpora.
 */
import type { LightragConfig } from "../config.ts";
import type { FetchLike } from "../planes/lightrag.ts";
import { queryWithGraph } from "../planes/lightrag.ts";
import { EXTRACTION_SENTINELS } from "./extraction-audit.ts";

/** One ground-truth probe: the question, and the terms (case-insensitive) its context must contain. */
export interface RecallProbe {
	id: string;
	question: string;
	mustContain: readonly string[];
}

/** One project's suite. `repo` is the corpus repository name the project's documents ingest under. */
export interface RecallSuite {
	project: string;
	repo: string;
	probes: readonly RecallProbe[];
}

export const RECALL_SUITES: readonly RecallSuite[] = [
	{
		project: "ultrathink",
		repo: "claude-ultrathink",
		probes: [
			{
				id: "ultrathink-uplift",
				question: "How does Ultrathink uplift a prompt into an XML specification and a Graph of Thought?",
				mustContain: ["xml", "graph of thought"],
			},
			{
				id: "ultrathink-graph-nodes",
				question: "What is a Graph of Thought in Ultrathink, and how are its nodes and edges used in planning?",
				mustContain: ["nodes", "edges"],
			},
			{
				id: "ultrathink-mcp",
				question: "How does a client drive an Ultrathink planning session through its MCP server?",
				mustContain: ["mcp", "session"],
			},
		],
	},
	{
		project: "substrate",
		repo: "agent-substrate",
		probes: [
			{
				id: "substrate-adr-0004",
				question: "What store roles does ADR 0004 assign to TimescaleDB, GreptimeDB, DragonflyDB and Hindsight?",
				mustContain: ["greptime", "timescale"],
			},
			{
				id: "substrate-adr-0006",
				question: "What may a Solana devnet anchor contain under ADR 0006, and what must it never contain?",
				mustContain: ["memo"],
			},
			{
				id: "substrate-event-kinds",
				question: "How are new event concepts added to the substrate event fabric without new event kinds?",
				mustContain: ["note", "payload"],
			},
		],
	},
	{
		project: "swarm",
		repo: "agent-swarm",
		probes: [
			{
				id: "swarm-steering",
				question: "Does agent-swarm spawn subagents itself, or does the host spawn them while swarm steers via a before_agent_start classifier?",
				mustContain: ["before_agent_start"],
			},
			{
				id: "swarm-waves",
				question: "How does agent-swarm parallelise work across its scheduler?",
				mustContain: ["wave"],
			},
			{
				id: "swarm-pyo3",
				question: "How does the Rust code in agent-swarm reach the Python runtime?",
				mustContain: ["pyo3"],
			},
		],
	},
	{
		project: "realm",
		repo: "agent-realm",
		probes: [
			{
				id: "realm-rcap2",
				question: "How does Realm rcap2 capability attach work with the SIWS challenge and UCAN tokens?",
				mustContain: ["ucan", "siws"],
			},
			{
				id: "realm-checkpoint",
				question: "What does a Realm checkpoint capture, and how is the checkpoint chain anchored?",
				mustContain: ["checkpoint"],
			},
			{
				id: "realm-sandboxes",
				question: "How are Realm sandboxes created, run and torn down for a project?",
				mustContain: ["sandbox"],
			},
		],
	},
	{
		project: "token-optimisation",
		repo: "token-optimisation",
		probes: [
			{
				id: "tokenopt-purpose",
				question: "What does the token-optimisation plugin do to reduce token usage in agent sessions?",
				mustContain: ["token"],
			},
			{
				id: "tokenopt-context",
				question: "How does token-optimisation reduce the context or token cost of a session in practice?",
				mustContain: ["token", "context"],
			},
		],
	},
	{
		project: "ompos",
		repo: "OmpOS",
		probes: [
			{
				id: "ompos-phase-99",
				question: "What did Autonogrammer Phase 99 add to the chat UI, including the Planner panel?",
				mustContain: ["planner"],
			},
			{
				id: "ompos-plan-gate",
				question: "How does the Autonogrammer plan mode gate work before a plan is submitted?",
				mustContain: ["approve"],
			},
			{
				id: "ompos-realm-machine",
				question: "What is the Realm Machine in Autonogrammer, and how is it addressed on the network?",
				mustContain: ["tailscale"],
			},
		],
	},
];

/** Why one probe failed; `pass` carries no reasons. */
export type RecallFailure = "probe-error" | "degraded-extraction" | "missing-terms" | "empty-context";

export interface RecallProbeResult {
	id: string;
	pass: boolean;
	failures: RecallFailure[];
	/** The required terms the context did not contain (for `missing-terms`). */
	missing: string[];
	/** The probe's transport reason (for `probe-error`). */
	reason: string | null;
}

export interface RecallSuiteResult {
	project: string;
	pass: boolean;
	probes: RecallProbeResult[];
}

/** Score one probe's context text: sentinel first, then emptiness, then the required terms. */
export function scoreRecallContext(probe: RecallProbe, contextText: string): RecallProbeResult {
	if (EXTRACTION_SENTINELS.some((marker) => contextText.includes(marker))) {
		return { id: probe.id, pass: false, failures: ["degraded-extraction"], missing: [], reason: null };
	}
	if (contextText.trim().length === 0) {
		return { id: probe.id, pass: false, failures: ["empty-context"], missing: [...probe.mustContain], reason: null };
	}
	const haystack = contextText.toLowerCase();
	const missing = probe.mustContain.filter((term) => !haystack.includes(term.toLowerCase()));
	if (missing.length > 0) {
		return { id: probe.id, pass: false, failures: ["missing-terms"], missing, reason: null };
	}
	return { id: probe.id, pass: true, failures: [], missing: [], reason: null };
}

/** Run one suite's probes through the plane's graph query path, sequentially (the bridge queue is two workers). */
export async function runRecallSuite(
	config: LightragConfig,
	suite: RecallSuite,
	fetchImpl: FetchLike = fetch,
	timeoutMs = 150_000,
): Promise<RecallSuiteResult> {
	const results: RecallProbeResult[] = [];
	for (const probe of suite.probes) {
		const answered = await queryWithGraph(config, probe.question, fetchImpl, { mode: "hybrid", topK: 5, timeoutMs });
		if (!answered.ok) {
			results.push({ id: probe.id, pass: false, failures: ["probe-error"], missing: [], reason: answered.reason });
			continue;
		}
		results.push(scoreRecallContext(probe, answered.chunks.map((chunk) => chunk.content).join("\n")));
	}
	return { project: suite.project, pass: results.every((result) => result.pass), probes: results };
}
