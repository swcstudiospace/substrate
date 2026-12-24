---
phase: 132-consistency
verified: 2026-12-24T00:00:00Z
status: gaps_found
score: 5/10 must-haves verified
behavior_unverified: 2
behavior_unverified_items:
  - truth: "XFD-35: parity sampler probes Qdrant, LightRAG and Anda live wiring"
    test: "Read the live parity wiring in cross-resource-run.ts and fabric/consistency-live.ts"
    expected: "Every derived plane is probed from configuration"
    why_human: "Live wiring not read: reads refused by host policy (see Limits)"
  - truth: "XFD-38: forget probes live wiring in cross-resource-run.ts and fabric/consistency-live.ts"
    test: "Read the live forget wiring in cross-resource-run.ts and fabric/consistency-live.ts"
    expected: "Every derived plane is probed from configuration"
    why_human: "Live wiring not read: reads refused by host policy (see Limits)"
overrides_applied: 0
gaps:
  - truth: "XFD-31: verify gives a per-store verdict for Greptime, Timescale, Databend and Iceberg"
    status: partial
    reason: "Live Iceberg leg is off; phase 130 has landed, so the parked reason is stale."
    artifacts:
      - path: "packages/mcp-server/src/fabric/consistency-live.ts"
        issue: "iceberg leg off (cross-resource-run.test.ts:174)"
      - path: "docs/runbooks/cross-resource-consistency.md"
        issue: "line 21 says no plane is built"
    missing:
      - "Live Iceberg manifest reader over planes/iceberg.ts ledger_events, off when unconfigured, with an injected-mismatch test"
  - truth: "XFD-36: triple compares ledger, Databend and Iceberg heads and counts"
    status: partial
    reason: "Same missing reader; production triple is partial at best."
    artifacts:
      - path: "packages/mcp-server/src/fabric/consistency-live.ts"
        issue: "third leg always off"
    missing:
      - "Feed the Iceberg leg (ledger_events, or ledger_periods root and event_count) into triple, tested through the live reader"
  - truth: "XFD-39: bounded resumable dry-run-default Iceberg backfill"
    status: partial
    reason: "--plane iceberg is refused citing phase 130 (cross-resource-run.test.ts:73), which has landed."
    artifacts:
      - path: "packages/mcp-server/src/cross-resource-run.ts"
        issue: "refuses the iceberg plane"
      - path: "docs/runbooks/cross-resource-consistency.md"
        issue: "line 39 says Iceberg has no plane"
    missing:
      - "Iceberg backfill ports for fabric/backfill.ts, building on writePeriod (iceberg-lakehouse.ts:42)"
human_verification:
  - test: "Read the live parity and forget wiring in cross-resource-run.ts and fabric/consistency-live.ts"
    expected: "Every derived plane is probed from configuration"
    why_human: "Reads refused by host policy"
  - test: "Read fabric/manifest.ts, fabric/manifest.test.ts, fabric/lag.test.ts"
    expected: "One injected mismatch per store; ok, stale, unknown and skewed lag cases"
    why_human: "Reads refused by host policy"
---

# Phase 132: Cross-resource consistency and reconciliation Verification Report

**Status:** gaps_found. **Score:** 5/10 (XFD-35 and XFD-38 behavior-unverified: live wiring not read). Initial verification.

## Limits

The host policy refused `read`, `status`, `write` and the heredoc fallback partway through. `cross-resource-run.ts`, `fabric/consistency-live.ts`, `fabric/manifest.ts`, `fabric/manifest.test.ts` and `fabric/lag.test.ts` were not read, and their refused content was not fetched another way. No tests were run. No `covered_digest` (gsd-tools unavailable).

## Features

Paths are relative to `packages/mcp-server/src/` unless they start with `scripts/`, `packages/`, `infra/` or `package.json`.

| ID | Verdict | Wiring | Test evidence |
|---|---|---|---|
| XFD-31 | gap (Iceberg) | package.json:45 | cross-resource-run.test.ts:80-85, 170-174 |
| XFD-32 | satisfied | service.ts:8944-8973, fabric/gather.ts:86,173, fabric/status.ts:114 | fabric/consistency-tally.test.ts:15-18 |
| XFD-33 | satisfied | package.json:46; test scans the real tree | scripts/dedupe-key-scan.test.ts:30-35 |
| XFD-34 | satisfied | cross-layer-reconcile-run.ts:195,299; infra/vps/substrate-cross-layer-reconcile.service:27 | fabric/reconcile-rows.test.ts:25-64 |
| XFD-35 | present, behavior unverified; Anda leg parked | `check:resources parity` (live wiring not read) | fabric/presence.test.ts:23-59; cross-resource-run.test.ts:105-107 |
| XFD-36 | gap (Iceberg) | `check:resources triple` | cross-resource-run.test.ts:97-101 |
| XFD-37 | satisfied | fabric/lag.ts:13, fabric/reconcile-rows.ts:8, verify clocks | fabric/clock-skew.test.ts:8-27; cross-resource-run.test.ts:90-92 |
| XFD-38 | present, behavior unverified; Anda leg parked | `check:resources forget` (live wiring not read) | fabric/presence.test.ts:68-101; cross-resource-run.test.ts:108-111 |
| XFD-39 | gap (Iceberg); ClickHouse leg parked | `check:resources backfill` | fabric/backfill.test.ts:60-99; cross-resource-run.test.ts:185-199 |
| XFD-40 | satisfied | server.ts:1242, service.ts:8969-8983 | packages/observability/src/consistency-slo.test.ts:12-44; fabric/consistency-tally.test.ts:24-35 |

`SUBSTRATE_CONSISTENCY_EVENTS` is registered, default off (flag-registry.ts:422).

## Parked

- Anda leg (XFD-35, XFD-38): pinned Nexus has no read by entry id (MF16, owner-held). Nothing seen that changes this.
- ClickHouse backfill (XFD-39): the plane port cannot seek the Redpanda topic. Carried from the audit; port not re-checked.

## Notes

- XFD-40: index, coordination and presence classes stay `insufficient-data` until fed (consistency-tally.test.ts:21-24).
- Forget leaves the Qdrant point and `wh_memory` row (SUMMARY). XFD-38 reports them; deletion is outside its acceptance.
