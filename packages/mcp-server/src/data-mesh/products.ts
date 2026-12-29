/**
 * The data mesh registry (v1.24 phase 170, MS-170-01..03): every dataset and event current, with the one product that owns it.
 *
 * A product names the writer of record (`authority`), the store that holds the record (docs/dataplane/planes.md; `files` for
 * repository files and server journals, `server` for server process state), the warehouse and ClickHouse tables, warehouse views, Redpanda topics and fabric subjects (exact or family, as `fabric/subjects.ts` declares
 * them) that carry it, and the MCP tool that reads it. `products.test.ts` fails when a declared topic, table, view or subject
 * has no owner, or two. Pure data.
 */
import { z } from "zod";

export const MESH_DOMAINS = ["cognition", "coordination", "knowledge", "ledger", "memory", "operations", "recall", "resources", "telemetry"] as const;
export type MeshDomain = (typeof MESH_DOMAINS)[number];

/** Where the record lives. Warehouse tables and views of another store's record are derived copies. */
export type MeshStore = "anda" | "clickhouse" | "databend" | "dragonfly" | "files" | "greptime" | "hindsight" | "nats" | "postgres" | "redpanda" | "server";

export interface DataProduct {
	id: string;
	domain: MeshDomain;
	/** The writer of record. */
	authority: string;
	store: MeshStore;
	tables: readonly string[];
	views: readonly string[];
	topics: readonly string[];
	subjects: readonly string[];
	/** Bumped when the product's shape changes in a way a reader must follow. */
	contractVersion: number;
	readers: readonly string[];
	/** The MCP tool that reads it, or null when no tool does. */
	readTool: string | null;
}

type Declaration = Pick<DataProduct, "id" | "domain" | "authority" | "store" | "readers" | "readTool"> & Partial<Pick<DataProduct, "tables" | "views" | "topics" | "subjects" | "contractVersion">>;

const product = ({ tables = [], views = [], topics = [], subjects = [], contractVersion = 1, ...rest }: Declaration): DataProduct => ({ ...rest, tables, views, topics, subjects, contractVersion });

