/**
 * Enterprise unified resource fabric: one status, one optimisation list and
 * one compliance report across the RAG (LightRAG/lightrag), docs and Railway
 * planes.
 *
 * Every dependency is injected and optional. An absent probe is reported
 * explicitly (`reason: "...-not-configured"`), never silently defaulted, and
 * probe failures are recorded in the payload rather than thrown — status and
 * compliance must stay answerable when a plane is down. The one exception is
 * Railway absence in the compliance report, which yields a partial-but-still-
 * compliant report: no Railway means no cost evidence, not a violation.
 */
import type { DocsBackend, LightragHostingState, RailwayResourceOrchestrator } from "./railway.ts";

export type { DocsBackend, PlanningGraphHint, PlanningGraphRelation } from "./railway.ts";

/** LightRAG-specific health: graph integrity, vector coverage, planning size. */
export interface LightRagStatus {
	configured: boolean;
	/** The graph index is reachable and internally consistent. */
	graphHealthy: boolean;
	/** Nodes in the knowledge graph. */
	graphNodeCount: number;
	/** Vectors in the store. */
	vectorCount: number;
	/** Fraction (0..1) of graph nodes with a live vector. */
	vectorCoverage: number;
	/** Distinct planning entities indexed (from planning-graph hints). */
	planningNodeCount: number;
	/** Which backend this status was read from. */
	docsBackend: DocsBackend;
	/** Railway hosting state for the LightRAG service (SPE-19385); backfilled by `getStatus` when a probe omits it. */
	hostingState?: LightragHostingState;
	reason?: string;
}

export interface LightRagProbe {
	getLightRagStatus(): Promise<LightRagStatus>;
}

/** Docs-plane reachability for the compliance report. */
export interface DocsPlaneStatus {
	configured: boolean;
	datasetCount: number;
	degraded: boolean;
	docsBackend: DocsBackend;
	reason?: string;
}

export interface DocsPlaneProbe {
	getDocsPlaneStatus(): Promise<DocsPlaneStatus>;
}

export interface FabricDeps {
	railway?: RailwayResourceOrchestrator | null;
	lightrag?: LightRagProbe | null;
	docs?: DocsPlaneProbe | null;
	/** Backend assumed when no probe reports one. Always LightRAG. */
	docsBackend?: DocsBackend;
}

export interface FabricResourceSummary {
	state: "success" | "unavailable";
	resourceCount: number;
	reason?: string;
}


export interface FabricStatus {
	state: "success";
	resources: FabricResourceSummary[];
	lightrag: LightRagStatus;
	railway: FabricResourceSummary;
	docs: DocsPlaneStatus;
}


export type OptimizationPlane = "rag" | "railway" | "docs";

export interface Optimization {
	id: string;
	plane: OptimizationPlane;
	action: string;
	reason: string;
}

export interface ComplianceCheck {
	id: string;
	plane: OptimizationPlane;
	passed: boolean;
	detail: string;
	advisory?: boolean | undefined;
}

export interface ComplianceReport {
	/** True when every non-advisory check passed; true by default. */
	compliant: boolean;
	checks: ComplianceCheck[];
	/** Fraction (0..1) of planes with configured evidence. */
	auditCoverage: number;
}

/** Below this coverage the planner should reindex the planning graph. */
export const REINDEX_COVERAGE_THRESHOLD = 0.8;

