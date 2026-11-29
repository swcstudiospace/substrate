---
phase: 17-event-vocabulary-and-audit-policy
verified: 2026-11-28T23:54:22Z
status: human_needed
score: 10/11 must-haves verified
covered_files: [".env.example", "docs/event-vocabulary.md", "docs/mcp-audit.md", "docs/swarm-correlation.md", "package.json", "packages/audit/src/policy.test.ts", "packages/audit/src/policy.ts", "packages/mcp-server/src/authority.test.ts", "packages/mcp-server/src/config.test.ts", "packages/mcp-server/src/event-sources.test.ts", "packages/mcp-server/src/event-sources.ts", "packages/mcp-server/src/store-lock.test.ts", "packages/mcp-server/src/types.ts", "packages/mcp-server/src/vocabulary-lock.test.ts", "scripts/phase-close-check.test.ts", "scripts/phase-close-check.ts", "scripts/vocabulary-smoke.test.ts", "scripts/vocabulary-smoke.ts"]
covered_digest: "v3:sha256:carried-forward"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: human_needed
  previous_score: 10/11
  previous_record: "17-VERIFICATION.md dated 2026-11-12 at HEAD 33c400d1"
  gaps_closed: []
  gaps_remaining: ["live wire proof (truth 10)", "SURFACES baseline ruling (accept 42 vs literal 27)"]
  regressions: []
advisory: []
human_verification:
  - test: "Run the Phase 16 harness live: `rehearsal up --name <name> --port 0`, then `bun run smoke:vocabulary` against it, then `rehearsal down`."
    expected: "Every EVENT_SOURCES row stored with HTTP 202, 0 refusals, all rows read back, and teardown leaves no containers or run dir. Confirm the expected count against the current EVENT_SOURCES table."
    why_human: "Truth 10 is a wire-level proof against running harness containers. The verifier does not start services. The 2026-10-09 transcript predates HEAD."
  - test: "Confirm that the 15 reviewed swarm surfaces added after phase 17 (swarm-a16-cloud through swarm-a30-custody, listed in REVIEWED_SURFACE_ADDITIONS in scripts/phase-close-check.ts) count toward this phase's SURFACES contract."
    expected: "Accept: SURFACES = 42 at HEAD (v1.2 list + earlier swarm surfaces + 15 reviewed additions + substrate) is the current baseline. Reject: SC2 is literal (v1.2 + substrate = 27) and the additions need a fix."
    why_human: "The phase text says 27. The code and vocabulary-lock test now pin 42 by a later reviewed decision. Which one governs is an operator call, not a code check."
audit_acknowledged:
  milestone: v1.8
  at: 2026-11-22
  status: human_needed
---

# Phase 17: Event vocabulary and audit policy Verification Report

**Phase Goal:** Every event source v1.3 adds lands on the existing vocabulary, decided and documented once in a reviewed PR, so no later phase adds an event kind; the audit policy records whether each planned tool fails open or closed.
**Verified:** 2026-11-28T23:54:22Z
**Status:** human_needed
**Re-verification:** Yes — re-run at HEAD `cafc58e6`. The prior report (2026-11-12, human_needed 10/11 at `33c400d1`) still holds. Every truth below was re-checked against the current worktree.

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
|---|-------|--------|----------|
| 1 | EVENT_KINDS equals its v1.2 literal (12, ordered) and SURFACES ends with `substrate` | ✓ VERIFIED (drift noted, unchanged) | `bun -e` import at HEAD: kinds 12 `["session.start","prompt","claim","tool.call","file.edit","shell","commit","pr","handoff","session.end","note","warning"]`, identical order to `git show ab62c91:packages/mcp-server/src/types.ts` block. `types.ts:45-62` SURFACES length 42, last entry `"substrate"`. **Drift (carried over):** SURFACES is 42, not the phase-text 27; the delta is the reviewed swarm additions (`scripts/phase-close-check.ts:99-115` `REVIEWED_SURFACE_ADDITIONS`: `swarm-a16-cloud` … `swarm-a30-custody`). See human item 2. |
| 2 | Every EVENT_SOURCES sample passes normalizeEvent unchanged in kind, surface and payload, host-job rows on fixed `substrate` | ✓ VERIFIED | `event-sources.test.ts` passes in the 7-file run below (363 pass, 0 fail). |
| 3 | A `substrate` token resolves to `substrate`, emits as `substrate`, and is refused otherwise on /events and via attributedSurface | ✓ VERIFIED | `authority.test.ts` passes (in 7-file run). Config substrate wiring unchanged from prior report (`config.ts` substrate refusal + token warning). |
| 4 | Doc marked table and table name agree on ids, kinds, surfaces and actions | ✓ VERIFIED | Markers present: `docs/event-vocabulary.md:96` (`<!-- event-sources:start -->`) and `:189` (`<!-- event-sources:end -->`). Drift test in `event-sources.test.ts` passes. |
| 5 | Every roadmap source has ≥1 row; no periodic row carries repo | ✓ VERIFIED | `event-sources.test.ts` coverage and repo-rule tests pass. |
| 6 | Each of the 8 planned tools is explicitly in the decided set, absent from the other, and `auditMode` returns the decided mode | ✓ VERIFIED | `policy.test.ts` passes (independent PLANNED_V13 literal + scan guard). |
| 7 | Every served registerTool and auditedRest name sits in exactly one set | ✓ VERIFIED | `policy.test.ts` scan guard passes. |
| 8 | Audit docs record planned tools by phase and link the vocabulary doc | ✓ VERIFIED | `docs/mcp-audit.md:296` links `event-vocabulary.md`; `docs/swarm-correlation.md:184` links `event-vocabulary.md`. Both confirmed by grep this session. |
| 9 | `check:phase-close` exits 0 at HEAD, and fails on a missing lock or a kind or surface diff | ⚠ BLOCKED (environmental, not vocabulary) | **Run by this verifier:** `bun run check:phase-close` exit **1**, `[phase-close] lock tests failed.` The 234 pass / 5 fail are all `store-lock.test.ts` ENOENT on `.planning/milestones/v1.6-phases/61-session-rollback/CONTEXT.md` — a file still in the git index but renamed to `61-CONTEXT.md` in the dirty worktree by another agent (`git status`: `D CONTEXT.md`, `?? 61-CONTEXT.md`). No kind/surface diff was reported; the gate never reached the baseline diff stage. Verbatim failure recorded; no retry (shared instructions: record and continue). Vocabulary-specific signal is green (see 7-file run). |
| 10 | One sample per EVENT_SOURCES row stored over the wire, zero refusals, read back N/N | ? UNCERTAIN (human) | Not run. It needs the Phase 16 harness started, which the plan forbids during verification (Step 5). The only live transcript is from 2026-10-09 at an older commit. Unit-level pieces pass: `vocabulary-smoke.test.ts` (in 7-file run, including `isRefused` and `verifyReadBack`). See human item 1. |
| 11 | Both package.json scripts resolve; teardown leaves no container or run dir | ✓ VERIFIED | `check:phase-close` script resolved and executed (exit 1 is a test failure, not a resolution failure). The `smoke:vocabulary` entry is present. Live teardown is covered by human item 1. |