export const DATA_PRODUCTS: readonly DataProduct[] = [
	product({ id: "ledger-events", domain: "ledger", authority: "substrate server ledger writer (greptime.ts)", store: "greptime", readers: ["verify", "warehouse sync", "event subscribers"], readTool: "events_query", tables: ["wh_events"], views: ["wh_v_steering", "wh_v_resource_usage", "wh_v_error_burn", "wh_v_ledger_chain", "wh_v_swarm_handoffs", "wh_v_anda_formation_health", "wh_v_anda_sessions"], topics: ["fabric-cdc.ledger"], subjects: ["fabric.ledger.event.", "fabric.view."] }),
	product({ id: "ledger-anchors", domain: "ledger", authority: "anchor job (anchor.ts, substrate-anchor.timer)", store: "greptime", readers: ["checkpoint verification", "warehouse sync", "Superset"], readTool: "checkpoint_verify", tables: ["wh_anchors"], views: ["wh_v_anchor_coverage", "wh_v_anchor_event_gap", "wh_v_anchor_trend"], subjects: ["fabric.ledger.anchor.sent", "fabric.ledger.anchor.failed"] }),
	product({ id: "leases", domain: "coordination", authority: "substrate server lease operations", store: "postgres", readers: ["agent surfaces", "dispatcher"], readTool: "graph_get", topics: ["fabric-cdc.lease"], subjects: ["fabric.lease.claim", "fabric.lease.heartbeat", "fabric.lease.review", "fabric.lease.release", "fabric.lease.reap", "fabric.lease.expire"] }),
	product({ id: "task-graph", domain: "coordination", authority: "substrate server graph index; intent from Linear", store: "postgres", readers: ["agent surfaces", "dispatcher", "Superset"], readTool: "graph_get", tables: ["wh_graph_nodes", "wh_graph_edges", "wh_graph_steps"], views: ["wh_v_graph_open_leases", "wh_v_loop_coverage", "wh_v_graph_blocked", "wh_v_lease_turnover", "wh_v_graph_progress"] }),
	product({ id: "gpc-transitions", domain: "coordination", authority: "substrate server GPC ledger (gpc/ledger.ts), required under SUBSTRATE_GPC", store: "databend", readers: ["GPC runtime"], readTool: null, tables: ["continuum_transitions"], subjects: ["fabric.gpc.transition."] }),
	product({ id: "phase-state", domain: "coordination", authority: ".planning phase CONTEXT, PLAN and SUMMARY files", store: "files", readers: ["warehouse sync"], readTool: null, tables: ["wh_phase_state"] }),
	product({ id: "memory", domain: "memory", authority: "substrate server accepted memory writes", store: "postgres", readers: ["recall planes", "Hindsight retain", "warehouse sync"], readTool: "memory_search", tables: ["wh_memory"], views: ["wh_v_memory_recent", "wh_v_contradictions", "wh_v_memory_clusters", "wh_v_memory_health"] }),
	product({ id: "memory-banks", domain: "memory", authority: "Hindsight retain and consolidation", store: "hindsight", readers: ["recall planes", "warehouse sync"], readTool: "memory_bank_list", tables: ["wh_hindsight_bank_stats"], views: ["wh_v_hindsight_bank_trend"] }),
	product({ id: "resources", domain: "resources", authority: "SKILL.md files under the skills root and the tool registrations in mcp.ts", store: "files", readers: ["warehouse search", "Superset"], readTool: "warehouse_search", tables: ["wh_resources"], views: ["wh_v_resource_stale"] }),
	product({ id: "documents", domain: "knowledge", authority: "document index ingest (docs-ingest.ts)", store: "postgres", readers: ["agent surfaces", "Anda doc formation"], readTool: "docs_search", subjects: ["fabric.anda.docs.observe"] }),
	product({ id: "repository-docs", domain: "knowledge", authority: "repository docs/ and .planning markdown files", store: "files", readers: ["warehouse search", "Superset"], readTool: "warehouse_search", tables: ["wh_docs"], views: ["wh_v_corpus_lag", "wh_v_docs_provenance_gap"] }),
	product({ id: "anda-cognition", domain: "cognition", authority: "Anda Brain and Nexus", store: "anda", readers: ["recall"], readTool: "memory_recall" }),
	product({ id: "anda-recall-runs", domain: "cognition", authority: "substrate server composed recall (anda_recall_runs)", store: "greptime", readers: ["warehouse sync", "Superset"], readTool: null, tables: ["wh_anda_recall_runs"], views: ["wh_v_anda_recall_trend", "wh_v_anda_recall_sources", "wh_v_anda_recall_perf"] }),
	product({ id: "anda-settlements", domain: "cognition", authority: "settlement note events in the ledger", store: "greptime", readers: ["warehouse sync", "Superset"], readTool: null, tables: ["wh_anda_settlements"], views: ["wh_v_anda_settlement_lag"] }),
	product({ id: "anda-relations", domain: "cognition", authority: "substrate server relation writes (planes/relations.ts) to the Hindsight relations bank", store: "hindsight", readers: ["warehouse sync"], readTool: null, tables: ["wh_anda_relations"] }),
	product({ id: "anda-journals", domain: "cognition", authority: "substrate server Anda wiring and FSM journals (/var/lib/substrate/anda-*.jsonl)", store: "files", readers: ["warehouse sync", "Superset"], readTool: null, tables: ["wh_anda_formation", "wh_anda_formation_dead", "wh_anda_formation_queue", "wh_anda_salience", "wh_anda_fsm_transitions"], views: ["wh_v_handoff_formation"] }),
	product({ id: "anda-lifecycle", domain: "cognition", authority: "substrate server Anda lifecycle counters, sampled from /healthz", store: "server", readers: ["warehouse sync", "Superset"], readTool: null, tables: ["wh_anda_fsm_snapshots"], views: ["wh_v_anda_nexus_trend"] }),
	product({ id: "anda-decisions", domain: "cognition", authority: "substrate server decision ledger (anda/decision-events.ts)", store: "greptime", readers: ["decision verification", "Superset"], readTool: null, tables: ["wh_anda_decisions"], views: ["wh_v_anda_decisions_daily"], subjects: ["fabric.anda.decision.ledgered", "fabric.anda.decision.failed"] }),
	product({ id: "recall-telemetry", domain: "telemetry", authority: "server recall path (recall-telemetry.ts)", store: "clickhouse", readers: ["ClickHouse sink", "attribution reports", "anomaly detector", "Superset"], readTool: null, tables: ["substrate_recall_events"], topics: ["fabric-telemetry.recall"] }),
	product({ id: "tool-telemetry", domain: "telemetry", authority: "server tool dispatch (tool-telemetry.ts)", store: "clickhouse", readers: ["ClickHouse sink", "Superset"], readTool: null, tables: ["substrate_tool_events"], topics: ["fabric-telemetry.tool"] }),
	product({ id: "tool-receipts", domain: "telemetry", authority: "substrate server tool receipts", store: "postgres", readers: ["warehouse sync", "Superset"], readTool: null, tables: ["wh_tool_call_receipts"], views: ["wh_v_tool_calls_daily"] }),
	product({ id: "recall-signals", domain: "recall", authority: "server recall path (replay, prefetch, feedback)", store: "redpanda", readers: ["replay tooling", "cache prefetch"], readTool: null, topics: ["fabric-cdc.recall"], subjects: ["fabric.learn.prefetch", "fabric.recall.feedback"] }),
	product({ id: "alerts", domain: "operations", authority: "substrate server monitors and the Superset alert bridge", store: "nats", readers: ["operators", "steering"], readTool: null, topics: ["fabric-cdc.alert"], subjects: ["fabric.alert.superset.fired", "fabric.alert.anchor.gap", "fabric.alert.audit.unwritten", "fabric.alert.consumer.lag", "fabric.alert.consolidation.failed", "fabric.alert.anomaly", "fabric.alert.ledger", "fabric.alert.recall", "fabric.alert.sequence.gap"] }),
	product({ id: "dead-letters", domain: "operations", authority: "fabric consumers", store: "nats", readers: ["operators"], readTool: null, subjects: ["fabric.dlq."] }),
	product({ id: "warehouse-sync", domain: "operations", authority: "warehouse sync (scripts/databend-sync.ts)", store: "databend", readers: ["operators", "Superset"], readTool: "warehouse_coverage", tables: ["wh_sync_runs"], views: ["wh_v_sync_lag"] }),
	product({ id: "warehouse-sync-dead-letters", domain: "operations", authority: "warehouse sync dead-letter files (scripts/databend-sync.ts)", store: "files", readers: ["operators", "Superset"], readTool: null, tables: ["wh_sync_dlq"], views: ["wh_v_sync_dlq_trend"] }),
	product({ id: "cache-keys", domain: "operations", authority: "substrate server cache entries", store: "dragonfly", readers: ["warehouse sync", "Superset"], readTool: null, tables: ["wh_cache_snapshot"] }),
];

