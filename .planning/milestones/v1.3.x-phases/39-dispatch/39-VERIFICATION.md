---
phase: 39-dispatch
verified: 2026-11-28T00:00:00Z
status: human_needed
score: "2/2 success criteria verified in-repo at HEAD cafc58e6; 2 operator-gated live checks open"
covered_files: [".planning/milestones/v1.3.x-phases/39-dispatch/PLAN.md", ".planning/milestones/v1.3.x-phases/39-dispatch/SUMMARY.md", "packages/dispatcher/src/substrate_dispatcher/__main__.py", "packages/dispatcher/src/substrate_dispatcher/dispatch.py", "packages/dispatcher/src/substrate_dispatcher/handoff.py", "packages/dispatcher/tests/test_dispatch.py", "packages/dispatcher/tests/test_handoff.py", "packages/mcp-server/src/config.ts", "packages/mcp-server/src/handoff.test.ts", "packages/mcp-server/src/handoff.ts", "packages/mcp-server/src/mcp.ts", "packages/mcp-server/src/service.ts"]
covered_digest: "v4:sha256:refresh-cafc58e6"
behavior_unverified: 0
overrides_applied: 0
human_verification:
  - test: "Production signing: confirm SUBSTRATE_HANDOFF_KEY is set on the substrate-mcp host (name only, never print the value). Dispatch one test issue, then call coord_handoff_list with its graph ID."
    expected: "The packet verdict is ok: true with a key_id, not unsigned."
    why_human: "Needs the production host environment and a live dispatch. Without the key, packets are recorded as unsigned. Not set in this verification."
  - test: "Live drift run: pick a Lane B worktree with known drift, dispatch one issue for it, and check the ledger."
    expected: "One dispatch.handoff warning with payload status 'drift' is recorded before the handoff packet for that node, and the launch proceeds."
    why_human: "Needs a real worktree on the dispatcher host. Not run here."
---

# 39-VERIFICATION: DISPATCH

**Phase Goal:** Dispatch is a signed handoff packet, and the worktree is drift-scanned before any session launches.
**Verified:** 2026-11-28 (refresh re-verification at HEAD cafc58e6)
**Status:** human_needed
**Re-verification:** Yes. Regenerated against HEAD cafc58e6. The prior report (2026-11-12, HEAD af4c4278) already recorded that the "no product code changed since 3aea2d0" claim is stale; this refresh replaces that claim with current-HEAD results (see Drift-since-base note below).

## Goal Achievement

### Observable Truths

| # | Truth | Status | Evidence |
| --- | ----- | ------ | -------- |
| 1 | Dispatch is a signed handoff packet (goal from the issue identifier, fixed DoD lines, files), replayable from the ledger | ✓ VERIFIED (in-repo) | Build and sign: `packages/mcp-server/src/handoff.ts:260` buildHandoff, `:319` signHandoff (null signer gives unsigned), `:347` verifyHandoff — line numbers unchanged from prior verification. Write-time signing: `packages/mcp-server/src/service.ts:8083-8106` (buildHandoff `:8083`, unsigned-refusal path `:8093`, sign `:8106`; prior citation `:7427-7450` shifted by file growth). Replay: `service.ts:8173` handoffsForGraph (prior `:7514`), exposed as `coord_handoff_list` at `mcp.ts:2133` (prior `:1958`). Dispatcher packet: `handoff.py:67` packet_arguments, `:184` post_handoff, DISPATCH_DOD at `:49`, replay helper at `:261`. Tests run now: `handoff.test.ts` 30 pass, 0 fail, 203 expect() calls (including "a signed packet verifies" and "a Grok to Hermes handoff replays with nothing but the packet"). `test_kill_after_post_replay_rebuilds_the_dispatch_context_from_the_ledger` passes. |
| 2 | `coord_drift_scan` runs on the worktree before launch, with a stale-brief warning before acting | ✓ VERIFIED (in-repo) | Order: `dispatch.py:542-556` launch_fn calls prelaunch after worktree setup and before the launch (prior citation `:538-553`, shifted by comment growth). `handoff.py:164` drift_findings, `:284` prelaunch (scan, then warning, then post), warning at `handoff.py:302-310` with status "drift" (summary at `:121`). Wired via `__main__.py:161` `make_launch_fn(..., prelaunch=make_prelaunch(mcp))` — unchanged. Substrate side: `service.ts:8254` driftScan (`:8236` scopedDriftScan; prior `:7595`); `mcp.ts:2151` `coord_drift_scan` registration (prior `:1976`). Tests run now: `test_prelaunch_scans_drift_then_posts_the_packet_before_any_launch` passes; full dispatcher suite 315 passed (suite grew from 289 at prior verification; all green). |

