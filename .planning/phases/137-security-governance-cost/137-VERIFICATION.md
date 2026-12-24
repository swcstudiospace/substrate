---
phase: 137-security-governance-cost
verified: 2026-12-24T00:00:00Z
status: gaps_found
score: 1/10 must-haves verified
behavior_unverified: 0
overrides_applied: 0
gaps:
  - truth: "XFD-83: per-plane R2 keys with least-privilege bucket policies as code, cross-prefix denial proven in twin"
    status: failed
    reason: "Parked reason 'no R2 plane exists on main' is now false. One key pair serves all R2 use; no policy files, policy-shape test or twin denial probe."
    artifacts:
      - path: "packages/mcp-server/src/r2.ts"
        issue: "Single SUBSTRATE_R2 key pair (lines 24-31)"
    missing:
      - "Policy files scoping archive, iceberg and backup keys to their prefixes"
      - "Policy-shape test and twin cross-prefix denial probe"
  - truth: "XFD-84: a principal unknown to substrate is denied by default with an audit record"
    status: partial
    reason: "Superset exists on main; its routes deny unknown callers but write no audit record."
    artifacts:
      - path: "packages/mcp-server/src/server.ts"
        issue: "401 at lines 999-1006 returns without auditRest"
      - path: "packages/mcp-server/src/superset/routes.ts"
        issue: "NO_IDENTITY 401 (lines 30, 36-47) is not audited"
      - path: "infra/superset/superset_config.py"
        issue: "Superset UI keeps its own db accounts (lines 13-15); no substrate-bearer mapping"
    missing:
      - "Audit record on denied /superset/view and /superset/alert, with a test"
      - "Substrate-identity auth for Superset, or a recorded decision that the route gate suffices"
      - "SpacetimeDB leg once PR #477 merges"
  - truth: "XFD-85: per-plane request and byte counters appear when status gathers"
    status: partial
    reason: "Wired, but only for qdrant, redpanda and clickhouse, and bytes are always null."
    artifacts:
      - path: "packages/mcp-server/src/fabric/governance.ts"
        issue: "showbackRowFromSnapshot hardcodes null bytes (line 64)"
      - path: "packages/mcp-server/src/fabric/gather.ts"
        issue: "Rows iterate PLANE_RESOURCES only (line 284; status.ts:175)"
    missing:
      - "Byte counters on plane snapshots"
      - "Rows for the other traffic-serving planes (NATS, warehouse, cache, index, ledger, R2, cloud copies)"
  - truth: "XFD-86: an inventory command classifies every store and lists cloud egress per class, tested against the router matrix"
    status: failed
    reason: "residencyInventory has no production caller; PLACEMENT is now on main, so the router-matrix blocker is gone."
    artifacts:
      - path: "packages/mcp-server/src/fabric/governance.ts"
        issue: "residencyInventory (line 122) used by tests only; STORE_CLASSIFICATION (lines 77-88) omits qdrant, redpanda, clickhouse, nats, R2/iceberg, cloud copies, superset"
      - path: "packages/mcp-server/src/dataplane-router.ts"
        issue: "PLACEMENT (line 125) not read by the inventory"
    missing:
      - "Operator command or status surface running the inventory"
      - "Classification of newer stores and a test against PLACEMENT"
  - truth: "XFD-87: every prod/twin image reference is digest-pinned"
    status: failed
    reason: "Nine references are unpinned and allowed by dated exceptions."
    artifacts:
      - path: "scripts/digest-pin.test.ts"
        issue: "EXCEPTIONS (lines 17-27)"
      - path: "scripts/substrate-install.sh"
        issue: "Tag-only image defaults (lines 49-54)"
      - path: "infra/vps/substrate-prod-tei.service"
        issue: "Tag-only image (line 42); substrate-prod-dragonfly.service line 54 likewise"
    missing:
      - "Digests for registry images (registry or live containers) and removal of their exceptions"
      - "A recorded override for locally built images"
  - truth: "XFD-88: every cloud call leaves an audit record with an outcome enum, and a CI secret scan stays green"
    status: failed
    reason: "auditRecordForResult is called only by tests; no secret-scan step exists."
    artifacts:
      - path: "packages/mcp-server/src/fabric/governance.ts"
        issue: "auditRecordForResult (line 203) not wired into any plane"
      - path: "scripts/verify.ts"
        issue: "No secret-scan step (none in .github/workflows/ci.yml either)"
    missing:
      - "Emit the record from the plane call path into the audit chain, tested on a cloud plane"
      - "Secret-scan step in verify/CI"
  - truth: "XFD-89: expiry --dry-run lists candidates per plane with gate state and deletes nothing"
    status: failed
    reason: "No command exists; dryRunExpiry has no production caller."
    artifacts:
      - path: "packages/mcp-server/src/fabric/governance.ts"
        issue: "dryRunExpiry (line 322) used by tests only; RETENTION_TABLE (lines 268-283) has no r2 or iceberg row"
    missing:
      - "expiry --dry-run script or CLI verb gathering candidates and the ledger plan"
      - "r2 and iceberg rows"
  - truth: "XFD-90: runbooks for cloud-down, R2-down and catalog-down name detection, flag-off rollback and status rows"
    status: failed
    reason: "The runbook says no cloud, R2 or catalog plane exists on main; all three now do."
    artifacts:
      - path: "docs/runbooks/fabric-plane-outages.md"
        issue: "Line 6 excludes them; no detection or rollback rows"
      - path: "scripts/docs-lint.test.ts"
        issue: "Coverage list (lines 168-183) omits cloud, R2, catalog"
    missing:
      - "Cloud copy, R2 and Iceberg catalog outage sections (status rows cloud, r2; unset cloud URLs, SUBSTRATE_ICEBERG=off, unset SUBSTRATE_R2_ENDPOINT)"
      - "Docs-lint assertions for them"
