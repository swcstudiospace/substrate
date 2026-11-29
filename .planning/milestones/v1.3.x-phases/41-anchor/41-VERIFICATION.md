---
phase: 41-anchor
verified: 2026-11-28T23:57:08Z
status: human_needed
score: 2/2 roadmap criteria verified in-repo (fake RPC); live devnet proof not run
covered_files: [".planning/milestones/v1.3.x-phases/41-anchor/41-PLAN.md", ".planning/milestones/v1.3.x-phases/41-anchor/SUMMARY.md", "packages/cli/src/evidence.test.ts", "packages/cli/src/index.ts", "packages/evidence/src/explorer.test.ts", "packages/evidence/src/explorer.ts", "packages/evidence/src/html.test.ts", "packages/evidence/src/html.ts", "packages/evidence/src/index.ts", "packages/evidence/src/report.test.ts", "packages/evidence/src/report.ts", "packages/mcp-server/src/evidence-anchor.test.ts", "packages/mcp-server/src/observe.ts", "packages/mcp-server/src/service.ts"]
covered_digest: "refresh-2026-11-28-no-digest-tooling"
behavior_unverified: 0
overrides_applied: 0
re_verification: true
human_verification:
  - test: "Live devnet anchor proof (docs/agent-cards.md G1 to G3): with a funded anchor key, emit a proof teachable, let the hourly timer anchor its hour, read the memo back by tx_sig, then run substrate evidence for that graph."
    expected: "The hour is listed as anchored with its explorer link, the teachable reads anchored: true, and the command exits 0."
    why_human: "Needs a funded devnet key (SOLANA_ANCHOR_KEYPAIR, SOLANA_ANCHOR_PUBKEY), a live devnet send and the host hourly timer. All are operator-gated (29-CONTEXT.md)."
  - test: "Confirm the fail-closed state before the timer runs."
    expected: "Closed hours older than the 3 h verify window with no anchor are marked unverified, and substrate evidence exits 1 for that graph. This is by design (D41-5) and clears once the timer runs."
    why_human: "Depends on host timer state and live devnet reachability, which were not checked."
---

# Phase 41: ANCHOR Verification Report (refresh)

**Phase Goal:** Hourly anchors appear in the evidence bundle, and teachable moments are anchored.
**Verified:** 2026-11-28T23:57:08Z
**Status:** human_needed
**Re-verification:** Yes. Refresh of the 2026-11-12 verifier report at HEAD `cafc58e6`. Prior report stands; line numbers below are HEAD.
**Mode:** refresh — no product code touched.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
| --- | ----- | ------ | -------- |
| 1 | Anchors appear in the evidence bundle: a tx signature and an explorer link per hour (ROADMAP SC1) | ✓ VERIFIED | `packages/mcp-server/src/observe.ts:1008` calls `verifyGraph(graphId, { ...verify, anchors: true })`. `observe.ts:1118-1126` `anchorEvidenceOf` sets `tx_sig` and `explorer_url` via `devnetExplorerTxUrl` on any hour with a transaction. `packages/evidence/src/explorer.ts:11` builds the devnet tx URL with no network call. `packages/evidence/src/report.ts:159,185` declares `anchors`. Tests: `evidence-anchor.test.ts` anchored-hour case; `explorer.test.ts` (pass). |
| 2 | Teachable moments are anchored with graph id plus observation digest (ROADMAP SC2) | ✓ VERIFIED | `packages/mcp-server/src/service.ts:8525` `graphTeachables` reads teachables with hash recompute (tamper check). `observe.ts:1019` loads them; `observe.ts:1139` `teachableEvidenceOf` sets `graph_id`, `content_sha256`, `hour`, `anchored` (not tampered and hour anchored), plus the hour's `tx_sig`/`explorer_url`. Tests: teachable + tampered-teachable cases (pass). |
| 3 | Pending hour does not fail; unverified hour fails closed (D41-5) | ✓ VERIFIED | `packages/cli/src/index.ts:530-535` exits non-zero on any `unverified` anchor and nothing else in this check. Tests: `cli/src/evidence.test.ts` unconfirmed-hour exits 1 / anchored+pending exits 0 (pass). |
| 4 | HTML renders anchors and teachables; older bundles still render | ✓ VERIFIED | `packages/evidence/src/html.ts:86-90` state pills, anchor/teachable rows with unavailable-state fallback. Tests: `html.test.ts` (pass). |

**Score:** 2/2 roadmap criteria verified in-repo. Truths 3 and 4 support SC1 and SC2.

### Deferred Items

None.

### Advisory (New Scope, Unevidenced)

