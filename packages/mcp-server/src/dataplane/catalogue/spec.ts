/**
 * The Continuum data plane feature catalogue (ADR 0033): 400 features with their data types.
 * A catalogue entry is a specification, not an implementation; `status` says how far it got.
 * Each surface module exports its types and a `satisfies` array, so a name in `types` that is
 * not one of the module's exported types fails the typecheck.
 */

/** Features per surface; the catalogue test holds each module to its count (400 in all). */
export const FEATURE_SURFACES = {
	ultrathink: 18,
	swarm: 22,
	substrate: 12,
	realm: 12,
	core: 16,
	memory: 28,
	threads: 24,
	steering: 18,
	ledger: 16,
	events: 10,
	observability: 12,
	lakehouse: 12,
	loops: 17,
	planning: 17,
	corpus: 17,
	recall: 17,
	sessions: 17,
	skills: 17,
	collectors: 17,
	planes: 17,
	insights: 16,
	identity: 16,
	governance: 16,
	operations: 16,
} as const;
export type FeatureSurface = keyof typeof FEATURE_SURFACES;

/** Milestone v1.23 phases that deliver the features. */
export const FEATURE_PHASES = {
	156: "Data contracts and capture spine",
	157: "Hindsight three-level memory banks",
	158: "Harness and member tool-call capture",
	159: "Dual-chain anchoring and proofs",
	160: "Agent context windows",
	161: "Hypertables, JetStream and telemetry",
	162: "Statecharts and actors",
	163: "SpacetimeDB live state",
	164: "Lakehouse, analytics and tracing",
	165: "Catalogue delivery waves",
	166: "Substrate subsystem enhancements",
} as const;
export type FeaturePhase = keyof typeof FEATURE_PHASES;

export interface FeatureSpec<Types> {
	/** `CF-<SURFACE>-<NN>`, for example `CF-SWARM-07`. */
	readonly id: `CF-${Uppercase<FeatureSurface>}-${string}`;
	readonly surface: FeatureSurface;
	readonly name: string;
	/** One sentence: what fails or is impossible today. */
	readonly problem: string;
	/** What an agent about to use it would say it wants to do, in plain words; `dataplane_describe` search weighs them. Only for features agents drive. */
	readonly when?: readonly string[];
	/** Exported types of this surface module that define the feature's data. */
	readonly types: readonly [keyof Types & string, ...(keyof Types & string)[]];
	/** Lifecycle states, at least three. */
	readonly states: readonly [string, string, string, ...string[]];
	/** `FROM->TO when <guard>`. */
	readonly transitions: readonly [string, string, ...string[]];
	/** The authoritative store, for example `timescale:tool_call_receipts`. */
	readonly store: string;
	/** Rebuildable copies, for example `dragonfly:...`, `greptime:...`, `databend:...`. */
	readonly derived: readonly string[];
	/** What makes a retried write one write. */
	readonly idempotencyKey: string;
	/** Event actions or JetStream subjects emitted. A subject the fabric registry does not hold yet is `proposed:<subject>`. */
	readonly events: readonly [string, ...string[]];
	readonly authz: string;
	/** Behaviour when a dependency is down. */
	readonly degradation: string;
	/** Given/When/Then lines, at least one of them a failure or race case. */
	readonly acceptance: readonly [string, string, ...string[]];
	readonly dependsOn: readonly string[];
	readonly phase: FeaturePhase;
	readonly priority: "P0" | "P1" | "P2";
	/** `built` needs code, `verified` needs a test or live proof too (`audit.ts`). */
	readonly status: "catalogued" | "specified" | "built" | "verified";
}
