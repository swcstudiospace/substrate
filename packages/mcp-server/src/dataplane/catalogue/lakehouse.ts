/** Lakehouse: Iceberg, Databend, Superset and object storage as derived analytics. */
import type { FeatureSpec } from "./spec.ts";

export type AnalyticsEngine = "databend" | "iceberg" | "superset";

export interface ColumnContract {
	readonly table: string;
	readonly column: string;
	readonly type: string;
	readonly sourceDataset: string;
	readonly sensitivity: "number" | "identifier" | "text";
}

export interface ReceiptArchiveChunk {
	readonly chunkStart: string;
	readonly chunkEnd: string;
	readonly rows: number;
	readonly rowsSha256: string;
	readonly snapshotId: string | null;
}

export interface ExpiryAction {
	readonly dataset: string;
	readonly before: string;
	readonly proofSnapshotId: string;
	readonly planDigest: string;
}

export interface OrphanCandidate {
	readonly key: string;
	readonly bytes: number;
	readonly firstSeenAt: string;
}

export interface PeriodWindow {
	readonly fromHour: string;
	readonly toHour: string;
	readonly writerFence: number;
}

export interface ErasureManifest {
	readonly forgetPlanDigest: string;
	readonly entryIds: readonly string[];
	readonly engines: readonly AnalyticsEngine[];
}

export interface SyncWatermark {
	readonly table: string;
	readonly highWater: string;
	readonly tombstonesApplied: number;
}

export interface FreshnessStamp {
	readonly view: string;
	readonly asOf: string;
	readonly maxLagSeconds: number;
}

export interface ParityResult {
	readonly table: string;
	readonly bucket: string;
	readonly engine: AnalyticsEngine;
	readonly sourceRows: number;
	readonly engineRows: number;
}

export interface BlobScrubFinding {
	readonly key: string;
	readonly expectedSha256: string;
	readonly problem: "corrupt" | "missing" | "unreferenced";
}

export interface DashboardDrift {
	readonly asset: string;
	readonly repoSha256: string;
	readonly liveSha256: string | null;
}

export interface StorageUsage {
	readonly dataset: string;
	readonly engine: AnalyticsEngine;
	readonly bytes: number;
	readonly measuredAt: string;
}

export interface LakehouseTypes {
	AnalyticsEngine: AnalyticsEngine;
	ColumnContract: ColumnContract;
	ReceiptArchiveChunk: ReceiptArchiveChunk;
	ExpiryAction: ExpiryAction;
	OrphanCandidate: OrphanCandidate;
	PeriodWindow: PeriodWindow;
	ErasureManifest: ErasureManifest;
	SyncWatermark: SyncWatermark;
	FreshnessStamp: FreshnessStamp;
	ParityResult: ParityResult;
	BlobScrubFinding: BlobScrubFinding;
	DashboardDrift: DashboardDrift;
	StorageUsage: StorageUsage;
}

