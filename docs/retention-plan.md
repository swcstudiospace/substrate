# Tiered retention as a plan (G18)

"Guaranteeing the telling", item 18. **Plan only** (owner's ruling, HITL 2026-12-20): `SUBSTRATE_RETENTION_PLAN=on` registers `retention_plan`, an operator read. It issues no `ALTER`, no `DELETE`, no copy; the reply says `destructive: false`. No migration.

- **Policy.** A hot window in days per event kind: `SUBSTRATE_RETENTION_PLAN_DAYS` (default 90, 1..3650) and `SUBSTRATE_RETENTION_PLAN_KINDS`, a JSON object such as `{"tool.call": 14}`. A malformed value is ignored and named in `problems`.
- **The report.** For each kind that has events: `window_days`, `total`, `beyond_window` (older than the window: the events a tiering would move out of the hot ledger), `within_window`, `oldest`, `oldest_age_days` and `moves_share`; the largest tier-out first, plus totals.
- **How.** One `GROUP BY kind` census of the ledger and, per kind with events, one count older than the kind's cutoff. A ledger that cannot be read is 503, never an empty plan.
- **Moving the data is a separate act.** Tiering to the warehouse (Databend) and expiring from the hot ledger would be an operator's reviewed change, taken from this report; the substrate does neither. Whether the warehouse sync already covers the events a plan would expire is not checked here: confirm it before expiring anything.

Not covered: bytes (the census counts events, not storage), and any scheduling: the report is on demand.
