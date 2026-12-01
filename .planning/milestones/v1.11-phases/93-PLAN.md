# Phase 93 PLAN — two file-disjoint units + orchestrator integration

Context: `93-CONTEXT.md`. Worktree `/root/src/worktrees/as-v111-p93` (stacked on 92). Edit only; skip ALL gates/formatters/tests for final verdict (orchestrator verifies). Do not commit. No merges.

## Wave 1 (parallel, file-disjoint)

### U1 — lag metrics (93-n1)

- Extend ONLY: `packages/observability/src/` (new gauge module for ingest lag + co-located test strongly preferred; touch existing gauge/breaker files only if the harness requires registration, then minimally) + `docs/observability.md` (and `docs/dashboards.md` ONLY if it mirrors the same metric tables — read-only check first).
- Change: per-project lag = now − generated-at of newest unreflected projection change + end-to-end file-change → graph-updated latency, with success/backlog/error/retry counts; export a `getIngestLag(project)`-shaped read (exact name per package convention) that returns `{ lagMs, asOf, degraded: boolean }` and NEVER throws (unknown → `{ lagMs: null, ... }`, fail-open).
- Tests: fixture file change timed through ingest matches a stopwatch measurement within tolerance; unit tests for the gauge math (stale computation, empty project, future-dated clamp).
- No service.ts, no brief files, no dispatcher files.

### U2 — alert + header + degrade (93-n2)

- Extend ONLY: brief writer path (`packages/mcp-server/src/brief.ts` + co-located test — discover the exact header emission point, read-only first), steering suggestion path (the file that labels suggestions — discover, read-only first; do NOT touch admission/policy files), dispatcher alert path (discover the Linear-issue-via-dispatcher pattern — likely `packages/dispatcher/` + `packages/mcp-server/src/linear.ts`; read-only first, extend minimally).
- Change: brief gains fixed parseable header (generated-at, graph-as-of, lag) + one human line; steering labels suggestions stale above the SLO threshold (threshold from config, withhold path implemented but default off); breach → exactly one Linear issue per window via dispatcher, auto-resolve on healthy (window keyed, no per-file alerts).
- Consume the U1 lag-read CONTRACT (same signature as U1 exports; mock it in unit tests — do NOT import U1's implementation file; orchestrator proves the integration).
- Tests: forced backlog → exactly one alert fired; brief generated during backlog shows staleness header; quiet-healthy run fires none; stale-label applied above threshold, withheld only when withhold enabled.
- No observability-package source edits, no docs/observability.md edits (U1 owns those).

## Wave 2 (orchestrator integration + verification)

- Orchestrator runs: tsc, union suites, stopwatch-vs-metric check, backlog/alert/header scenario tests, docs-link gate on touched docs.
- Dogfood: this phase SUMMARY recallable through Substrate search with its lag printed (Phase 2's own gate; file the finding on the spot if it misses).

## Shared non-goals

No new dashboard stack, no new MCP tools, no production writes, no live tokens. No new files unless justified in output (path + why inline was impossible).
