# Phase 96 SUMMARY — Backup and a tested restore: COMPLETE (schedule pending owner enable)

Branch `gsd/v1-11-96-backup`, pushed. All work landed and verified.

## Outcome vs plan

- Inventory done with GAPs stated, not hidden: full restores exist for the Timescale index; Greptime ledger is verify-only (no restore path — flagged); collector state is plain-copy; LightRAG backup waits on the Phase 94 standby decision.
- Nightly encrypted off-box backup built and proven end-to-end against the owner's host (reachable, key pinned, drill blob cleaned up).
- Retention 7+4 delete-oldest-first implemented AND suite-proven (a real leak caught and fixed).
- First drill happened IN this phase, supervised-style with per-step evidence — the D-D3 failure mode (runbook-only) avoided.

## Carry-forward (explicit)

- Nightly schedule DISABLED by design: owner enable checklist in runbook (key file, fingerprint, first observed nightly). Nothing runs until then.
- Greptime restore path: open GAP for a future phase (verify-only is the current posture).
- `/srv/backups/substrate` default path documented; owner corrects if different.
- Merge green-light still blocked on the Greptile trial (standing item).
