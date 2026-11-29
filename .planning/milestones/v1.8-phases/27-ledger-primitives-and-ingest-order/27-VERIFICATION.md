---
phase: 27-ledger-primitives-and-ingest-order
verified: 2026-11-28T00:00:00Z
status: passed
score: 4/4 truths verified (all unit scopes re-run green at HEAD cafc58e6; guard-pattern replica clean over 2001 tracked files)
covered_files: [".planning/milestones/v1.3-phases/27-ledger-primitives-and-ingest-order/27-01-PLAN.md", ".planning/milestones/v1.3-phases/27-ledger-primitives-and-ingest-order/27-01-SUMMARY.md", ".planning/milestones/v1.3-phases/27-ledger-primitives-and-ingest-order/27-02-PLAN.md", ".planning/milestones/v1.3-phases/27-ledger-primitives-and-ingest-order/27-02-SUMMARY.md", ".planning/milestones/v1.3-phases/27-ledger-primitives-and-ingest-order/27-03-PLAN.md", ".planning/milestones/v1.3-phases/27-ledger-primitives-and-ingest-order/27-03-SUMMARY.md", ".planning/milestones/v1.3-phases/27-ledger-primitives-and-ingest-order/27-04-PLAN.md", ".planning/milestones/v1.3-phases/27-ledger-primitives-and-ingest-order/27-04-SUMMARY.md", ".planning/milestones/v1.8-phases/27-ledger-primitives-and-ingest-order/27-PLAN.md", ".planning/milestones/v1.8-phases/27-ledger-primitives-and-ingest-order/27-CONTEXT.md", "packages/mcp-server/src/cross-repo.routes.test.ts", "packages/mcp-server/src/greptime.ts", "packages/mcp-server/src/service.ts", "packages/mcp-server/src/store-lock.test.ts"]
covered_digest: "sha256:959aa89a64d3cf33d0b0f0e8773eeb092420e13c270bee7dcd427da21cb24d78"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: passed
  previous_score: 4/4
  gaps_closed: []
  gaps_remaining: []
  regressions: []
---

# Phase 27: Ledger Primitives and Ingest Order Verification Report

**Phase Goal:** Every closed hour has one deterministic Merkle root over its events in server ingest order, computed without changing `agent_events`.
**Verified:** 2026-11-28 at HEAD `cafc58e6`
**Status:** passed
**Re-verification:** Yes — full refresh at HEAD `cafc58e6` (prior v1.8 record: static-only at `ffacc938`). All four recorded scopes re-run; no test suites skipped.

**Phase directory note:** The phase's original plans and summaries live under `.planning/milestones/v1.3-phases/27-ledger-primitives-and-ingest-order/`; the v1.8 refresh plan and context live in this directory. No source was changed by this verification.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | SC1a: an event's hour and position come from server ingest order, recorded append-only; `agent_events` is unchanged | ✓ VERIFIED | `GreptimeClient.recordIngest` (`packages/mcp-server/src/greptime.ts:1398`) inserts into `event_ingest` after the event row; `event_ingest` DDL is append-mode; `hourLeaves` (`greptime.ts:1799`) reads membership and order from `event_ingest`. `git diff ffacc938 HEAD -- packages/ledger/src` is empty; the `greptime.ts` hunks since `ffacc938` touch only the append-only guard hardening, `DialectRefusal`, `eventStored`/`readEvent`, `MAX_SESSION_ROWS` refusal, `payloadPair` filter, and an `escapesBackslashes` getter — none touch `recordIngest`, `hourLeaves`, the `event_ingest` DDL, or `INGEST_LAG_MS`. The single new `recordIngest` caller in `service.ts` is the phase-76 buffered-event retry (`writeBufferedEvent`: re-record after `eventStored`), which preserves idempotent-replay semantics. `bun test packages/ledger`: 155 pass, 0 fail. `bun test -t ingest`: 309 pass, 0 fail (252 skip = filter skips). |
| 2 | SC1b: reads go through typed methods and `store-lock.test.ts` stays green | ✓ VERIFIED | `bun test packages/mcp-server/src/store-lock.test.ts`: 36 pass, 0 fail at HEAD `cafc58e6`. Exact static replica of the guard's token scan over `git show HEAD:<path>` for all 2001 tracked files: 0 offenders (guard test file itself excluded, matching the guard). First attempt during this run read 31 pass / 5 fail with `ENOENT: no such file or directory, open '.../.planning/milestones/v1.6-phases/61-session-rollback/CONTEXT.md'` — a peer's in-flight rename left a tracked path absent from the worktree; the single allowed retry after the worktree settled is the green 36/36 recorded above. No credential finding in either run. |
| 3 | SC2a: a closed hour yields an RFC 6962 root over event hashes in ingest order and memo `substrate:v1:<period_start>:<root>:<count>` | ✓ VERIFIED | `Substrate.hourDigest` (`packages/mcp-server/src/service.ts:8427`) calls `this.greptime.hourLeaves(periodStartMs)` (line 8440), hashes leaves with `merkleRootHex`, formats the memo with `formatMemo`; empty hours return null root/memo. No hunk of the `ffacc938..HEAD` `service.ts` diff touches `hourDigest`, `hourDigestOrFault`, or their callees (diff grep for those symbols is empty). `bun test -t hourDigest`: 12 pass, 0 fail, 38 expect() calls. |
| 4 | SC2b: the root and memo are stable under recomputation over the same stored events | ✓ VERIFIED | `hourDigest` composes only the pure `merkleRootHex`/`formatMemo` functions over the `event_ingest`-ordered leaves, so recomputation over the same stored events is deterministic by construction; the anchor re-verify path (`hourDigestOrFault`, `service.ts:9058`) recomputes the same digest. Code paths confirmed unchanged as above; suites green as above. |

