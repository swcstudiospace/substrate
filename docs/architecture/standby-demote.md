# Standby demote: execution state

Decision: `docs/adr/0012-demote-greptime-and-lightrag-to-standby.md` (Phase 94, 2026-11-29).

**Topology is unchanged until demote executes.** `substrate-prod-greptime` and
`substrate-prod-lightrag` are both still running; no route, flag, or client
points anywhere new. This file tracks execution only.

| Stage | Scope | State |
|---|---|---|
| 1 | `substrate-prod-lightrag` to standby (stop; keep container + volume) | Not executed |
| 2 (gated) | `substrate-prod-greptime` to standby | Blocked on: production Timescale ledger-write cutover + archive continuity + one clean anchor cycle on the new path |

Rollback while stopped is `docker start <container>` (volumes untouched; proofs
measured ≤ ~30 s LightRAG, ≤ ~20 s Greptime recovery). Observation metrics and
rollback criteria: ADR 0012, "One-milestone observation plan".
