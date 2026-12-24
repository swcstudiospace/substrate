---
phase: 136-memory-fabric-recall
verified: 2026-12-24T00:00:00Z
status: gaps_found
score: 7/10 must-haves verified (XFD-72, 77, 79, 80 closed 2026-12-24)
gaps:
  - truth: "XFD-72: recall fan-out applies per-plane deadlines"
    status: resolved
    reason: "Logic exists at anda/recall-compose.ts:350-353; no production caller sets a deadline (service.ts:2762-2782, 7345-7357)."
  - truth: "XFD-77: cross-plane dedupe keeps provenance"
    status: resolved
    reason: "Merge works; service.ts:7364-7370 drops sources[], so a hit already served from index or Hindsight gains no provenance."
  - truth: "XFD-78: freshness weighting uses plane lag"
    status: partial
    reason: "Weighting at anda/recall-compose.ts:455; no production code supplies planeLagMs or hit.lagMs, so nothing is ever stale."
  - truth: "XFD-79: golden-question recall evaluation runs"
    status: resolved
    reason: "golden-recall-eval.ts is imported only by its test; no script or job; default fixture set is empty."
  - truth: "XFD-80: recall provenance export"
    status: resolved
    reason: "recall-provenance-export.ts:78 is imported only by its test."
human_verification:
  - test: "XFD-71: owner approves the MF16 exact-read slice or waives v1.17 condition 3 in writing"
    expected: "Decision recorded in MF16-EXACT-READ-SPEC.md"
    why_human: "Owner-held decision"
  - test: "XFD-75: operator decides the LightRAG LLM mode or re-records naive-only with a review date"
    expected: "Recorded decision with date"
    why_human: "Operator decision (docs/data-planes.md:19)"
  - test: "XFD-76: operator runs the Greptime shadow soak"
    expected: "Evidence row in RECORDED_GREPTIME_SOAK_ROWS"
    why_human: "Live soak"
---

## Update 2026-12-24: XFD-72, 77, 79 and 80 closed

- **XFD-72, XFD-77** (`beb8b7c0`, #492): composition runs with the default plane deadlines, and served hits merged from two or more planes carry their provenance in `recall_provenance`.
- **XFD-79** (`f241c426`, #493): `bun run eval:golden-recall -- --twin` runs the eval on operator fixtures (the default set stays empty); it needs `SUBSTRATE_GOLDEN_RECALL_TWIN=on` and loopback planes.
- **XFD-80** (`f241c426`, #493): `memory_recall` takes `export_provenance`, for live and as-of answers.
- Both merged by owner override below Muse 5/5 with green CI.
- Still open: XFD-78 (no plane reports sync lag).

# Phase 136: Memory fabric recall (XFD-71..80) Verification Report

Static reading of code and tests; nothing run. The verifier's reads of anda/recall-compose.ts and its test were refused
by host policy, so those two were checked by targeted search. Paths are under packages/mcp-server/src/ unless they
start with scripts/, docs/ or package.json.

| Feature | Verdict | Evidence |
|---|---|---|
| XFD-71 MF16 exact read | parked | Decision record blank; anda/port.ts:152-178 has no typed exact read |
| XFD-72 fan-out deadlines | satisfied (2026-12-24) | anda-wiring.service.test.ts |
| XFD-73 Space plan | satisfied | scripts/anda-space-plan.ts:14, package.json:59; anda/space-plan.test.ts:14-34 |
| XFD-74 registry drift | satisfied | memory-space-registry.ts:186-208, scripts/memory-space-drift.ts:13,45; memory-space-registry.test.ts:38-50,71-118 (report-only) |
| XFD-75 LightRAG mode | parked | No decision or review date recorded |
| XFD-76 Greptime gate | satisfied | greptime-mode.ts:28,61-70, config.ts:1780-1793, index.ts:63, default off flag-registry.ts:550; config.test.ts:49-62, greptime-recall.test.ts:25-41 (live soak parked) |
| XFD-77 cross-plane dedupe | satisfied (2026-12-24) | anda-wiring.service.test.ts |
| XFD-78 freshness weighting | gap (major) | anda/recall-compose.ts:455; no lag supplier |
| XFD-79 golden-question eval | satisfied (2026-12-24) | golden-recall-eval.test.ts, golden-recall-script.test.ts |
| XFD-80 provenance export | satisfied (2026-12-24) | recall-provenance-export.test.ts |

## Planning record issues

- v1.19-XFD-MILESTONE-AUDIT.md has no phase 136 parked rows although SUMMARY.md parks XFD-71, XFD-75 and the XFD-76 soak.
- STATE.md has no link to MF16-EXACT-READ-SPEC.md.