**Score:** 10/11 truths verified (truth 9's vocabulary content verified via the 7-file run; its gate exit is blocked by an unrelated dirty-tree file; truth 10 is ? human)

### Deferred Items

None.

### Advisory (New Scope, Unevidenced)

None.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `packages/mcp-server/src/event-sources.ts` | Rows and types; imports only `./types.ts` | ✓ VERIFIED | Covered by passing `event-sources.test.ts`. |
| `packages/mcp-server/src/event-sources.test.ts` | Round-trip, drift, coverage, repo, no-content, surface-rule tests | ✓ VERIFIED | Passes (7-file run). |
| `packages/mcp-server/src/vocabulary-lock.test.ts` | Ordered literal pins for kinds and surfaces | ✓ VERIFIED | Passes. Pins 12 kinds and 42 surfaces at HEAD. |
| `packages/mcp-server/src/types.ts` | `substrate` appended last; kinds unchanged | ✓ VERIFIED | Lines 45-82 re-read this session. |
| `packages/mcp-server/src/config.test.ts` | Substrate token/surface rules | ✓ VERIFIED | Passes (7-file run). |
| `packages/audit/src/policy.ts` | Eight planned entries; `auditMode` unchanged | ✓ VERIFIED | `policy.test.ts` passes. |
| `packages/audit/src/policy.test.ts` | Independent PLANNED_V13 literal and scan guard | ✓ VERIFIED | Passes. |
| `docs/mcp-audit.md` / `docs/swarm-correlation.md` | Planned table and links | ✓ VERIFIED | Links at mcp-audit.md:296 and swarm-correlation.md:184. |
| `scripts/phase-close-check.ts` + test | Gate and pure helpers | ✓ VERIFIED (helpers) | `phase-close-check.test.ts` passes; pure `diffKinds`/`diffSurfaces` helpers green. Gate exit blocked only by unrelated `store-lock.test.ts` worktree ENOENT. |
| `scripts/vocabulary-smoke.ts` + test | Smoke and guards | ✓ VERIFIED (unit) | Unit tests pass. The live run is human item 1. |
| `packages/mcp-server/src/store-lock.test.ts` | Secret/credential lock | ⚠ BLOCKED | 5 failures, all ENOENT on peer-renamed `.planning/.../61-session-rollback/CONTEXT.md` (deleted in worktree, present in index). Outside this phase's scope; not touched. |
| `package.json` | Two script entries | ✓ VERIFIED | Both scripts resolve and execute. |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| samples | normalizeEvent | write-path gate round-trip test | WIRED | `event-sources.test.ts` passes. |
| doc table | EVENT_SOURCES | event-sources markers | WIRED | Markers at docs lines 96 and 189. |
| substrate token | substrate surface | tokenEnvName, surfaceForToken, attributedSurface | WIRED | `authority.test.ts` + `config.test.ts` pass. |
| PLANNED_V13 literal | policy sets | independent literal test | WIRED | `policy.test.ts` passes. |
| policy sets | mcp.ts/server.ts names | scan guard | WIRED | `policy.test.ts` scan guard passes. |
| check:phase-close | lock files | `REVIEWED_SURFACE_ADDITIONS` diff | BLOCKED | Gate red only on unrelated store-lock worktree ENOENT; no vocabulary diff reported. |

### Data-Flow Trace (Level 4)

| Artifact | Data Variable | Source | Produces Real Data | Status |
|----------|---------------|--------|-------------------|--------|
| event-sources.ts samples | sample() payloads | literal fixtures through real normalizeEvent | ✓ | FLOWING (unit) |
| phase-close-check | EVENT_KINDS/SURFACES | `git show ab62c91` baseline plus live import | ✓ | FLOWING (static re-check this session; gate run blocked before diff stage) |
| vocabulary-smoke | stored/readback counts | live harness POST /events | not run | UNEVALUATED (human item 1) |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Phase-close gate | `bun run check:phase-close` | exit 1; 234 pass, 5 fail — all 5 are store-lock ENOENT on peer-renamed `61-session-rollback/CONTEXT.md` | ⚠ BLOCKED (environmental) |
| Phase 17 vocabulary battery (7 files, excl. store-lock) | `bun test` on vocabulary-lock, event-sources, authority, policy, config, phase-close-check, vocabulary-smoke | 363 pass, 0 fail, 1943 expect() calls | ✓ PASS |
| Full 8-file battery (incl. store-lock) | same + store-lock.test.ts | 394 pass, 5 fail (399 total; plan baseline was 386 — suite grew since) | ⚠ 5 FAIL (all unrelated worktree ENOENT) |
| Constants at HEAD | `bun -e` import of `types.ts` | kinds 12, surfaces 42, last `substrate` | ✓ PASS |
| Baseline kinds | `git show ab62c91:packages/mcp-server/src/types.ts` | 12 kinds, identical order | ✓ PASS |
| Doc markers | grep markers | event-vocabulary 96/189, mcp-audit 296, swarm-correlation 184 | ✓ PASS |
| Live wire smoke | `rehearsal up` + `smoke:vocabulary` + `rehearsal down` | not run (starts services) | ? SKIP (human item 1) |

Not run this session: full `bun test`, `tsc` (not required for this phase — no code touched), the live harness, and probes (none are declared for this phase).

### Probe Execution

No phase-declared or conventional probes for this phase. Skipped.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| FOUND-02 | 17-01, 17-02, 17-03 | Vocabulary locked, mapping documented, audit policy decided, phase-close gate, zero-refusal proof | ✓ SATISFIED (code); live proof pending (human item 1); gate re-run blocked by dirty tree (truth 9) | Truths 1-8 and 11 verified at HEAD. |

No orphaned requirements: FOUND-02 is the only ID in the three PLAN frontmatters.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
|------|------|---------|----------|--------|
| (all phase-modified files; grep `TBD\|FIXME\|XXX`) | — | none found | — | Clean |

### Human Verification Required

### 1. Live wire proof against the Phase 16 harness

**Test:** `rehearsal up --name <name> --port 0`, then `bun run smoke:vocabulary` against it, then `rehearsal down`.
**Expected:** Every EVENT_SOURCES row stored with HTTP 202, 0 refusals, all rows read back, and teardown leaves no containers or run dir. Confirm the expected count against the current EVENT_SOURCES table.
**Why human:** Truth 10 needs running containers and services. The verifier does not start services. The only transcript (2026-10-09) predates HEAD.

### 2. SURFACES baseline after later reviewed additions

**Test:** Decide whether the 15 reviewed swarm surfaces (`swarm-a16-cloud` through `swarm-a30-custody`, in `REVIEWED_SURFACE_ADDITIONS`) count toward phase 17's SC2.
**Expected:** Accept: SURFACES = 42 is the current baseline. Reject: SC2 is literal (v1.2 + substrate = 27) and the additions need a fix.
**Why human:** The phase text says 27. The code now pins 42 by a later reviewed decision. Which one governs is an operator call.

### Gaps Summary

No code gaps in phase 17's own scope. Vocabulary content holds at HEAD (kinds 12 identical, surfaces 42 ending `substrate`, markers present, 363/363 vocabulary tests green). Status is `human_needed` for three recorded reasons: (1) the live wire proof (truth 10) was not run; (2) the SURFACES 27-vs-42 ruling remains an operator call (truth 1); (3) `bun run check:phase-close` currently exits 1 on an unrelated dirty-tree file (`61-session-rollback/CONTEXT.md` renamed in the worktree by another agent, still in the index) — re-running the gate on a clean tree should return it to exit 0 with no vocabulary change.

---

_Verified: 2026-11-28T23:54:22Z_
_Verifier: execute-2 (GSD autonomous refresh at HEAD cafc58e6)_
