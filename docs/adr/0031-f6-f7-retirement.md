# ADR 0031: The F6/F7 tables are retired; F5's ordered event log stays, wired to the steering audit

- **Status:** Accepted (executed by migration step 73 in the same change)
- **Date:** 2026-12-27
- **Deciders:** Substrate Data Forensic programme, Wave 7 item FR-06 (SUBSTRATE-127), on the per-table census below

## Context

Migration step 52 (`eventlog_causal_retrieval`) created three append-only tables as one family: `ordered_event_log`
(F5), `causal_recall_items` (F6) and `retrieval_evals` (F7). The W2 forensic census (FR-06) found the family
DDL-only: no insert paths, no rows — a dead surface that looks alive. FR-06 requires every table to either receive
live inserts from a named writer or be retired by ADR.

The Wave 7 re-census (2026-12-27, code at f94f7cc4 + the W7 merges, production TimescaleDB) found the family has
split since W2:

| Table | Insert path | Readers | Live rows | Verdict |
|---|---|---|---|---|
| `ordered_event_log` (F5) | Yes — the planning steering store writes it in the same transaction as `planning_steering_audit` (`planning/steering-store.ts`, the steering audit path) | The steering audit trail | 2 (real steering events, 2026-12-25) | **Wired. Stays.** |
| `causal_recall_items` (F6) | None anywhere in the tree | None | 0 | **Retired.** |
| `retrieval_evals` (F7) | None anywhere in the tree | None | 0 | **Retired.** |

No design consumer for F6 or F7 exists in code: nothing writes them, nothing reads them, and the functions they were
named for are served by other machinery — causal recall by the Hindsight banks and the memory planes, retrieval
evaluation by the recall canary and its ledger events. Keeping their DDL would keep the dead surface looking alive,
which is the defect FR-06 names.

## Decision

1. **F5 stays.** `ordered_event_log` is a live, wired table whose writer is the steering audit path; it is not part
   of this retirement. Its archive classification (a hint log outside the archive's closed table list) is unchanged.
2. **F6 and F7 are retired.** Migration step 73 drops `causal_recall_items` and `retrieval_evals`. Both held zero
   rows at the census, but the census is a point-in-time fact, so step 73 fails closed: a `do` block takes an
   ACCESS EXCLUSIVE lock on each table, held until the step's transaction commits, so no row can be inserted
   between the check and the drop, then raises before either drop when either table holds a row, and the drop can
   never destroy data. Step 73's `down` recreates both tables exactly as step 52 defined them, so a rollback
   restores the (empty) surface without loss.
3. **No replacement is built.** If causal-recall items or retrieval evaluations ever gain a real consumer, they
   return as a new migration with a named writer in the same change — never as DDL ahead of a writer again.

## Consequences

- The index schema loses two empty tables. The migrate-contract `tables` allowlist keeps its `causal_recall_items` and
  `retrieval_evals` entries (now marked retired by step 73): step 52's applied text is immutable and still creates
  both, as does step 73's `down`, so rule (d) still needs them. The destructive allowlist gains step 73's entry, and
  a contract test pins step 73's `down` to step 52's statements for both tables, so a rollback restores exactly the
  tables step 52 created.
- The archive schema hash does not change in either direction. `schemaHash()` (`index-archive-spec.ts`) hashes only
  the archive's closed table list (`ARCHIVE_TABLES`). Neither F6 nor F7 was ever on that list: like F5, both sat
  outside it as operational logs. So step 73's `up` (the drops) and its `down` (the recreation) leave the hash where
  it was. Archives written and verified before step 73 still pass `verify-archive` after it, and no re-verification
  step is needed.
- A future reader of step 52 should read it with this ADR: its family of three is a family of one since step 73.