**Score:** 4/4 truths verified (0 behavior-unverified)

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `packages/mcp-server/src/greptime.ts` | `recordIngest` + append-mode `event_ingest` + `hourLeaves` | ✓ VERIFIED | Ingest/digest paths byte-identical in behavior; surrounding hunks are guard/dialect/read-path hardening only |
| `packages/ledger/src/` | Pure primitives (merkle, memo, period, rpc, solana, index) | ✓ VERIFIED | Empty diff `ffacc938..HEAD`; 155/155 ledger tests pass |
| `packages/mcp-server/src/service.ts` | `hourDigest` over `hourLeaves` | ✓ VERIFIED | `hourDigest`/`hourDigestOrFault` untouched by the `ffacc938..HEAD` diff |
| `packages/mcp-server/src/store-lock.test.ts` | Token guard scanning all tracked files | ✓ VERIFIED | 36/36 green; HEAD-content replica clean (0/2001 offenders) |
| `packages/mcp-server/src/cross-repo.routes.test.ts` | No literal substrate-token assignment | ✓ VERIFIED | Covered by the clean whole-tree token replica above |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `Substrate.hourDigest` | `GreptimeClient.hourLeaves` | `this.greptime.hourLeaves` (`service.ts:8440`) | WIRED | |
| `hourDigest` | `merkleRootHex` / `formatMemo` | leaf hashes → root → memo | WIRED | |
| `store-lock.test.ts` | `git ls-files` tree | token-pattern scan of every tracked file | WIRED | Suite 36/36; static replica 0 offenders |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|--------------------|--------|
| `hourDigest` | `leaves` | `greptime.hourLeaves` over `event_ingest` | Yes | ✓ FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Ledger unit scope | `bun test packages/ledger` | 155 pass, 0 fail, 12329 expect() calls, 9 files | ✓ PASS |
| Ingest filter scope | `bun test -t ingest` | 309 pass, 0 fail (252 skip = filter skips), 1277 expect() calls | ✓ PASS |
| hourDigest filter scope | `bun test -t hourDigest` | 12 pass, 0 fail (251 skip = filter skips), 38 expect() calls | ✓ PASS |
| Store-lock guard scope | `bun test packages/mcp-server/src/store-lock.test.ts` | 36 pass, 0 fail, 109 expect() calls (one worktree-flake retry; first attempt 31/5 on peer's transient deleted-tracked path, verbatim ENOENT above) | ✓ PASS |
| Token-guard replica (HEAD content, 2001 tracked files) | Guard pattern over `git show HEAD:<path>` for every `git ls-files` entry, self-file excluded | 0 offenders | ✓ PASS |
| Ingest/digest drift check | `git diff ffacc938 HEAD -- packages/mcp-server/src/greptime.ts packages/ledger/src packages/mcp-server/src/service.ts` | ledger empty; greptime/service hunks avoid all ingest/digest paths (full hunk list in evidence) | ✓ PASS |

### Probe Execution

No probes declared for this phase.

### Requirements Coverage

No REQ-IDs are mapped to this phase in the plans reviewed.

### Anti-Patterns Found

None blocking. No new debt markers in the phase's covered source files.

### Human Verification Required

None for this phase's truths. Operator-window facts from the v1.3 record (live scratch-Greptime smoke, production table shapes, devnet memo send) were not re-run from this checkout per assignment and remain carry-over only; they do not gate these unit-verified truths.

### Gaps Summary

None. All four acceptance scopes are green at HEAD `cafc58e6`, the guard-pattern replica is clean, and the ingest/digest code paths are unchanged since the prior passing record `ffacc938`.

---
_Verified: 2026-11-28 at HEAD cafc58e6 (all suites re-run; `covered_digest` is sha256 over the covered source files listed above)_
_covered_digest input: `sha256sum packages/mcp-server/src/greptime.ts packages/mcp-server/src/service.ts packages/mcp-server/src/store-lock.test.ts packages/mcp-server/src/cross-repo.routes.test.ts packages/ledger/src/*.ts | sha256sum`_
