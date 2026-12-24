---
phase: 135-derived-planes
verified: 2026-12-24T00:00:00Z
status: gaps_found
score: 8/10 must-haves verified
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "XFD-61: the v1.18 producer-only partial (NF21) is closed"
    status: partial
    reason: "The telemetry producer-to-twin path is proven, but NF21 stays open: there is no verdict joiner and no replay runner (v1.18-MILESTONE-AUDIT.md:125-136)."
    artifacts:
      - path: "packages/mcp-server/src/recall-replay.ts"
        issue: "replayRecalls (line 64) has no production caller; only tests import it"
    missing:
      - "A verdict joiner over the fabric-cdc.recall records"
      - "A replay runner (script or entry point) that calls replayRecalls, with tests"
  - truth: "XFD-68: anchored hours are written to ledger_periods with signature, cluster=devnet and verdict, and read back on the twin"
    status: partial
    reason: "The row join and live table port exist, but no production command calls writeLedgerPeriods and the twin test reads no hour row back. The parked reason (waits on phase 130's catalog and table and the owner's R2 answer) is out of date: both are on main, with a self-hosted twin."
    artifacts:
      - path: "packages/mcp-server/src/planes/iceberg-ledger-periods.ts"
        issue: "writeLedgerPeriods (line 88) is called only by tests"
      - path: "packages/mcp-server/src/iceberg-lakehouse.ts"
        issue: "ledgerPeriodsPort (line 51) is used only by iceberg-lakehouse.test.ts"
      - path: "scripts/iceberg-lakehouse.ts"
        issue: "COMMANDS (line 35) has no command that writes anchored hours; write-period (line 130) writes the archive day only"
      - path: "packages/mcp-server/src/iceberg-lakehouse.twin.test.ts"
        issue: "no anchored-hour write or read-back"
    missing:
      - "A command that reads ledger periods, anchors rows and chain evidence and calls writeLedgerPeriods(ledgerPeriodsPort), gated by SUBSTRATE_ICEBERG and the devnet guard"
      - "A twin test that writes hour rows and queries them back"
human_verification:
  - test: "XFD-66: record the first anchored hour after restore from the production host (journal line, signature read-back, and whether a fabric.ledger.anchor.sent envelope was published)"
    expected: "One hour, its devnet signature and, with SUBSTRATE_NATS on for the job, one sent envelope"
    why_human: "Production host evidence. The parked reason 'anchor timer is not restored' is out of date (PR #472, hourly anchoring), so the record can now be taken read-only."
  - test: "XFD-67: run anchor-gap-plan-run.ts read-only on the production ledger and record its output for the real gap"
    expected: "A dry-run plan, or exit 0 for no gap; nothing sent. Hours older than seven days, if any, are listed for --period runs"
    why_human: "Reads the production ledger"
  - test: "XFD-61/XFD-100: owner decision on NF21"
    expected: "Build the joiner and runner, record a waiver, or state that XFD-61 covers only the telemetry producer"
    why_human: "The v1.18 archive decision is owner-held; XFD-61's title names the telemetry producer 'NF21 completion'"
---

# Phase 135: Derived planes promotion and devnet ledger events. Verification Report

**Status:** gaps_found. **Score:** 8/10. Initial verification.

Method: static reading of code and tests on branch `docs/v119-verification`. No tests were run, `gsd-tools` was not used, and no `covered_files`/`covered_digest` fingerprint was computed. Some files could not be read directly (policy refusal), so they were checked by search. The timestamp carries the date only. Paths below are under `packages/mcp-server/src/` unless they start elsewhere.

## Features

| ID | Verdict | Code and wiring | Behaviour test |
| --- | --- | --- | --- |
| XFD-61 | **gap** | Producer wired: `index.ts:157` → `service.ts:8519` → `service.ts:7082-7087`; sink loop `extra-planes-analytics.ts:38,70-75`; flags `flag-registry.ts:539-540` default off. NF21 clause not met | `clickhouse-twin.test.ts:117-138` (live, skips when unset); `extra-planes-analytics.test.ts:28-60` |
| XFD-62 | satisfied | Flag `flag-registry.ts:503` default off | `planes/qdrant.twin.test.ts:21-54` (fake always; live `:64` skips when unset), dimension refusal `:43-46` |
| XFD-63 | satisfied | `scripts/redpanda-topics.ts:35-88`, dry-run only (`:46`); flag `flag-registry.ts:506` | `redpanda-topics.test.ts:49-75` (GET only, `:57`), lag rows `:28-35` |
| XFD-64 | satisfied | `clickhouse-migrations.ts:2` statement pairs, applied by an operator from the runbook by design | `clickhouse-twin.test.ts:90-113` (live, skips when unset); read-only guard `:84-85`; rules `:23-51` |
| XFD-65 | satisfied | `service.ts:8520,8605-8613,2801,7159-7193`; flag `flag-registry.ts:521` default off | `dataplane-router.test.ts:36-58`; `anda/recall-compose.test.ts:774-795` (all derived stores skipped, provenance kept); `anda-wiring.service.test.ts:66-111` |
| XFD-66 | satisfied (host record outstanding) | `anchor.ts:131,524`; `anchor-run.ts:57-81`; unit `infra/vps/substrate-anchor.service:23`; flag `flag-registry.ts:496` | `anchor.test.ts:1240-1305` (exactly one envelope, payload, key, off mode) |
| XFD-67 | satisfied (real-gap plan output parked on the operator) | `fabric/status.ts:370`; `service.ts:8555-8593`; `anchor-gap-plan-run.ts:5` | `anchor-gap.service.test.ts:46-62`; `anchor-gap-plan-run.test.ts:16-39`; `loop-anchor-economics.test.ts:145-156` |
| XFD-68 | **gap** | `planes/iceberg-ledger-periods.ts:88`, `iceberg-lakehouse.ts:51`; no production caller | Rows and guard: `planes/iceberg-ledger-periods.test.ts:24-50`; port: `iceberg-lakehouse.test.ts:78-82` |
| XFD-69 | satisfied | `service.ts:2762-2775`; `anda/wiring.ts:543-545`; `anda/decision-events.ts`; flag `flag-registry.ts:1226` default off | `anda/decision-events.test.ts:44-90`; `anda/wiring.test.ts:487-506` (no second send) |
| XFD-70 | satisfied | `.planning/milestones/v1.18-MILESTONE-AUDIT.md:123-136` carries NF21 open and the archive held | Planning artifact; the proof is the diff-reviewed addendum, so no test applies |

## Gaps summary

1. **XFD-61:** NF21 has a producer and a library but no joiner or runner. The archive decision is owner-held; building those two pieces is not.
2. **XFD-68:** nothing outside tests writes anchored hours, and no twin read-back exists. A real R2 write stays owner-gated; the command and the twin proof do not.

## Notes

- `135-derived-planes/SUMMARY.md` says `SUBSTRATE_ICEBERG` accepts only `off`. It now accepts `off | shadow | enforce` (`flag-registry.ts:516`).
- The parked rows at `v1.19-XFD-MILESTONE-AUDIT.md:230` and `:232` give out-of-date reasons.
- The live twin tests for XFD-61, XFD-62 (live half) and XFD-64 skip when their URLs are unset. Their live results rest on the SUMMARY's account and were not re-run.
