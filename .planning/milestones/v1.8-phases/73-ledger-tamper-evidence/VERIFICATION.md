---
phase: 73-ledger-tamper-evidence
verified: 2026-11-28T00:00:00Z
status: passed
score: 2/2 roadmap success criteria verified (0 gaps)
covered_files: [".planning/milestones/v1.8-phases/73-ledger-tamper-evidence/73-01-PLAN.md", ".planning/milestones/v1.8-phases/73-ledger-tamper-evidence/73-01-SUMMARY.md", ".planning/milestones/v1.8-phases/73-ledger-tamper-evidence/73-CONTEXT.md", "docs/corpus-proofs.md", "docs/greptime-ledger.md", "docs/runbooks/devnet-reset-and-reanchor.md", "packages/ledger/src/heads.test.ts", "packages/ledger/src/heads.ts", "packages/ledger/src/index.ts", "packages/ledger/src/memo.test.ts", "packages/ledger/src/memo.ts", "packages/ledger/src/merkle.ts", "packages/mcp-server/src/anchor.test.ts", "packages/mcp-server/src/anchor.ts", "packages/mcp-server/src/event.ts", "packages/mcp-server/src/greptime.ts", "packages/mcp-server/src/reanchor-plan.test.ts", "packages/mcp-server/src/reanchor-plan.ts", "packages/mcp-server/src/reanchor.test.ts", "packages/mcp-server/src/reanchor.ts", "packages/mcp-server/src/service.test.ts", "packages/mcp-server/src/service.ts"]
covered_digest: "v4:sha256:a76f966c761479b4ea9ad2af1da1ff7a7e742b758155fe17ac85bdb91c4a74bb"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: passed
  previous_score: 2/2
  gaps_closed: []
  gaps_remaining: []
  regressions: []
---

# Phase 73: Ledger tamper evidence Verification Report

**Phase Goal:** A rewrite, reorder, deletion or tail truncation of the event ledger is detected by recomputing the chain from the stored rows, and the verified head is anchored.
**Verified:** 2026-11-28T00:00:00Z
**Status:** passed
**Re-verification:** Yes — prior verification 2026-11-20 passed 2/2 at 13bdade5; this pass re-checks recompute-from-rows + anchored head at HEAD cafc58e6.

Scope note: No source edits made. Operator gates (devnet send, production DDL, systemd install, live ingest) never touched — deferred by design (D73-05/D73-06). The older `73-VERIFICATION.md` (human_needed + owner override) is left untouched as history.

## Goal Achievement

### Roadmap Success Criteria

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| 1 | Tests save the graph's head before the change, then edit a stored payload, delete a middle event, truncate the last events, and rewrite the whole chain with recalculated `hash` and `prev`. Each is compared with that saved head: the edits and the rewrite report the first differing event id, and truncation reports the first missing event id. | ✓ VERIFIED | `compareToAnchoredHead` (`packages/mcp-server/src/event.ts:435`) walks stored leaves in seq order against recomputed events; absent leaf → `first-missing`, hash mismatch → `first-differing`. Named mutation tests in `packages/mcp-server/src/service.test.ts` `describe("heads trust (D73-03, D73-04)")` at `:5527`: edit `:5613`, delete `:5625`, truncate `:5641`, rewrite `:5654` — all pass at HEAD (23 pass in the describe, 0 fail). |
| 2 | The chain head for each graph is recorded in the hourly anchor. That recorded head is the trusted earlier proof criterion 1 compares against; a head recomputed from the stored rows is never used as the proof. | ✓ VERIFIED | Anchor writer: `buildGraphHeads` (`packages/mcp-server/src/anchor.ts:396`) groups an hour's events by (graph, session), one record per pair (D73-02); `headsRoot` (`packages/ledger/src/heads.ts:59-73`) commits them; `anchorMemo` (`anchor.ts:473`) writes `formatMemoV2` carrying `heads_root` (`packages/ledger/src/memo.ts:42`); `storeAnchor` (`anchor.ts:479-480`) writes `insertGraphChainLeaves` before the anchors row. Trust: `trustHour` (`packages/mcp-server/src/service.ts:8915`) takes `heads_root` only from the signed v2 memo; stored leaves must reproduce it. Trust tests `:5691` (unanchored), `:5699` (v1-only), `:5709` (stored-leaves-mismatch) — all pass at HEAD. |

