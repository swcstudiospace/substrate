---
phase: 133-observability
verified: 2026-12-24T00:00:00Z
status: human_needed
score: 8/10 must-haves verified
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "Bring up the Superset twin per docs/runbooks/superset-twin.md, then run the smoke, dashboard diff and config review checklist (XFD-44)."
    expected: "Healthy, read-only against derived stores; the reader is refused wh_events and INSERT."
    why_human: "Live deployment is owner-gated."
  - test: "On the twin, add the bearer-adding proxy, Celery and Redis, then let an alert fire (XFD-48)."
    expected: "Exactly one fabric.alert.superset.fired event, numbers only."
    why_human: "Neither is in the deployment record."
  - test: "Open GET /superset/view on a live twin with a screen reader (XFD-49)."
    expected: "State changes are announced; focus does not move."
    why_human: "Tests assert markup only."
  - test: "Apply TRACE_ID_MIGRATION's expand statement to the live Timescale mirror (XFD-43)."
    expected: "trace_id column exists; writes are unaffected."
    why_human: "Live database action."
---

# Phase 133: Observability Verification Report

**Status:** human_needed. No gaps. 8 satisfied, 2 parked. Initial verification by static read of `.wt/continue`. No tests, build or gsd-tools were run, so covered_files and covered_digest are omitted.

| Feature | Verdict | Implementation and wiring | Behaviour test |
|---|---|---|---|
| XFD-41 | satisfied | obs/plane-telemetry.ts:34-44; mcp/observe.ts:447-450; mcp/service.ts:2591-2592, 8492, 8522, 2794 | obs/plane-telemetry.test.ts:12-29; mcp/superset/routes.test.ts:142-151, 158-162 |
| XFD-42 | satisfied | obs/plane-telemetry.ts:61-73; mcp/service.ts:2581, 8953-8966; mcp/observe.ts:365-379, 389; mcp/server.ts:1132 | obs/plane-telemetry.test.ts:67-86; mcp/superset/routes.test.ts:153-155, 163 |
| XFD-43 | satisfied | mcp/timescale-ledger.ts:35-39, 95, 124-125, 151-175; reached from scripts/ledger-read-eval/run.ts:273 | mcp/timescale-ledger.pg.test.ts:63-89 (skips without SUBSTRATE_TEST_PG_URL; CI exports it, .github/workflows/ci.yml:17) |
| XFD-44 | parked (live twin, owner-gated) | infra/superset/; mcp/planes/superset.ts; mcp/service.ts:2794; default off at mcp/flag-registry.ts:512 | scripts/superset-assets.test.ts:21-39 (record shape only) |
| XFD-45 | satisfied | infra/superset/assets/datasets/; scripts/superset-assets.ts; infra/superset/bootstrap.py:46-51 | scripts/superset-assets.test.ts:41-45 |
| XFD-46 | satisfied | scripts/superset-dashboards.ts; package.json:32 | scripts/superset-assets.test.ts:95-126 |
| XFD-47 | satisfied | infra/superset/superset_config.py:13-16; roles.json via bootstrap.py:57-67; reader-grants.sql | mcp/superset/roles.test.ts:14-39, 43-56 |
| XFD-48 | parked (live alerts) | mcp/superset/alert-bridge.ts:50-83; mcp/server.ts:1255-1256; mcp/service.ts:2289; mcp/fabric/subjects.ts:53; live path blocked, docs/runbooks/superset-twin.md:67-71 | mcp/superset/alert-bridge.test.ts:27-50 |
| XFD-49 | satisfied (browser sign-in stays parked) | mcp/superset/routes.ts:36-39, 52-73; mcp/server.ts:1260-1261 | mcp/superset/routes.test.ts:59-93; checklist at docs/runbooks/superset-twin.md:79-89 |
| XFD-50 | satisfied | scripts/superset-smoke.ts (runs in bun test, so in verify); package.json:31 | scripts/superset-smoke.test.ts:19-50 |

## Gaps

None.

## Notes (not gaps)

- **XFD-42 parked dead-letter depth: the stated reason is stale.** Phase 129's `fabric.dlq.` subjects exist (mcp/fabric/subjects.ts:63).
  - The acceptance asks only for outbox depth, breaker state and sync lag, so the feature is met.
  - A search found no production caller of `handleDelivery` (mcp/fabric/dlq.ts:144), so nothing feeds those subjects.
  - The `fabric_dlq` table is counted (mcp/fabric/consistency-live.ts:193-200) but not exported as an OTLP gauge. That gauge could be added now, and the park entry should be reworded.
- **XFD-47:** `supersetRoleFor` (mcp/superset/roles.ts:36) has only test callers. Superset config, roles and grants enforce deny by default, and no code assigns `substrate_operator`.
- **View access (PR #479 context):** any authenticated surface may use both routes (routes.ts:32-39; routes.test.ts:111-113). The guest token is aggregate-only.
- **XFD-43:** the live mirror's writer is not in this repository.
- **XFD-42 test coverage:** no test drives a non-null outbox depth or sync lag from the service into the gauges.
