# Phase 99 VERIFICATION — Coverage baseline for the fabric

Branch `gsd/v1-11-99-coverage` (stacked on 98). Commit a435304 (+527). LAST v1.11 phase.

## What shipped

- `docs/fabric-coverage-baseline.json` (v1): live capture via existing builders — 8 rows (ok 2: timescaledb-index, tailscale-proxy; degraded 1: corpus freshness breach; unavailable 4: dragonfly, greptime, lightrag, hindsight; unconfigured 1: tei) + honest notes (lightrag standby-94, greptime cold-boot verdict, tei unconfigured).
- `scripts/fabric-coverage-check.ts` + 11 fixture tests: read baseline, capture current via same builders, rank ok<degraded<unavailable/unconfigured (worse=regression, better=improvement, lateral-down=regression); exit 0 clean-or-improved / 1 regression with named rows / 2 usage-internal; never writes.
- No builder changes, no secrets (fabric types exclude them by design), no CLI registration (script is the runner).

## Verification

- `tsc --noEmit`: clean, no fix-ups needed.
- Fabric union: 89/89 (check 11 + gather/status/compliance/optimize 78). docs-lint 23/23.
- LIVE run: `fabric-coverage: clean (ok=2 degraded=1 unavailable=4 unconfigured=1)`, exit 0 — cold-boot verdicts reproduce deterministically, baseline-vs-now compares clean.
- Cold-boot honesty note: greptime/dragonfly/hindsight read `unavailable` in a fresh process while the planes may serve; the baseline pins the BUILDER verdict, not a down plane — documented in notes, and any live-warm improvement exits 0 (not a false alarm).
