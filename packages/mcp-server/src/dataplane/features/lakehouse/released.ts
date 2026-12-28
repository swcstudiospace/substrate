/**
 * The columns this release declares (CF-LAKEHOUSE-01): the warehouse tables the incremental sync writes, every view a Superset role
 * may read, and the lakehouse tables. A column is added here, with the code that writes it, or not at all.
 */
import type { ColumnContract } from "../../catalogue/lakehouse.ts";
import { ICEBERG_TABLES } from "../../../planes/iceberg-schema.ts";
import { TOOL_RECEIPTS } from "./receipt-rows.ts";

export type ColumnFamily = "string" | "number" | "time";

export interface ReleasedColumn extends ColumnContract {
	readonly type: ColumnFamily;
}

/** Bump when a column is added, retyped or reclassified. */
export const CONTRACT_RELEASE = "phase-165";

export const ICEBERG_PREFIX = "iceberg.";

/** `column:type:sensitivity` words. */
function declare(table: string, sourceDataset: string, spec: string): ReleasedColumn[] {
	return spec.split(" ").map((word) => {
		const [column, type, sensitivity] = word.split(":") as [string, ColumnFamily, ColumnContract["sensitivity"]];
		return { table, column, type, sourceDataset, sensitivity };
	});
}

const FREE_TEXT: ReadonlySet<string> = new Set(["summary"]);
const FAMILY = { string: "string", long: "number", timestamptz: "time" } as const;

const lakehouseColumns: ReleasedColumn[] = [...ICEBERG_TABLES, TOOL_RECEIPTS].flatMap((table) =>
	table.columns.map((column) => ({
		table: `${ICEBERG_PREFIX}${table.name}`,
		column: column.name,
		type: FAMILY[column.type],
		sourceDataset: table.name,
		sensitivity: FREE_TEXT.has(column.name) ? ("text" as const) : column.type === "string" ? ("identifier" as const) : ("number" as const),
	})),
);

export const RELEASED_COLUMNS: readonly ReleasedColumn[] = [
	...declare("wh_memory", "memory_entries", "entry_id:string:identifier subject:string:text body:string:text scope:string:identifier kind:string:identifier surface:string:identifier created_at:time:number writer:string:identifier graph_id:string:identifier repo:string:identifier content_hash:string:identifier ingested_at:time:number"),
	...declare("wh_graph_nodes", "graph_nodes", "graph_id:string:identifier node_id:string:identifier title:string:text status:string:identifier surface:string:identifier updated_at:time:number linear_identifier:string:identifier content_hash:string:identifier ingested_at:time:number"),
	...declare("wh_sync_runs", "wh_sync_runs", "run_id:string:identifier started_at:time:number finished_at:time:number source:string:identifier rows_seen:number:number rows_written:number:number rows_skipped:number:number status:string:identifier content_hash:string:identifier ingested_at:time:number"),
	...declare("wh_v_anchor_event_gap", "wh_anchors", "anchored_hours:number:number first_anchor:time:number last_anchor:time:number lag_hours:number:number"),
	...declare("wh_v_anchor_trend", "wh_anchors", "day:time:number anchor_count:number:number tx_present_count:number:number ingested_event_count:number:number"),
	...declare("wh_v_anda_decisions_daily", "wh_anda_decisions", "day:time:number decision_count:number:number tx_present_count:number:number tx_present_rate:number:number"),
	...declare("wh_v_anda_recall_perf", "wh_anda_recall_runs", "day:time:number run_count:number:number avg_latency_ms:number:number max_latency_ms:number:number avg_hit_count:number:number"),
	...declare("wh_v_anda_recall_sources", "wh_anda_recall_runs", "day:time:number sources_used:string:identifier run_count:number:number"),
	...declare("wh_v_anda_recall_trend", "wh_anda_recall_runs", "day:time:number min_worst_recall_at_k:number:number avg_worst_recall_at_k:number:number scored_run_count:number:number"),
	...declare("wh_v_error_burn", "wh_events", "hour_bucket:time:number warning_count:number:number"),
	...declare("wh_v_sync_dlq_trend", "wh_sync_dlq", "day:time:number source:string:identifier failure_count:number:number"),
	...declare("wh_v_sync_lag", "wh_sync_runs", "table_name:string:identifier rows:number:number newest_ingested_at:time:number lag_hours:number:number"),
	...declare("wh_v_corpus_lag", "wh_docs", "dataset:string:identifier doc_count:number:number newest_updated_at:time:number lag_hours:number:number"),
	...declare("wh_v_graph_progress", "wh_graph_steps", "graph_id:string:identifier total_steps:number:number done_count:number:number blocked_count:number:number"),
	...lakehouseColumns,
];