**Score:** 2/2 truths verified in-repo. Behavior-unverified: 0 (both behavior-dependent truths have passing tests).

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `packages/dispatcher/src/substrate_dispatcher/handoff.py` | Pre-launch drift scan, warning, packet post | ✓ VERIFIED | `drift_findings` `:164`, `prelaunch` `:284-318`, `make_prelaunch` `:321`; `__main__.py:161` wiring unchanged |
| `packages/dispatcher/src/substrate_dispatcher/dispatch.py` | launch_fn runs prelaunch before launch | ✓ VERIFIED | `:542-556`; a broken prelaunch is logged and the launch proceeds (`:554-556` fail-open) |
| `packages/mcp-server/src/handoff.ts` | Build, sign, verify packet | ✓ VERIFIED | `:260`, `:319`, `:347` — all unchanged |
| `packages/mcp-server/src/service.ts` | Write-time signing, ledger replay, drift gather | ✓ VERIFIED | `:8083-8106`, `:8173`, `:8254` (shifted by file growth; logic re-confirmed by read) |
| `packages/mcp-server/src/mcp.ts` | Tool registration for replay and drift | ✓ VERIFIED | `coord_handoff_list` `:2133`, `coord_drift_scan` `:2151` (shifted; registrations re-confirmed by read) |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| `dispatch.py` launch_fn | `handoff.py` prelaunch | injected `prelaunch=make_prelaunch(mcp)` (`__main__.py:161`) | ✓ WIRED | Called before the launch (`dispatch.py:542`) |
| `handoff.py` post_handoff | MCP packet write | `packet_arguments` → `dispatch.handoff` | ✓ WIRED | `service.ts:8083-8106` signs at write time |
| `service.ts` handoffsForGraph | `coord_handoff_list` | `mcp.ts:2133` | ✓ WIRED | Ledger replay returns each packet with its verdict |
| `handoff.py` drift_findings | `coord_drift_scan` | MCP tool call | ✓ WIRED | `service.ts:8254` driftScan; `mcp.ts:2151` |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Dispatcher suite passes | `python3 -m pytest packages/dispatcher/tests -q` | 315 passed in 7.92s | ✓ PASS |
| Handoff signing and replay | `bun test packages/mcp-server/src/handoff.test.ts` | 30 pass, 0 fail, 203 expect() calls | ✓ PASS |
| Pre-launch order (named test) | `python3 -m pytest packages/dispatcher/tests/test_handoff.py::test_prelaunch_scans_drift_then_posts_the_packet_before_any_launch -q` | 1 passed | ✓ PASS |
| Ledger replay (named test) | `python3 -m pytest packages/dispatcher/tests/test_handoff.py::test_kill_after_post_replay_rebuilds_the_dispatch_context_from_the_ledger -q` | 1 passed | ✓ PASS |
| Debt-marker gate | `grep -rn TBD\|FIXME\|XXX` over `packages/dispatcher/src` + `handoff.ts` | no matches | ✓ PASS |

### Drift-since-base note (replaces the stale "no product code changed" claim)

Read-only `git diff --stat 3aea2d0 HEAD -- packages/mcp-server/src/handoff.ts packages/mcp-server/src/service.ts packages/dispatcher/src/substrate_dispatcher/` at HEAD cafc58e6 shows **7 files changed, 5302 insertions, 529 deletions**: `service.ts` grew substantially (cited line numbers shifted: write-time signing `7427-7450` → `8083-8106`, replay `7514` → `8173`, drift `7595` → `8254`; `mcp.ts` registrations `1958` → `2133`, `1976` → `2151`), `handoff.ts` +119 lines with `buildHandoff`/`signHandoff`/`verifyHandoff` still at `:260`/`:319`/`:347`, and dispatcher files (`__main__.py`, `dispatch.py`, `host.py`, `sessions.py`, `worktree.py`) changed. **All cited wiring was re-confirmed by direct read at the new locations above, and all four behavioral checks pass at current HEAD.** The prior plan-task-3 claim ("no file under packages or docs changed since 3aea2d0") is therefore superseded, not relied upon.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ----------- | ----------- | ------ | -------- |
| C-D2 | 39-PLAN | Dispatch as a signed handoff packet (goal from the issue, DoD lines, files), replayable from the ledger | ✓ SATISFIED in-repo; production signing needs the operator | Truth 1 |
| C-D4 | 39-PLAN | Run `coord_drift_scan` before launch; stale-brief warning | ✓ SATISFIED in-repo; live run needs the operator | Truth 2 |

No orphaned requirements: both requirement IDs assigned to this phase (C-D2, C-D4) are claimed by the plan.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| covered files | — | `TBD` / `FIXME` / `XXX` debt markers | ✓ None found | Debt-marker gate passes |
| `.planning/UPLIFT_PROPOSAL.md` | 46 | Stale claim that the dispatcher uses neither mechanism | ⚠️ Warning (known-stale, recorded; left untouched per plan) | None on this phase |

No blocker anti-patterns found.

### Stale-path fix applied in this refresh

`PLAN.md` Task 6 records path corrected from `.planning/phases/39-dispatch/` to `.planning/milestones/v1.3.x-phases/39-dispatch/`. Code citations in `PLAN.md` otherwise left untouched per 39-CONTEXT.md. `UPLIFT_PROPOSAL.md:46` left untouched as recorded known-stale.

### Human Verification Required

### 1. Production signing

**Test:** Confirm `SUBSTRATE_HANDOFF_KEY` is set on the substrate-mcp host (name only; never print the value). Dispatch one test issue, then call `coord_handoff_list` with its graph ID.
**Expected:** The packet verdict is `ok: true` with a `key_id`, not unsigned.
**Why human:** Needs the production host environment. Without the key, packets are recorded as `status: "unsigned"`. Not set in this verification.

### 2. Live drift run on Lane B

**Test:** Pick a Lane B worktree with known drift, dispatch one issue for it, and check the ledger.
**Expected:** One `dispatch.handoff` warning with payload `status: "drift"` is recorded before the handoff packet for that node.
**Why human:** Needs a real worktree and dispatcher host. Not run.

### Gaps Summary

No gaps. Both success criteria are met in the repository at HEAD cafc58e6, backed by passing tests run in this verification (dispatcher 315 pass, handoff 30 pass / 203 expect calls, both named tests pass, debt-marker gate clean). The status is `human_needed` because two operator-gated live checks (the production signing key and a live drift run) remain open.

---

_Verified at HEAD cafc58e6_
_Verifier: GSD execute (refresh re-verification per 39-PLAN.md)_