human_verification:
  - test: "XFD-82: rotate the twin's cloud and R2 credentials, restart, record the timed result"
    expected: "Health returns green and the old credential is rejected"
    why_human: "Catalogue marks it operator-run; no rotation record exists"
  - test: "XFD-84 SpacetimeDB leg after PR #477 merges"
    expected: "A principal unknown to substrate is denied and audited"
    why_human: "Depends on an open PR and the hosted SpacetimeDB Cloud account"
---

## Update 2026-12-24: XFD-84 partly closed

- `e4e96940` (#491): a denied `/superset/view` or `/superset/alert` call now leaves a `denied` audit record, capped per route (merged by owner override below Muse 5/5 with green CI).
- Still open: Superset's own UI accounts have no substrate-principal mapping, and the SpacetimeDB leg waits on #477.

# Phase 137: Security, governance and cost — Verification Report

**Phase Goal:** XFD-81..90 acceptance met by implemented and wired code.
**Status:** gaps_found
**Re-verification:** No, initial verification

Checked by reading code and tests in `.wt/continue`. No tests were run. The `covered_files`/`covered_digest` fingerprint is omitted because gsd-tools was unavailable.

## Per-feature verdicts

Source paths without a directory are under `packages/mcp-server/src/`.

| Feature | Verdict | Evidence | Test read |
| --- | --- | --- | --- |
| XFD-81 | satisfied | `loadConfig` refuses before any connection: `config.ts:3072-3092` (plaintext cloud, or cloud URL on an authoritative store), called at `config.ts:3132`. `SUBSTRATE_DB_CLOUD_SUFFIXES` registered, default none (`flag-registry.ts:843`). Delivered by phase 131; the parked reason is stale. | `planes/cloud.test.ts:101-139`; `db-endpoints.test.ts:187-202` |
| XFD-82 | parked | Operator-run rehearsal. No rotation runbook or record found. | none |
| XFD-83 | gap | `r2.ts:24-31` uses one key pair; no policy files. Parked reason is stale. | none |
| XFD-84 | gap (SpacetimeDB leg parked) | Superset flag default off (`flag-registry.ts:512`), routes wired (`server.ts:1255-1261`), deny at `superset/routes.ts:36-47`. No audit record. | `superset/routes.test.ts:58-67` proves denial only |
| XFD-85 | gap | Wired: `fabric/gather.ts:284`, `fabric/status.ts:114`. Requests only, three planes, bytes null (`fabric/governance.ts:64`). | `fabric/gather.test.ts:102-108`; `fabric/governance.test.ts:30-64` |
| XFD-86 | gap | `fabric/governance.ts:122` has no production caller; `PLACEMENT` unused by it. | `fabric/governance.test.ts:67-101` (pure function) |
| XFD-87 | gap | `scripts/digest-pin.test.ts:17-27` exempts nine unpinned references. | `scripts/digest-pin.test.ts:259-279` enforces the exception set, not full pinning |
| XFD-88 | gap | `fabric/governance.ts:203` unwired; no secret scan in `scripts/verify.ts` or `ci.yml`. | `fabric/governance.test.ts:108-235` (helper over fakes) |
| XFD-89 | gap | `fabric/governance.ts:322` unwired; no `--dry-run` command. | `fabric/governance.test.ts:236-380` (pure function) |
| XFD-90 | gap | `docs/runbooks/fabric-plane-outages.md:6` excludes cloud, R2 and catalog. | `scripts/docs-lint.test.ts:164-185` |

**Score:** 1/10 satisfied, 1 parked, 8 gaps.

## Gaps summary

1. **Stale parking.** R2, Superset, the cloud copies, the Iceberg catalog and placement landed after the phase was written (XFD-83, 84, 86, 90).
2. **Helpers with no caller.** Inventory, audit record and dry-run expiry are pure functions only tests call (XFD-86, 88, 89).
3. **Narrowed acceptance.** Bytes are unmeasured (XFD-85), images are exempted from pinning (XFD-87), the secret scan was recorded as absent and not added (XFD-88).

_Verifier: Claude (gsd-verifier)_