**Score:** 2/2 criteria verified (0 present-behavior-unverified).

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `packages/ledger/src/heads.ts` | `headRecordHash`, `headsRoot` over (graph, session) records | ✓ VERIFIED | Substantive, unchanged since 13bdade5 (zero diff). `headsRoot` at `:59`; imported by `anchor.ts`, `service.ts`. |
| `packages/ledger/src/memo.ts` | v2 memo format + parser | ✓ VERIFIED | `formatMemoV2` (:42), `MEMO_V2_RE`, `parseMemo` accepts v1 and v2. Unchanged since 13bdade5. Wired by `anchorMemo` (`anchor.ts:473`). |
| `packages/mcp-server/src/anchor.ts` | head builder + anchor writer | ✓ VERIFIED | `buildGraphHeads` (:396), `readHourHeads`, `anchorMemo` (:473), `storeAnchor` leaves-before-row (:479-480). Unchanged since 13bdade5. Wired into `runAnchorJob` (:670, :693, :822). |
| `packages/mcp-server/src/event.ts` | `compareToAnchoredHead` (D73-03) | ✓ VERIFIED | :435 (was :399 — shifted by additive phase-76 `StoredEvent`/`parseStoredLine` at :48-78, which touch no chain symbols). Walks committed order, reports first differing/missing. Wired by `trustHour` via `verifyGraph` (:8867 call site). |
| `packages/mcp-server/src/service.ts` | `trustHour` / `trusted` verdict (D73-04) | ✓ VERIFIED | `trustHour` at :8915 (was :8498 — shifted by unrelated additions; diff hunks touching `trustHour`/`compareToAnchoredHead`/`headsRoot` symbols: none). Only on-chain v2 `heads_root` trusted; stored leaves must reproduce it. Wired into `verifyGraph` (:8469) and verdict `trusted` (:8895). |
| `packages/mcp-server/src/greptime.ts` | `graph_chain_leaves` DDL + accessors | ✓ VERIFIED | DDL `CREATE TABLE IF NOT EXISTS ... append_mode` (:1078), `insertGraphChainLeaves` (:1913), `hourChainLeaves` (:1930). Diff hunks touching leaves/heads symbols since 13bdade5: none. |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `anchor.ts` `storeAnchor` | `greptime.insertGraphChainLeaves` | leaves written before the anchors row (:480) | WIRED | No anchor row without its leaves (D73-02). |
| `anchor.ts` `anchorMemo` | on-chain memo v2 | `formatMemoV2` with `headsRootHex` (:473) | WIRED | Per-hour `heads_root` commitment on chain. |
| `service.ts` `trustHour` | `event.ts compareToAnchoredHead` | per (graph, session) pair | WIRED | Result kind maps to `first_differing_event_id` / `first_missing_event_id` pair fields. |
| `service.test.ts` | criterion-1 mutations | named tests :5613/:5625/:5641/:5654 | WIRED | Each asserts the expected id and verdict failure, against the saved anchored head. |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|--------------------|--------|
| `trustHour` (`service.ts:8915`) | `leaves` | `greptime.hourChainLeaves(hour)` (:8942) | Yes — stored `graph_chain_leaves` rows | ✓ FLOWING |
| `compareToAnchoredHead` (`event.ts:435`) | `events[].hash` | recomputed `eventHash(content)` from stored row, not the stored column | Yes — content hash recomputed from stored row | ✓ FLOWING |
| `buildGraphHeads` (`anchor.ts:396`) | `chain` | ordered from `prev` links | Yes | ✓ FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Ledger memo + heads unit suites | `cd packages/ledger && bun test src/memo.test.ts src/heads.test.ts` | 29 pass, 0 fail | ✓ PASS |
| Anchor + reanchor-plan suites | `cd packages/mcp-server && bun test src/anchor.test.ts src/reanchor-plan.test.ts` | 61 pass, 0 fail | ✓ PASS |
| Heads-trust describe (mutations + trust) | `cd packages/mcp-server && bun test src/service.test.ts -t "heads trust"` | 23 pass, 276 filtered out, 0 fail | ✓ PASS |
| Zero behavioral diff since 13bdade5 | `git diff 13bdade5..HEAD -- <phase-73 paths>` | empty for memo/heads/merkle/anchor/reanchor-plan; event.ts only +36 additive (StoredEvent); greptime/service hunks touch no leaves/heads/trust symbols | ✓ PASS |

### Requirements Coverage

| Requirement | Source | Description | Status | Evidence |
|-------------|--------|-------------|--------|----------|
| HARD-S3 | Phase 73 | Chain canonical checksums; detect modified/deleted/gapped/reordered; report first bad position; name the trusted earlier proof; never claim recomputed hashes prove missing history | ✓ SATISFIED | `compareToAnchoredHead` reports first differing/missing id; `trustHour` trusts only the on-chain v2 `heads_root`, never recomputed heads (D73-04). REQUIREMENTS.md line 114. |

73-01-PLAN.md declares no `requirements` field; HARD-S3 is the phase-mapped requirement per REQUIREMENTS.md table.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| (none) | - | - | - | - |

### Observations (non-blocking, carried from prior pass)

1. Criterion 2 "each graph's chain head is recorded in the hourly anchor" is satisfied via one `heads_root` commitment per hour plus `graph_chain_leaves` head values verified against it (locked decision D73-01). Per-graph values are not directly readable from the memo.
2. Live devnet sends and production DDL were not exercised, by design (D73-05/D73-06). Operator-gated; not success criteria.
3. Residuals from SUMMARY stand: `graph_chain_leaves` has no primary key (duplicates collapse on read); a failed leaves write after a send can resend next run; events with no `graph_id` get no head and stay covered only by the hour root.

### Gaps Summary

None. Both roadmap criteria are observed at HEAD and backed by green suite runs (ledger 29, anchor/reanchor 61, heads-trust 23). The trusted-proof invariant (never trust a head recomputed from stored rows) holds in `trustHour`. No regression found, so no escalation to gap-closure.

---

_Verified: 2026-11-28_
_Verifier: Claude (gsd-verifier)_
_HEAD: cafc58e6_
_Prior: 13bdade5 (passed 2/2)_
