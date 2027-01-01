---
phase: 131-cloud-placement
verified: 2026-12-24T00:00:00Z
status: human_needed
score: 9/10 must-haves verified
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "XFD-26: open a SpacetimeDB Cloud account within the zero spend cap, publish a presence module, measure hosted upsert-and-list p50 and monthly cost, then re-judge docs/spacetimedb-spike.json"
    expected: "The record states a measured latency and cost and a go or no-go against the pre-written criteria (p50 <= 50 ms, <= US$10/month)"
    why_human: "Account creation is human-gated; no live adapter exists and no cloud call has been made"
---

# Phase 131: Cloud placement for hosted databases — Verification Report

**Phase goal:** XFD-21..30, every behaviour behind a default-off flag, authoritative data local.
**Status:** human_needed. No gaps found; XFD-26 is parked on a human-gated account.
**Re-verification:** No (initial).

Static verification only: code and tests were read, nothing was run. `gsd-tools` was not used, so no
`covered_files`/`covered_digest` fingerprint is recorded. `src/` means `packages/mcp-server/src/`.

## Features

| ID | Verdict | Code and wiring | Test that asserts the behaviour |
| --- | --- | --- | --- |
| XFD-21 cloud-tls endpoint class | satisfied | `src/db-endpoints.ts:10-27,57-58`; boot refusal `src/config.ts:3072-3091`, applied `:3127-3133`; `SUBSTRATE_DB_CLOUD_SUFFIXES` empty by default `src/flag-registry.ts:843` | `src/db-endpoints.test.ts:187-216` matrix, `:218-237` bypass cases; `src/planes/cloud.test.ts:101-138` |
| XFD-22 placement policy | satisfied | `src/dataplane-router.ts:100-143`, `placeRoute` `:160`; caller `src/planes/cloud.ts:91` (`readPlaced`), used by `src/service.ts:8651` and `src/planes/databend-cloud.ts:24` | `src/dataplane-router.test.ts:66-112` matrix and refusal cases |
| XFD-23 TimescaleDB Cloud read path | satisfied | `src/planes/timescale-cloud.ts:30,101-109,154-156`; built only when set `src/service.ts:2732-2733`; reached from `:5000` and `:5460`; flag `src/flag-registry.ts:698` | `src/planes/cloud.test.ts:143-177` guard, nothing sent; `:179-190` placed read; `:193-199` unset parity; `:538-545` live read-only check, needs `SUBSTRATE_TEST_PG_URL` |
| XFD-24 Dragonfly counter gate | satisfied | `src/fabric/dragonfly-readiness.ts:299-327`; `src/service.ts:8663-8667`; boot refusal `src/index.ts:81-95`; flag default off `src/flag-registry.ts:900`; `docs/adr/0027-hosted-read-copies.md` | `src/fabric/dragonfly-readiness.test.ts:190-218`; `src/boot-refusal.test.ts:132-148` (exit 78 and 75) |
| XFD-25 Databend twin dry run | satisfied | `scripts/databend-sync.ts:943-949,1686`; `package.json:55`; `SUBSTRATE_DATABEND` default off `src/flag-registry.ts:1117` | `scripts/databend-sync.test.ts:862-873` (every statement listed, zero requests); `:875-881` recorded-DDL diff |
| XFD-26 SpacetimeDB spike | parked | `scripts/spacetime-spike.ts`; `docs/spacetimedb-spike.json:12-33` latency and cost `unmeasured`, no-go; `SUBSTRATE_SPACETIME` off-only `src/flag-registry.ts:290` | `scripts/spacetime-spike.test.ts:10-58` proves judging logic and no production use, not measured latency or cost |
| XFD-27 secret-refs in status | satisfied | `src/service.ts:2025-2026` (`withholdCloudError`), `:16874`, rows `:8655-8659`; `src/planes/cloud-settings.ts:18-22` | `src/planes/cloud.test.ts:392-435` sentinel test; `:447-450` |
| XFD-28 cloud-down failover | satisfied | `src/planes/cloud.ts:38-101`; reprobe timer `src/service.ts:8631-8640`, started `src/index.ts:158` | `src/planes/cloud.test.ts:226-253`, `:256-305`, `:336-349`, `:356` |
| XFD-29 latency and cost baseline | satisfied | `docs/cloud-latency-baseline.json`; `scripts/cloud-latency-baseline.ts:23,69` | `scripts/cloud-latency-baseline.test.ts:8-32` |
| XFD-30 idle Railway Dragonfly | satisfied | `.planning/STATE.md:1027-1032`: deferred, dated 2026-12-22, no Railway write | The decision record is the catalogue's proof; no code behaviour to test |

## Gaps

None.

## Notes (not gaps)

- XFD-29: only loopback rows are measured. Hosted figures and cost are `unmeasured` and go/no-go decisions `undecided`.
- XFD-30: the deferral is to be taken up when HITL Q2 is answered or at v1.19 milestone close, whichever comes first.
- The audit's "Parked XFD items" table has no phase 131 row for XFD-26; it appears only under "Not done" in SUMMARY.md.
- That table parks XFD-81 and the XFD-86 router-matrix leg because "XFD-22 (phase 131) parked". This is false: XFD-22 is implemented and wired. Phase 137 should re-check those reasons.

## Human verification required

1. **XFD-26 hosted spike.** Open the SpacetimeDB Cloud account (zero spend cap), measure latency and cost, and re-judge the record. Until then `presence` stays local-only (`src/dataplane-router.ts:135`).

---

_Verifier: Claude (gsd-verifier)_
