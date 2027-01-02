/**
 * The data mesh registry (ADR 0037): every domain's data product, the event currents it publishes and the warehouse views,
 * Superset datasets, dashboards and telemetry topics that serve it. It is the machine-checked half of `docs/data-mesh/README.md`:
 * `products.test.ts` fails when a fabric subject, a warehouse view, a Superset dataset, a Superset dashboard or a
 * `fabric-telemetry.` topic has no owning product, so none of these joins the mesh unowned.
 *
 * Among subjects and views, a name ending in `.` or `_` is a family: a new one inside it needs no edit here. Any other name
 * is one subject (and its `.` descendants) or exactly one view. The longest match wins. Datasets and topics are always exact
 * names. The registry reads no store and grants nothing.
 */

/** The authoritative writers of ADR 0024 and ADR 0033; a product names the one its facts come from. */
export const AUTHORITIES = ["greptime-ledger", "postgres-index", "hindsight", "anda-nexus", "nats-fabric"] as const;
export type Authority = (typeof AUTHORITIES)[number];

const SUBJECT_NAMESPACE = "fabric.";

export interface DataProduct {
	/** Stable, kebab-case. */
	id: string;
	/** What a consumer can answer with it, in one sentence. */
	purpose: string;
	authority: Authority;
	/** Repository path of the code that owns the product's contract. */
	ownedBy: string;
	/** Subjects and subject families it publishes, written without the `fabric.` namespace: its event currents. These are
	 * ownership claims, not publishable subjects, so they are kept out of the subject literal gate's way. */
	currents: readonly string[];
	/** Warehouse views and view families it serves: its analytical ports. */
	views: readonly string[];
	/** Superset datasets it serves from outside the warehouse, by table name. */
	datasets: readonly string[];
	/** Superset dashboards it owns, by slug. */
	dashboards: readonly string[];
	/** Redpanda telemetry topics that carry its facts. */
	topics: readonly string[];
}

export const DATA_PRODUCTS: readonly DataProduct[] = [
	{
		id: "ledger-evidence",
		purpose: "What happened, in what order, and whether each hour is anchored.",
		authority: "greptime-ledger",
		ownedBy: "packages/ledger",
		currents: ["ledger.", "alert.anchor.", "alert.ledger", "alert.audit."],
		views: ["wh_v_ledger_chain", "wh_v_anchor_", "wh_v_error_burn"],
		datasets: [],
		dashboards: ["ledger"],
		topics: [],
	},
	{
		id: "work-coordination",
		purpose: "Who holds which piece of work, what blocks it and how it progresses.",
		authority: "postgres-index",
		ownedBy: "packages/mcp-server/src/gpc",
		currents: ["lease.", "gpc."],
		views: ["wh_v_graph_", "wh_v_lease_", "wh_v_loop_", "wh_v_swarm_", "wh_v_handoff_"],
		datasets: [],
		dashboards: [],
		topics: [],
	},
	{
		id: "live-steering",
		purpose: "Which agent sessions are live and what has been said to them.",
		authority: "postgres-index",
		ownedBy: "packages/mcp-server/src/planning",
		currents: ["steering."],
		views: ["wh_v_steering"],
		datasets: [],
		dashboards: [],
		topics: [],
	},
	{
		id: "memory-recall",
		purpose: "What the estate remembers, how fresh it is and how well recall performs.",
		authority: "hindsight",
		ownedBy: "packages/mcp-server/src/fabric",
		currents: ["recall.", "telemetry.", "learn.", "alert.recall", "alert.consolidation."],
		views: ["wh_v_memory_", "wh_v_recall_", "wh_v_contradictions", "wh_v_hindsight_", "wh_v_corpus_", "wh_v_docs_", "wh_v_docindex_"],
		datasets: ["memory_recall_events", "memory_plane_spans"],
		dashboards: ["memory-fabric", "recall-latency"],
		topics: ["fabric-telemetry.recall"],
	},
	{
		id: "cognition",
		purpose: "What the cognitive nexus formed, recalled, decided and settled.",
		authority: "anda-nexus",
		ownedBy: "packages/mcp-server/src/planes",
		currents: ["anda."],
		views: ["wh_v_anda_"],
		datasets: [],
		dashboards: [],
		topics: [],
	},
	{
		id: "agent-activity",
		purpose: "Which tools each surface calls and what resources it uses.",
		authority: "greptime-ledger",
		ownedBy: "packages/mcp-server/src/tool-telemetry.ts",
		currents: [],
		views: ["wh_v_tool_calls_", "wh_v_resource_"],
		datasets: ["memory_tool_events"],
		dashboards: ["agent-activity"],
		topics: ["fabric-telemetry.tool"],
	},
	{
		id: "fabric-health",
		purpose: "Whether the currents and the warehouse themselves are keeping up.",
		authority: "nats-fabric",
		ownedBy: "packages/mcp-server/src/fabric",
		currents: ["dlq.", "view.", "alert.consumer.", "alert.sequence.", "alert.superset.", "alert.anomaly"],
		views: ["wh_v_sync_"],
		datasets: [],
		dashboards: ["fabric-health"],
		topics: [],
	},
];

/** Whether a registry entry covers a name: a family by prefix, a single name by itself and, for subjects, its descendants. */
function covers(entry: string, name: string, descendant: string | null): boolean {
	if (entry.endsWith(".") || entry.endsWith("_")) return name.startsWith(entry);
	return name === entry || (descendant !== null && name.startsWith(entry + descendant));
}

function ownerBy(name: string, entries: (product: DataProduct) => readonly string[], descendant: string | null): DataProduct | null {
	let owner: DataProduct | null = null;
	let longest = 0;
	for (const product of DATA_PRODUCTS) {
		for (const entry of entries(product)) {
			if (entry.length > longest && covers(entry, name, descendant)) {
				owner = product;
				longest = entry.length;
			}
		}
	}
	return owner;
}

/** The product that publishes a fabric subject (or subject family), or null when the mesh has no owner for it. */
export const productOfSubject = (subject: string): DataProduct | null =>
	subject.startsWith(SUBJECT_NAMESPACE) ? ownerBy(subject.slice(SUBJECT_NAMESPACE.length), (product) => product.currents, ".") : null;

/** The product a warehouse view serves, or null when the mesh has no owner for it. */
export const productOfView = (view: string): DataProduct | null => ownerBy(view, (product) => product.views, null);

/** The product that owns a Superset dashboard, by slug, or null when the mesh has no owner for it. */
export const productOfDashboard = (slug: string): DataProduct | null =>
	DATA_PRODUCTS.find((product) => product.dashboards.includes(slug)) ?? null;