export const LAKEHOUSE_FEATURES = [
	{
		id: "CF-LAKEHOUSE-01",
		surface: "lakehouse",
		name: "Typed column contracts with lineage",
		problem: "Warehouse and Iceberg columns carry no declared source or sensitivity, so a text column can reach a dashboard view unnoticed.",
		types: ["ColumnContract"],
		states: ["PROPOSED", "ACTIVE", "VIOLATED", "RETIRED"],
		transitions: ["PROPOSED->ACTIVE when the contract is released", "ACTIVE->VIOLATED when a live table or view disagrees", "VIOLATED->ACTIVE when corrected", "ACTIVE->RETIRED when the column is dropped from every reader"],
		store: "postgres:data_contracts",
		derived: ["databend:substrate_warehouse"],
		idempotencyKey: "table + column + release",
		events: ["lakehouse.contract.violated"],
		authz: "released with code; operators may only tighten sensitivity",
		degradation: "A writer refuses an undeclared column; readers are unaffected.",
		acceptance: [
			"Given a new text column in an aggregate view, when checked, then the release is refused",
			"Given a live table altered by hand, when checked, then it is VIOLATED",
			"Given two releases adding different columns, when applied, then neither reuses a column id",
		],
		dependsOn: ["CF-SUBSTRATE-01"],
		phase: 164,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LAKEHOUSE-02",
		surface: "lakehouse",
		name: "Tool receipt archive to Iceberg",
		problem: "The lakehouse covers ledger periods and recall telemetry, not the new tool receipt hypertable.",
		types: ["ReceiptArchiveChunk"],
		states: ["OPEN", "SEALED", "COMMITTED", "VERIFIED", "MISMATCHED"],
		transitions: ["OPEN->SEALED when the chunk window closes and its anchor exists", "SEALED->COMMITTED when a snapshot is appended", "COMMITTED->VERIFIED when counts and digest match the source", "COMMITTED->MISMATCHED when they differ", "MISMATCHED->SEALED when the bad snapshot is replaced"],
		store: "timescale:tool_call_receipts",
		derived: ["iceberg:archive.tool_receipts"],
		idempotencyKey: "chunk start + rows digest",
		events: ["lakehouse.receipts.archived", "lakehouse.receipts.mismatch"],
		authz: "operator job with read-only source credentials",
		degradation: "A catalog outage leaves chunks SEALED; receipt ingest is unaffected.",
		acceptance: [
			"Given a sealed chunk, when archived twice, then one snapshot holds its rows",
			"Given a late receipt after commit, when detected, then it is appended in a new snapshot",
			"Given a digest mismatch, when verified, then the chunk is not eligible for expiry",
		],
		dependsOn: ["CF-LAKEHOUSE-01"],
		phase: 164,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-LAKEHOUSE-03",
		surface: "lakehouse",
		name: "Proof-gated hot tier expiry",
		problem: "Retention is plan-only, so hot data grows without bound even after a verified archive exists.",
		types: ["ExpiryAction", "ReceiptArchiveChunk"],
		states: ["PLANNED", "APPROVED", "EXECUTING", "EXPIRED", "REFUSED"],
		transitions: ["PLANNED->APPROVED when an operator accepts the plan digest", "APPROVED->EXECUTING when the archive proof re-verifies", "APPROVED->REFUSED when proof or legal hold fails", "EXECUTING->EXPIRED when the chunks are dropped"],
		store: "postgres:expiry_actions",
		derived: ["greptime:lakehouse.expiry"],
		idempotencyKey: "plan digest",
		events: ["lakehouse.expiry.executed", "lakehouse.expiry.refused"],
		authz: "two distinct operators for destructive execution",
		degradation: "Any unreadable proof refuses; nothing is deleted by default.",
		acceptance: [
			"Given an unarchived chunk, when executed, then it is refused",
			"Given rows added after approval, when executed, then the digest is stale and refused",
			"Given a restore drill after expiry, when run, then anchored roots still verify",
		],
		dependsOn: ["CF-LAKEHOUSE-02"],
		phase: 165,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-LAKEHOUSE-04",
		surface: "lakehouse",
		name: "Snapshot expiry and orphan collection",
		problem: "Maintenance never deletes an object, so failed commits and old snapshots accumulate forever.",
		types: ["OrphanCandidate"],
		states: ["REFERENCED", "SUSPECT", "QUARANTINED", "DELETED"],
		transitions: ["REFERENCED->SUSPECT when no live snapshot names the object", "SUSPECT->REFERENCED when a commit names it", "SUSPECT->QUARANTINED when older than the grace period", "QUARANTINED->REFERENCED when a restore claims it", "QUARANTINED->DELETED when the hold passes and an operator applies"],
		store: "postgres:lakehouse_orphans",
		derived: ["iceberg:catalog"],
		idempotencyKey: "object key + first seen",
		events: ["lakehouse.orphan.quarantined", "lakehouse.orphan.deleted"],
		authz: "operator only; locked prefixes are never candidates",
		degradation: "A partial catalog listing aborts the run.",
		acceptance: [
			"Given a file from a failed commit, when past grace, then it is quarantined",
			"Given a writer committing during the scan, when rechecked, then its files are REFERENCED",
			"Given the catalog unreachable, when run, then nothing changes",
		],
		dependsOn: ["CF-LAKEHOUSE-02"],
		phase: 165,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-LAKEHOUSE-05",
		surface: "lakehouse",
		name: "Overlap-safe period writer",
		problem: "A repeated period is recognised only by its first and last hour, so overlapping windows can write an hour twice.",
		types: ["PeriodWindow"],
		states: ["REQUESTED", "RESERVED", "WRITTEN", "REJECTED"],
		transitions: ["REQUESTED->RESERVED when no committed or reserved hour overlaps", "REQUESTED->REJECTED when any hour overlaps", "RESERVED->WRITTEN when the snapshot commits", "RESERVED->REQUESTED when the reservation expires"],
		store: "postgres:lakehouse_periods",
		derived: ["iceberg:archive.ledger_periods"],
		idempotencyKey: "from hour + to hour",
		events: ["lakehouse.period.written", "lakehouse.period.rejected"],
		authz: "operator job",
		degradation: "Without the reservation store the write is refused.",
		acceptance: [
			"Given an hour already written, when a wider window is requested, then it is rejected naming the hour",
			"Given two writers with overlapping windows, when both reserve, then one succeeds",
			"Given a crash after commit, when retried, then the snapshot is found and not repeated",
		],
		dependsOn: ["CF-LAKEHOUSE-01"],
		phase: 164,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LAKEHOUSE-06",
		surface: "lakehouse",
		name: "Erasure propagation to analytics copies",
		problem: "Governed forget does not reach warehouse rows or archived Iceberg files.",
		types: ["ErasureManifest", "AnalyticsEngine"],
		states: ["RECEIVED", "APPLYING", "ERASED", "RESIDUAL"],
		transitions: ["RECEIVED->APPLYING when the forget plan commits", "APPLYING->ERASED when every engine and retained snapshot is clean", "APPLYING->RESIDUAL when a snapshot or locked object still holds rows", "RESIDUAL->APPLYING when the lock or retention lapses"],
		store: "postgres:erasure_manifests",
		derived: ["databend:substrate_warehouse", "iceberg:archive"],
		idempotencyKey: "forget plan digest",
		events: ["lakehouse.erasure.applied", "lakehouse.erasure.residual"],
		authz: "operator only",
		degradation: "An engine that is down stays pending; it is never reported erased.",
		acceptance: [
			"Given forgotten entries mirrored to the warehouse, when applied, then no view returns them",
			"Given an older snapshot with the rows, when checked, then it is RESIDUAL with its expiry",
			"Given a sync running during erasure, when it lands, then the rows are not reintroduced",
		],
		dependsOn: ["CF-LAKEHOUSE-07"],
		phase: 165,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LAKEHOUSE-07",
		surface: "lakehouse",
		name: "Incremental sync with tombstones",
		problem: "Warehouse sync reloads bounded snapshots, which grows with the estate and does not express deletions or supersession.",
		types: ["SyncWatermark"],
		states: ["IDLE", "PULLING", "APPLIED", "STALLED"],
		transitions: ["IDLE->PULLING when the timer fires", "PULLING->APPLIED when changes and tombstones commit", "PULLING->STALLED when a batch fails or the source gap exceeds retention", "APPLIED->IDLE when the watermark is saved", "STALLED->PULLING when repaired or resynced"],
		store: "postgres:warehouse_watermarks",
		derived: ["databend:substrate_warehouse"],
		idempotencyKey: "table + high water",
		events: ["lakehouse.sync.applied", "lakehouse.sync.stalled"],
		authz: "read-only source role",
		degradation: "Fail-open: the source is never blocked and the watermark does not advance on failure.",
		acceptance: [
			"Given a deleted source row, when synced, then it leaves the warehouse",
			"Given a batch replayed after a crash, when applied, then counts are unchanged",
			"Given a late transaction older than the watermark, when pulled with overlap, then it is not missed",
		],
		dependsOn: ["CF-LAKEHOUSE-01"],
		phase: 164,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LAKEHOUSE-08",
		surface: "lakehouse",
		name: "Freshness stamps on every analytic view",
		problem: "A dashboard or warehouse answer does not say how old it is, so a stalled sync looks like a quiet estate.",
		types: ["FreshnessStamp"],
		states: ["FRESH", "LAGGING", "STALE"],
		transitions: ["FRESH->LAGGING when lag passes half the limit", "LAGGING->STALE when lag passes the limit", "LAGGING->FRESH when sync catches up", "STALE->FRESH when sync catches up"],
		store: "databend:wh_sync_runs",
		derived: ["superset:dashboards", "greptime:metrics"],
		idempotencyKey: "view + sync run id",
		events: ["lakehouse.freshness.stale"],
		authz: "aggregate role may read stamps",
		degradation: "An unknown last run is STALE.",
		acceptance: [
			"Given a stalled sync, when a view is read, then its stamp says STALE",
			"Given an empty but fresh table, when read, then it is FRESH with zero rows",
			"Given clock skew between engines, when computed, then source time is used",
		],
		dependsOn: ["CF-LAKEHOUSE-07"],
		phase: 164,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-LAKEHOUSE-09",
		surface: "lakehouse",
		name: "Cross-engine parity reconciliation",
		problem: "Nothing routinely proves Databend, Iceberg and the authoritative source agree for one time bucket.",
		types: ["ParityResult"],
		states: ["PENDING", "MATCHED", "DIVERGED", "REPAIRED"],
		transitions: ["PENDING->MATCHED when counts and digests agree", "PENDING->DIVERGED when they differ on a closed bucket", "DIVERGED->REPAIRED when the engine is rebuilt for that bucket", "REPAIRED->MATCHED when re-checked"],
		store: "postgres:parity_results",
		derived: ["greptime:lakehouse.parity"],
		idempotencyKey: "table + bucket + engine",
		events: ["lakehouse.parity.diverged"],
		authz: "read-only credentials; results carry numbers only",
		degradation: "An unreachable engine is unchecked, not matched.",
		acceptance: [
			"Given a missing row in Databend, when checked, then the bucket is DIVERGED",
			"Given a bucket still receiving writes, when due, then it is not judged",
			"Given repair running while a late row arrives, when rechecked, then it converges without duplicates",
		],
		dependsOn: ["CF-LAKEHOUSE-02"],
		phase: 164,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-LAKEHOUSE-10",
		surface: "lakehouse",
		name: "Object store integrity scrub",
		problem: "Content-addressed blobs are verified only when read, so silent corruption or loss is found too late.",
		types: ["BlobScrubFinding"],
		states: ["UNCHECKED", "HEALTHY", "DAMAGED", "RESTORED"],
		transitions: ["UNCHECKED->HEALTHY when the digest matches", "UNCHECKED->DAMAGED when missing or mismatched", "DAMAGED->RESTORED when a good copy is written", "HEALTHY->UNCHECKED when the scrub interval passes", "RESTORED->UNCHECKED when the scrub interval passes"],
		store: "postgres:blob_inventory",
		derived: ["greptime:lakehouse.blob"],
		idempotencyKey: "key + scrub round",
		events: ["lakehouse.blob.damaged", "lakehouse.blob.restored"],
		authz: "operator only",
		degradation: "Throttled; a storage error counts as unchecked, not damaged.",
		acceptance: [
			"Given a flipped byte, when scrubbed, then the blob is DAMAGED",
			"Given a referenced key absent, when scrubbed, then it is reported missing",
			"Given a restore racing a rewrite, when both finish, then the bytes match the name",
		],
		dependsOn: [],
		phase: 165,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-LAKEHOUSE-11",
		surface: "lakehouse",
		name: "Dashboard and role drift control",
		problem: "Hand edits to live dashboards or roles are found only when someone runs the diff command.",
		types: ["DashboardDrift"],
		states: ["IN_SYNC", "DRIFTED", "ADOPTED", "REVERTED"],
		transitions: ["IN_SYNC->DRIFTED when a scheduled diff finds a change", "DRIFTED->ADOPTED when the change is merged to the repo", "DRIFTED->REVERTED when bootstrap reapplies the repo", "ADOPTED->IN_SYNC when the next diff is clean", "REVERTED->IN_SYNC when the next diff is clean"],
		store: "postgres:dashboard_drift",
		derived: ["superset:dashboards"],
		idempotencyKey: "asset + live hash",
		events: ["lakehouse.dashboard.drift"],
		authz: "diff is read-only; reapply is operator only",
		degradation: "Superset down means unknown, never IN_SYNC.",
		acceptance: [
			"Given a chart edited by hand, when diffed, then one drift event names the asset",
			"Given unchanged drift on the next run, when diffed, then no new event",
			"Given a widened role, when diffed, then it is flagged above chart drift",
		],
		dependsOn: ["CF-LAKEHOUSE-01"],
		phase: 164,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-LAKEHOUSE-12",
		surface: "lakehouse",
		name: "Storage bytes per dataset",
		problem: "The retention census counts events, not bytes, so capacity and tiering decisions have no storage numbers.",
		types: ["StorageUsage"],
		states: ["SAMPLED", "WITHIN_BUDGET", "OVER_BUDGET"],
		transitions: ["SAMPLED->WITHIN_BUDGET when under the dataset budget", "SAMPLED->OVER_BUDGET when above it", "WITHIN_BUDGET->SAMPLED when the next sample arrives", "OVER_BUDGET->SAMPLED when the next sample arrives"],
		store: "timescale:storage_usage",
		derived: ["databend:substrate_warehouse", "superset:dashboards"],
		idempotencyKey: "dataset + engine + sample hour",
		events: ["lakehouse.storage.over_budget"],
		authz: "numbers only; readable by the aggregate role",
		degradation: "A failed measurement leaves a gap, never a zero.",
		acceptance: [
			"Given a dataset over budget, when sampled, then one alert is raised",
			"Given an engine unreachable, when sampled, then no value is recorded",
			"Given two samplers in one hour, when both write, then one row exists",
		],
		dependsOn: ["CF-LAKEHOUSE-01"],
		phase: 161,
		priority: "P2",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<LakehouseTypes>[];