export const meshDescribeInput = z.object({ domain: z.enum(MESH_DOMAINS).optional().describe("Only the products of this domain; omit for all.") });

/** The registry, or one domain's products. */
export function describeMesh(domain?: MeshDomain): readonly DataProduct[] {
	return domain === undefined ? DATA_PRODUCTS : DATA_PRODUCTS.filter((entry) => entry.domain === domain);
}

/** What the running code declares, by the product field that must claim it. */
export type MeshSources = Record<"tables" | "views" | "topics" | "subjects", readonly string[]>;

/** One line per broken ownership: a declared name claimed by no product or by several, or a claim of a name nothing declares. Pure. */
export function meshClaimProblems(sources: MeshSources, products: readonly DataProduct[] = DATA_PRODUCTS): string[] {
	const problems: string[] = [];
	for (const field of ["tables", "views", "topics", "subjects"] as const) {
		const owners = new Map<string, string[]>(sources[field].map((name) => [name, []]));
		for (const entry of products) {
			for (const name of entry[field]) {
				const claimed = owners.get(name);
				if (claimed === undefined) problems.push(`${field}: ${entry.id} claims ${name}, which nothing declares`);
				else claimed.push(entry.id);
			}
		}
		for (const [name, claimed] of owners) {
			if (claimed.length === 0) problems.push(`${field}: ${name} is claimed by no product`);
			if (claimed.length > 1) problems.push(`${field}: ${name} is claimed twice (${claimed.join(", ")})`);
		}
	}
	return problems;
}
