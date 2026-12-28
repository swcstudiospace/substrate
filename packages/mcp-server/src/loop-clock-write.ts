/**
 * GSPL Timescale clock — live write path (Phase 3, unit U4).
 *
 * `clockInsertSql` builds the parameterized INSERT for one `loop_transitions`
 * row; `insertClockEvent` executes it through any store exposing `query`.
 *
 * Safety contract:
 * - Values are bound as parameters ($1..$9), never interpolated into the SQL
 *   text. `clockInsertSql` is a pure function of the event: the SQL string
 *   is constant, only `params` vary with the event.
 * - Writes are gated by `SUBSTRATE_LOOP_CLOCK` (default off). With the flag
 *   off, `insertClockEvent` returns `{ applied: false }` without touching the
 *   store at all.
 * - A failure from the store is fail-open: it surfaces as
 *   `{ applied: false, error: <error name> }` and never throws. The live
 *   loop must not break because the clock write failed.
 *
 * Migration note: `loop_transitions` and its hypertable are additive DDL
 * (`LOOP_CLOCK_DDL_STATEMENTS` in `loop-clock.ts`, applied by the boot
 * migrator path). No new migration is needed for this unit: the table
 * exists before any insert runs, and the insert runs only when the flag
 * is on.
 */
import { envFlag } from "./env-flag.ts";
import type { LoopTransition } from "./loop-clock.ts";

/** The environment variable that gates live clock writes. */
export const LOOP_CLOCK_ENV = "SUBSTRATE_LOOP_CLOCK";

/** The minimal store surface `insertClockEvent` needs: a parameterized query. */
export interface LoopClockStore {
	query(sql: string, params: readonly unknown[]): Promise<unknown>;
}

/** What `insertClockEvent` reports: applied, gated off, or failed open with the error name. */
export type InsertClockResult = { readonly applied: true } | { readonly applied: false; readonly error?: string };

/**
 * The parameterized INSERT for one transition. The SQL text is constant;
 * every event value travels in `params` as $1..$9 — no string interpolation.
 */
export function clockInsertSql(event: LoopTransition): { sql: string; params: readonly unknown[] } {
	const sql =
		"insert into loop_transitions (graph_id, node_id, ts, phase, from_state, to_state, correlation_id, seq, recorded_ts) values ($1, $2, $3, $4, $5, $6, $7, $8, $9)";
	const params: readonly unknown[] = [
		event.graph_id,
		event.node_id,
		event.ts,
		event.phase,
		event.from_state,
		event.to_state,
		event.correlation_id,
		event.seq,
		event.recorded_ts,
	];
	return { sql, params };
}

/** `SUBSTRATE_LOOP_CLOCK`: on or 1/true/yes enables live writes. Anything else, unset included, is off. */
export function loopClockEnabled(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
	return envFlag(env[LOOP_CLOCK_ENV]);
}

/**
 * Insert one transition when `SUBSTRATE_LOOP_CLOCK` is on. Flag off returns
 * `{ applied: false }` without touching the store. A store error is
 * fail-open: `{ applied: false, error: <error name> }`, never a throw.
 */
export async function insertClockEvent(
	store: LoopClockStore,
	event: LoopTransition,
	env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<InsertClockResult> {
	if (!loopClockEnabled(env)) return { applied: false };
	const { sql, params } = clockInsertSql(event);
	try {
		await store.query(sql, params);
		return { applied: true };
	} catch (error) {
		return { applied: false, error: error instanceof Error ? error.name : "UnknownError" };
	}
}