None.

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `packages/evidence/src/explorer.ts` | Devnet explorer URL builder | ✓ VERIFIED | `devnetExplorerTxUrl` at :11; 2 tests pass |
| `packages/evidence/src/report.ts` | `anchors` and `teachables` on the bundle | ✓ VERIFIED | :159, :161, :185-186 |
| `packages/mcp-server/src/observe.ts` | Anchor and teachable mapping | ✓ VERIFIED | `buildGraphEvidence` :~1008; `anchorEvidenceOf` :1118; `teachableEvidenceOf` :1139 |
| `packages/mcp-server/src/service.ts` | `graphTeachables` read | ✓ VERIFIED | :8525; fail-closed hour statuses :9120-9135 |
| `packages/evidence/src/html.ts` | Anchor and teachable sections | ✓ VERIFIED | pills :86-90 |
| `packages/cli/src/index.ts` | Exit non-zero on unverified hour | ✓ VERIFIED | :530-535 |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| `observe.ts buildGraphEvidence` | `service.ts verifyGraph` | `verifyGraph(..., { anchors: true })` | ✓ WIRED | `observe.ts:1008` |
| `observe.ts buildGraphEvidence` | `service.ts graphTeachables` | call | ✓ WIRED | `observe.ts:1019` |
| `observe.ts anchorEvidenceOf` | `evidence/explorer.ts` | `devnetExplorerTxUrl` | ✓ WIRED | `observe.ts:1126` |
| `cli/index.ts cmdEvidence` | bundle `anchors` | `status === "unverified"` filter | ✓ WIRED | `cli/src/index.ts:531` |
| `evidence/html.ts` | bundle `anchors`/`teachables` | render | ✓ WIRED | pills + rows |

### Data-Flow Trace

| Artifact | Data Variable | Source | Produces Real Data | Status |
| -------- | ------------- | ------ | ------------------ | ------ |
| `observe.ts` anchors | `verdict.hours` | `verifyGraph` (ledger and devnet read) | Yes, in tests via fake RPC | ✓ FLOWING |
| `observe.ts` teachables | `graphTeachables` | ledger read | Yes, in tests via scratch ledger | ✓ FLOWING |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Explorer, HTML and report evidence tests | `bun test packages/evidence/src/explorer.test.ts packages/evidence/src/html.test.ts packages/evidence/src/report.test.ts` | 39 pass, 0 fail | ✓ PASS |
| Anchor and teachable bundle | `bun test packages/mcp-server/src/evidence-anchor.test.ts` | 123 pass, 0 fail (fake RPC only, no live devnet, no live Postgres) | ✓ PASS |
| CLI evidence exit codes | `bun test packages/cli/src/evidence.test.ts` | 9 pass, 0 fail | ✓ PASS |
| Typecheck | `bunx tsc --noEmit` | clean (no output, exit 0) | ✓ PASS |
| Implementation presence | `rg -n "devnetExplorerTxUrl\|anchorEvidenceOf\|teachableEvidenceOf\|graphTeachables" packages/evidence/src packages/mcp-server/src packages/cli/src` | hits in `explorer.ts`, `index.ts`, `observe.ts`, `service.ts` as listed above | ✓ MATCH |

Counts above are observed at HEAD `cafc58e6` on 2026-11-28. Total: 171 pass, 0 fail across the five phase-41 test files.

### Probe Execution

No probes declared for this phase.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ----------- | ----------- | ------ | -------- |
| E-D1 | 41-PLAN | Anchors in the evidence bundle, with a tx signature and explorer link per hour | ✓ SATISFIED in-repo; live proof PENDING_VALIDATION | Truth 1 |
| E-D2 | 41-PLAN | Teachable moments anchored with graph id and observation digest | ✓ SATISFIED in-repo; live proof PENDING_VALIDATION | Truth 2 |

### Anti-Patterns Found

None in phase-41 functions at HEAD. D41-5 fail-closed semantics confirmed unchanged: `pending` inside the 3 h verify window does not fail; older unanchored/mismatch/unverified hours are `unverified` and fail the bundle (observe + CLI filter).

### Not Run

- Live Postgres suite (no live DB used; scratch-ledger/fake-RPC tests only).
- Full `bun test` (only the five phase-41 files listed above, per refresh scope).
- Live devnet anchor and the hourly timer (operator-gated).

### Human Verification Required

1. **Live devnet anchor proof** (`docs/agent-cards.md` G1 to G3). Needs a funded key and the host timer. Expected: the hour is anchored with its explorer link, the teachable reads `anchored: true`, and `substrate evidence` exits 0.
2. **Fail-closed state before the timer runs.** Hours older than the 3 h window with no anchor show as unverified, so `substrate evidence` exits 1. This is by design (D41-5). Confirm it is understood as expected.

### Gaps Summary

No in-repo gaps. Both ROADMAP success criteria are implemented, wired and covered by passing tests at HEAD. Status is `human_needed` because the live devnet proof, the funded key and the hourly timer are operator-gated and were not run, as the phase requires. No live proof is claimed.

---

_Verified: 2026-11-28T23:57:08Z_
_Verifier: execute-24 (gsd execute refresh)_
_HEAD: `cafc58e6`_
