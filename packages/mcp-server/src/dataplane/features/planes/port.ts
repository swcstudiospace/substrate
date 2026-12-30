/**
 * What the planes features need from the running server and cannot reach through a public service method. The service
 * implements `planesPort()`; a capability it leaves out makes the feature record nothing, never report success.
 */
import type { Substrate } from "../../../service.ts";
import type { FeatureDeps } from "../../engine/types.ts";
import type { ReconcileDiscrepancy } from "../../catalogue/planes.ts";

export type Comparison = ReconcileDiscrepancy["comparison"];

export interface ConsolidationReading {
	readonly failedUnits: number;
	readonly failedOperations: number;
}

export interface ReconcileFinding {
	readonly comparison: Comparison;
	readonly key: string;
	readonly detail: string;
	readonly repo?: string | null;
}

export interface ReconcileRunResult {
	/** Which job ran, e.g. `reconcile` or `drill`. A run resolves only what its own source found. */
	readonly source: string;
	readonly at: string;
	/** False for a truncated or failed run: it opens what it found and resolves nothing. */
	readonly complete: boolean;
	/** The oldest instant a windowed run looked at; memory findings about older rows are not resolved by it. */
	readonly windowStart?: string;
	/** The comparisons this run judged. */
	readonly comparisons: readonly Comparison[];
	readonly findings: readonly ReconcileFinding[];
}

export type DriftCode = "index_entry_missing_in_plane" | "forgotten_entry_in_plane" | "plane_document_orphan";

export interface DriftFinding {
	readonly entryId: string;
	readonly documentId: string;
	readonly bank: string;
	readonly code: DriftCode;
	readonly observedHash: string | null;
}

export type DriftApplied = "applied" | "superseded" | "forgotten" | { readonly refused: string };

export type OutboxTable = "fabric_outbox" | "fabric_consumed";

export interface SignerReading {
	readonly chain: "solana" | "evm";
	readonly publicKey: string;
	/** Base units, decimal digits. */
	readonly balance: string;
	/** Base units one anchor send costs, decimal digits. */
	readonly sendCost: string;
}

export type ReadCopyStore = "timescaledb-cloud" | "databend-cloud";

export interface PlanesPort {
	readonly consolidation?: {
		banks(): readonly string[];
		read(bank: string): Promise<ConsolidationReading>;
		/** Retries the bank's failed operations, resets its failed units and triggers a consolidation run. */
		recover(bank: string): Promise<void>;
	};
	readonly suspension?: {
		classify(plane: string): "derived" | "ledger" | "index" | "ungated" | "unconfigured";
		probe(plane: string): Promise<boolean>;
		lag(plane: string): Promise<{ readonly lagSeconds: number | null; readonly budgetSeconds: number }>;
	};
	/** One read-only reconcile run, as the scheduled one. */
	readonly reconcile?: () => Promise<ReconcileRunResult>;
	readonly drift?: {
		/** Whether the finding holds on a fresh read of the index and the document. */
		inspect(finding: DriftFinding): Promise<{ readonly holds: boolean }>;
		/** Runs the repair inside the document's retain queue, re-reading the entry there. Throws when the plane is down. */
		apply(finding: DriftFinding): Promise<DriftApplied>;
	};
	readonly outbox?: {
		/** The longest redelivery or announcement lookback: a younger row may still be read again. */
		horizonSeconds(table: OutboxTable): number;
		count(table: OutboxTable, cutoff: string): Promise<{ readonly eligible: number; readonly pendingKept: number }>;
		/** Deletes at most `limit` published rows (or claims) older than `cutoff`; returns how many. */
		removeBatch(table: OutboxTable, cutoff: string, limit: number): Promise<number>;
	};
	readonly backendVersion?: {
		/** The version the running release pins, or null when it pins none. */
		pinned(): string | null;
		observe(): Promise<string>;
	};
	readonly mentalModels?: {
		/** Resolves with Hindsight's operation id when it accepted the refresh, else a fixed failure reason. */
		refresh(bank: string, modelId: string): Promise<{ readonly operationId: string } | { readonly failure: string }>;
	};
	readonly cacheEvictions?: () => Promise<{ readonly evictedKeys: number; readonly usedRatio: number | null }>;
	/** Balances by public key over RPC. A signer whose RPC cannot answer is left out. */
	readonly signers?: () => Promise<readonly SignerReading[]>;
	readonly readCopies?: {
		stores(): readonly ReadCopyStore[];
		/** Throws when a watermark cannot be read. */
		measure(store: ReadCopyStore): Promise<{ readonly sourceWatermark: string; readonly copyWatermark: string }>;
	};
	/** The directory of ledger day archives, or null when none is configured. */
	readonly archiveDir?: () => string | null;
	/** Where a restore rehearsal loads to; default: a scratch schema of the index database. */
	readonly scratch?: ScratchStore;
}

export interface ScratchStore {
	create(schema: string): Promise<void>;
	append(schema: string, table: "events" | "ingest", from: number, lines: readonly string[]): Promise<void>;
	count(schema: string, table: "events" | "ingest"): Promise<number>;
	/** Lines numbered above `after`, in order. */
	read(schema: string, table: "events" | "ingest", after: number, limit: number): Promise<readonly { readonly n: number; readonly line: string }[]>;
	drop(schema: string): Promise<void>;
}

export function planesPort(deps: Pick<FeatureDeps, "substrate">): PlanesPort {
	return (deps.substrate as Substrate & { planesPort?: () => PlanesPort }).planesPort?.() ?? {};
}
