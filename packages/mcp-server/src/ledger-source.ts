/**
 * Which store serves the ledger reads.
 *
 * `dual` is the production behavior and the default: ledger reads go to
 * GreptimeDB, and the TimescaleDB index serves its own (graph, memory, brief)
 * queries alongside. `timescale` is the single-source eval mode: a
 * Timescale-backed reader answers the same ledger-read interface over mirrored
 * rows, so the storage eval can compare the two on identical query sets.
 *
 * Nothing in the production path imports this: existing construction sites
 * keep their behavior whatever this resolves to. Only the storage-eval harness
 * branches on it.
 */
export type LedgerSource = "dual" | "timescale";

/** Resolve the ledger source from the environment. Anything but an exact (case-insensitive, trimmed) `timescale` is `dual`. */
export function resolveLedgerSource(env: Record<string, string | undefined> = process.env): LedgerSource {
	return (env.SUBSTRATE_LEDGER_SOURCE ?? "").trim().toLowerCase() === "timescale" ? "timescale" : "dual";
}
