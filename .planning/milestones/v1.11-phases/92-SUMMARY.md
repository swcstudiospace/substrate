Branch `gsd/v1-11-92-projection` (from main `bb17b3f3`). 3 waves, 6 units + 2 fix-ups, all green.

## What shipped (extend-only, no new central paths)

- Header parse in ingest (tolerant, fail-open, legacy-never-rejected, bounded retry).
- Provenance sidecar (migration 53) + recall-inline carry.
- Pure drift kernel (`corpus/drift.ts`) + ingest wiring + report surfacing.
- Census runner + live 743-file baseline (all legacy, expected).
- Store flip so recall surfaces drifted (fail-closed both directions).

## Verification

- `tsc --noEmit`: clean at every commit point.
- 284/284 across 9 suites (ingest 70 incl. wrap-up, drift 15, census 4, store 3+14skip, index-store 21, migrate 59+6skip, archive, routes).
- End-to-end fixture proof per the Done clause; live census counts published.

## Deviations / notes

- Duplicate dispatch mid-phase (P92U3Drift-2 etc.): stood down cleanly with zero edits; no clobbering. Lesson recorded: check live jobs before re-dispatching.
- N5 fallback defaults applied throughout (5m/15m label stale; 5% recall standby): recorded in N5-AMBUGUITIES; owner decisions q1 (SSH host), q2 (30-day gated) embedded in Phase 95/97 criteria.
- Notion step rows: Linear sub-issues closed Done (n1 7/7, Wave 2-5 41/41); Notion row updates unavailable (bridge tool schema) — recorded, ultrathink-sync to reconcile.

## Tracking

Linear v1.11 phase issue SPE-41220 (steps = work items) with verification comment; graph nodes n1–n7 tracked in SPE-41236–41246 with sub-issues closed Done in Linear. Next: Phase 93 (freshness) — separate kickoff.
