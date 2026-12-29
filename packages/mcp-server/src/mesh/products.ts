/**
 * The data mesh registry (ADR 0037): every domain's data product, the event currents it publishes and the warehouse views that
 * serve it. It is the machine-checked half of `docs/data-mesh/README.md`: `products.test.ts` fails when a fabric subject, a
 * warehouse view or a Superset dataset has no owning product, so nothing joins the mesh unowned.
 *
 * Ownership is by prefix, longest wins, so a new subject or view inside a domain's namespace needs no edit here. It reads no
 * store and grants nothing.
 */

/** The authoritative writers of ADR 0024 and ADR 0033; a product names the one its facts come from. */
export const AUTHORITIES = ["greptime-ledger", "postgres-index", "hindsight", "anda-nexus", "nats-fabric"] as const;
export type Authority = (typeof AUTHORITIES)[number];

export interface DataProduct {
	/** Stable, kebab-case. */
	id: string;
	/** What a consumer can answer with it, in one sentence. */
	purpose: string;
	authority: Authority;
	/** Repository path of the code that owns the product's contract. */
	ownedBy: string;
	/** Fabric subject prefixes it publishes: its event currents. */
	currents: readonly string[];
	/** Warehouse view prefixes it serves: its analytical ports. */
	views: readonly string[];
}

export const DATA_PRODUCTS: readonly DataProduct[] = [
	{
		id: "ledger-evidence",
		purpose: "What happened, in what order, and whether each hour is anchored.",
		authority: "greptime-ledger",
		ownedBy: "packages/ledger",
		currents: ["fabric.ledger.", "fabric.alert.anchor.", "fabric.alert.ledger", "fabric.alert.audit."],
		views: ["wh_v_ledger_chain", "wh_v_anchor_", "wh_v_error_burn"],
	},
	{
		id: "work-coordination",
		purpose: "Who holds which piece of work, what blocks it and how it progresses.",
		authority: "postgres-index",
		ownedBy: "packages/mcp-server/src/gpc",
		currents: ["fabric.lease.", "fabric.gpc."],
		views: ["wh_v_graph_", "wh_v_lease_", "wh_v_loop_", "wh_v_swarm_", "wh_v_handoff_"],
	},
	{
		id: "live-steering",
		purpose: "Which agent sessions are live and what has been said to them.",
		authority: "postgres-index",
		ownedBy: "packages/mcp-server/src/planning",
		currents: [],
		views: ["wh_v_steering"],
	},
	{
		id: "memory-recall",
		purpose: "What the estate remembers, how fresh it is and how well recall performs.",
		authority: "hindsight",
		ownedBy: "packages/mcp-server/src/fabric",
		currents: ["fabric.recall.", "fabric.telemetry.", "fabric.learn.", "fabric.alert.recall", "fabric.alert.consolidation."],
		views: ["wh_v_memory", "wh_v_recall", "wh_v_contradictions", "wh_v_hindsight_", "wh_v_corpus_", "wh_v_docs_"],
	},
	{
		id: "cognition",
		purpose: "What the cognitive nexus formed, recalled, decided and settled.",
		authority: "anda-nexus",
		ownedBy: "packages/mcp-server/src/planes",
		currents: ["fabric.anda."],
		views: ["wh_v_anda_"],
	},
	{
		id: "agent-activity",
		purpose: "Which tools each surface calls and what resources it uses.",
		authority: "greptime-ledger",
		ownedBy: "packages/collectors",
		currents: [],
		views: ["wh_v_tool_calls_", "wh_v_resource_"],
	},
	{
		id: "fabric-health",
		purpose: "Whether the currents and the warehouse themselves are keeping up.",
		authority: "nats-fabric",
		ownedBy: "packages/mcp-server/src/fabric",
		currents: ["fabric.dlq.", "fabric.view.", "fabric.alert.consumer.", "fabric.alert.sequence.", "fabric.alert.superset.", "fabric.alert.anomaly"],
		views: ["wh_v_sync_"],
	},
];

function ownerBy(name: string, prefixes: (product: DataProduct) => readonly string[]): DataProduct | null {
	let owner: DataProduct | null = null;
	let longest = 0;
	for (const product of DATA_PRODUCTS) {
		for (const prefix of prefixes(product)) {
			if (prefix.length > longest && name.startsWith(prefix)) {
				owner = product;
				longest = prefix.length;
			}
		}
	}
	return owner;
}

/** The product that publishes a fabric subject (or subject family), or null when the mesh has no owner for it. */
export const productOfSubject = (subject: string): DataProduct | null => ownerBy(subject, (product) => product.currents);

/** The product a warehouse view serves, or null when the mesh has no owner for it. */
export const productOfView = (view: string): DataProduct | null => ownerBy(view, (product) => product.views);
