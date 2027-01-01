/**
 * Which warehouse views each Superset role may read (v1.19 phase 133, XFD-47). Deny by default: a principal nobody mapped, and an
 * embedded view whoever opens it, gets the aggregate role; a view that is not listed is refused to every role.
 *
 * `infra/superset/roles.json` is this table as the twin's bootstrap applies it, and `reader-grants.sql` is the warehouse user's
 * grants; `roles.test.ts` holds all three to one another. No role reads a base table or a view with a row per event, session or
 * memory, so no summary, body or payload can reach Superset.
 */

/**
 * Totals per day, hour or table: no id, name or text of anything an agent wrote. The allowed label columns (surface, member,
 * tool) are closed-set names, not agent-written text.
 */
export const AGGREGATE_VIEWS = [
	"wh_v_anchor_event_gap",
	"wh_v_anchor_trend",
	"wh_v_anda_decisions_daily",
	"wh_v_anda_recall_perf",
	"wh_v_anda_recall_sources",
	"wh_v_anda_recall_trend",
	"wh_v_error_burn",
	"wh_v_sync_dlq_trend",
	"wh_v_sync_lag",
	"wh_v_tool_calls_daily",
] as const;

/** Totals too, but each row names a graph or dataset, so only an operator reads them. */
export const OPERATOR_VIEWS = ["wh_v_corpus_lag", "wh_v_graph_progress"] as const;

export type SupersetRole = "substrate_aggregate" | "substrate_operator" | "substrate_service";

/** `substrate_service` is the account this server signs in with: it mints guest tokens and runs the smoke, over the aggregate views. */
export const SUPERSET_ROLES: Readonly<Record<SupersetRole, readonly string[]>> = {
	substrate_aggregate: AGGREGATE_VIEWS,
	substrate_operator: [...AGGREGATE_VIEWS, ...OPERATOR_VIEWS],
	substrate_service: AGGREGATE_VIEWS,
};

/** The role of a substrate principal, as the server established it: the bearer's surface and whether it is an operator's. */
export function supersetRoleFor(principal: { surface: string | null; isOperator: boolean }): SupersetRole {
	return principal.surface !== null && principal.isOperator ? "substrate_operator" : "substrate_aggregate";
}

export function mayReadDataset(role: SupersetRole, dataset: string): boolean {
	return SUPERSET_ROLES[role].includes(dataset);
}
