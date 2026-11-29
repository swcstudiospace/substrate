---
phase: 33-lane-a-dispatch-route-and-approvals
verified: 2026-11-28T23:59:21Z
status: human_needed
score: rehearsal chain green (29/29 + driver 0 failures); 2/3 roadmap success criteria verified in code and rehearsal; criterion 3 live proof outstanding
behavior_unverified: 0
overrides_applied: 0
covered_files: [".planning/milestones/v1.8-phases/33-lane-a-dispatch-route-and-approvals/33-PLAN.md", ".planning/milestones/v1.8-phases/33-lane-a-dispatch-route-and-approvals/33-CONTEXT.md", "docs/runbooks/dispatch-proof.md", "packages/dispatcher/src/substrate_dispatcher/dispatch.py", "packages/dispatcher/src/substrate_dispatcher/host.py", "packages/dispatcher/src/substrate_dispatcher/sessions.py", "packages/dispatcher/src/substrate_dispatcher/worktree.py", "packages/dispatcher/tests/test_claude_code_route.py", "packages/host/src/hostfns.ts", "packages/host/src/seed.ts", "packages/host/src/substrate-proxy.ts", "packages/host/src/tasks.ts", "packages/host/src/telegram.ts", "scripts/dispatcher-driver.py", "scripts/host-smoke.ts", "scripts/lane-a-e2e.ts"]
human_verification:
  - test: "Live G1 to G5 gated tail per docs/runbooks/dispatch-proof.md: apply the `dispatch:claude-code` label to a fresh issue on a throwaway repo and isolated graph, watch the VM open and claim, restart substrate-host mid-session, tap Approve and Deny in the approval bot, and confirm a real push, PR, PR-field sync and gated Done."
    expected: "The session resumes on the same session id after the restart; each permission request is answered by exactly one tap; an unanswered request is rejected at its deadline; the push and PR land on the throwaway repo; the Linear issue reaches a gated Done."
    why_human: "Requires live Linear, Notion, GitHub, the model route, the Telegram approval channel, >= 10 GiB free disk, and an operator approval at each gate. Not runnable from the repository."
  - test: "Confirm the Telegram approval message appears on the channel the operator calls the stop-notify path."
    expected: "A permission_request posts one message with Approve and Deny buttons only, naming the graph and node."
    why_human: "The phrase `existing Telegram stop-notify path` in ROADMAP criterion 2 has no identifier in the repository (grep finds it only in planning documents). The approval broker is wired in packages/host/src/main.ts via createApprovals. The operator must confirm this is the intended channel."
audit_acknowledged:
  milestone: v1.8
  at: 2026-11-22
  status: human_needed
---

# Phase 33: Lane A dispatch route and approvals - Verification

**Phase Goal:** A `dispatch:claude-code` label takes a Linear issue all the way to a gated Done through a Lane A VM, with a human approving each permission request.
**Verified:** 2026-11-28T23:59:21Z at tip `cafc58e6`
**Status:** human_needed
**Scope:** ROADMAP success criteria 1 to 3 for phase 33. Live operator actions are human_needed, not gaps.

**Gap-closure applied this run (harness-only, no product diff):** `scripts/dispatcher-driver.py` + `scripts/lane-a-e2e.ts` drifted against post-H-D3/phase-32 product APIs. Four harness fixes, all evidence-backed below. No file under `packages/` was touched.

## Goal Achievement

### Success Criteria

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| 1 | Dispatcher routes `dispatch:claude-code` to `POST /tasks`; a refusal becomes a once-only Linear comment | VERIFIED | `dispatch.py` launch_fn sends `candidate.surface == "claude-code"` to `open_task(**ids)` and never to the hermes launcher. `host.py` `HostClient.open_task` posts to `/tasks` and raises `HostRefused` on refusal. Targeted run: `python3 -m pytest packages/dispatcher/tests/test_claude_code_route.py -q` gives **14 passed**. |
| 2 | Permission requests reach a human through single-use Approve/Deny buttons on the existing Telegram stop-notify path; an unanswered request times out | VERIFIED (rehearsal and code); live tap is a human item | `telegram.ts` `renderApprovalMessage` offers only `allow_once` (Approve) and `reject_once` (Deny). `ApprovalBroker` refuses unauthorised callers and expired keys. Timeout: `tasks.ts` sweep denies at the deadline. Targeted run: `bun test packages/host/src/telegram.test.ts packages/host/src/tasks.test.ts` gives **97 pass, 0 fail** (was 96 at the last record; one approval test added since). Covers the single-use test (second tap reads expired), the tap-vs-timeout race, and planted-secret redaction. |
| 3 | `dispatch:claude-code` on a fresh issue opens a VM that claims and heartbeats; restarting `substrate-host` mid-session resumes the same session; a real push and PR land, the PR fields sync, and the issue reaches a gated Done | VERIFIED (rehearsal chain green at tip); HUMAN_NEEDED (live proof outstanding) | Code and unit paths unchanged: `hostfns.ts` commit/gitPush/prCreate; `tasks.ts` `heartbeatOrReclaim` and the resume path. Targeted run: `bun test packages/host/src/hostfns.test.ts` gives **33 pass, 0 fail**. Rehearsal chain `bun scripts/lane-a-e2e.ts` gives **29/29** at `cafc58e6` (was 27/29 red with an unclaimed-mode crash at the last record). Live push/PR/Done not run — operator-gated per `docs/runbooks/dispatch-proof.md` G1–G5. |

**Score:** 2/3 criteria fully verified; criterion 3 verified in rehearsal with live proof outstanding (human_needed, not a gap).

### Harness fixes applied (all in `scripts/`, evidence-backed)

1. **`repo_checkout(root=)` → `roots=[...]` (both scripts).** `packages/dispatcher/src/substrate_dispatcher/worktree.py:165` now takes `roots: Sequence[Path] | None`; the old `root=` kwarg raised `TypeError: repo_checkout() got an unexpected keyword argument 'root'`, which (a) failed every dispatcher-helper launch mode in `lane-a-e2e.ts` and (b) left a pending VM record behind (`note_vm_launch` runs before `launch_fn`; only `WorktreeRefused`/`HostRefused` forget it), so the second tick decided `comment/already-running` instead of launching — the exact refused/down/mirror/unclaimed red lines in the baseline.
2. **Rehearsal disk floor (`SUBSTRATE_WORKTREE_MIN_FREE_GB=1` default).** `ensure_worktree` enforces a 5 GiB floor on `/`; this container has 2.7 GiB free, so every launch refused `[low-disk]`. The driver sets the default via `os.environ.setdefault` (operator value wins); `lane-a-e2e.ts` passes it into the helper env the same way. Rehearsal config only; the product floor is untouched.
3. **s9/s16 expectations → `comment/already-running` once-only (driver).** The phase-24 gap-closure (`ea2c802b`) deliberately changed active-issue/graph-busy/at-capacity from silent `skip` to once-only `comment` markers (`MARKERS["already-running"]`, in `EVENT_RETRYABLE_MARKERS` so no failed event). The driver still expected `["skip"]`. Updated both checks to assert `comment` + `marker == "already-running"` + exactly one `[already-running]` comment + no failed event + no second spawn/POST. S11/S12 needed no change: the post-H-D3 pending-record behavior already matches the driver (landed-exit success, 409 host-refused once-only).
4. **Seed check → proxy substrate entry, no bearer (`lane-a-e2e.ts`).** Phase-32 credential isolation ("VM holds no credentials; host proxy") removed the bearer from the seeded `.claude.json`; the chain's check still required `.includes("Bearer")`. The check now mirrors `substrateEntryAtProxy` in `scripts/host-smoke.ts`: brief read back plus substrate MCP entry URL equal to `SUBSTRATE_PROXY_URL` with no `authorization|bearer` anywhere in the file.

### Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `packages/dispatcher/src/substrate_dispatcher/dispatch.py` | claude-code branch to `open_task` | VERIFIED | Unchanged; route tests pin the contract. |
| `packages/dispatcher/src/substrate_dispatcher/host.py` | `open_task` to `POST /tasks`; `HostRefused` | VERIFIED | Unchanged; refusal tests pin the contract. |
| `packages/dispatcher/src/substrate_dispatcher/sessions.py` | pending-record + readopt path | VERIFIED (rehearsal) | Unchanged; S11/S12/S14–S16 green against it. |
| `packages/dispatcher/tests/test_claude_code_route.py` | route and refusal tests | VERIFIED | 14 pass. |
| `packages/host/src/telegram.ts` | single-use Approve/Deny broker | VERIFIED | Only `allow_once` and `reject_once` offered. |
| `packages/host/src/tasks.ts` | approval deadline, sweep, resume, heartbeat | VERIFIED (rehearsal) | Covered by the 97-test run. |
| `packages/host/src/seed.ts` + `substrate-proxy.ts` | proxy substrate entry, no VM bearer | VERIFIED (rehearsal) | Chain asserts the proxy-entry contract. |
| `packages/host/src/hostfns.ts` | commit, push, PR host functions | VERIFIED (unit) | 33 pass. Live push and PR not run. |
| `scripts/lane-a-e2e.ts` | one-command fake chain | GREEN | 29/29 at tip after the four harness fixes. |
| `scripts/dispatcher-driver.py` | dispatcher rehearsal matrix | GREEN | 0 failures at tip. |
| `docs/runbooks/dispatch-proof.md` | G1 to G5 gate runbook | VERIFIED | Gates are marked OPERATOR-GATED. |

### Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `dispatch.py` launch_fn | `host.py` `HostClient.open_task` | `open_task(**ids)` for surface `claude-code` | WIRED | Confirmed by the route tests. |
| `host.py` `open_task` | substrate-host `POST /tasks` | `self._client.post("/tasks")` | WIRED | Confirmed by the route tests and S11. |
| `HostRefused` | once-only Linear comment | `[host-refused]` marker, dedup across ticks | WIRED | Confirmed by S12 and the refusal tests. |
| `main.ts` | `telegram.ts` `createApprovals` | approval wiring | WIRED | Off unless all three `SUBSTRATE_APPROVAL_*` keys are set. |
| `ApprovalBroker` tap | `TaskService.respondApproval` | authorised single-use callback | WIRED | Confirmed by the single-use tests. |
| `sweepApprovalTimeouts` | `respondApproval(reject_once)` | expired `deadlineMs` | WIRED | Confirmed by the timeout tests. |

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Claude-code route and once-only refusal | `python3 -m pytest packages/dispatcher/tests/test_claude_code_route.py -q` | 14 passed | PASS |
| Approval single-use, timeout, resume | `bun test packages/host/src/telegram.test.ts packages/host/src/tasks.test.ts` | 97 pass, 0 fail | PASS |
| Commit, push and PR host functions | `bun test packages/host/src/hostfns.test.ts` | 33 pass, 0 fail | PASS |
| Fake label-to-Done chain | `bun scripts/lane-a-e2e.ts` | 29/29 | PASS |
| Dispatcher rehearsal matrix | `python3 scripts/dispatcher-driver.py --run-dir <tmp>` | 0 failures (S1–S16 incl. claude-code matrix) | PASS |

### Probe Execution

No `scripts/*/tests/probe-*.sh` probes are declared for this phase. Skipped.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
|-------------|-------------|-------------|--------|----------|
| LANEA-04 | 33-01 | `dispatch:claude-code` route to `POST /tasks`; refusal comments once | SATISFIED (rehearsal) | Route tests (14) + S11–S13, criterion 1. |
| LANEA-06 | 33-02 | Single-use Approve/Deny; unanswered request times out | SATISFIED (rehearsal); live tap human | Telegram + tasks tests (97), criterion 2. |
| LANEA-08 | 33-03 | Label to gated Done, with live proof | SATISFIED (rehearsal chain 29/29); NEEDS HUMAN (live tail G1 to G5) | Chain + hostfns tests (33), criterion 3. |

### Anti-Patterns Found

None remaining in the phase's dispatcher or host files. The four stale-harness patterns from the baseline (old `root=` kwarg, missing disk-floor override, stale `skip` expectations, stale bearer-in-VM check) are fixed above; no TODO, FIXME or placeholder markers were added.

### Human Verification Required

1. **Live G1 to G5 gated tail.** Follow `docs/runbooks/dispatch-proof.md` on a throwaway repo and isolated graph. Apply the label, watch the VM claim and heartbeat, restart `substrate-host` mid-session, tap Approve and Deny, and confirm a real push, PR, PR-field sync and gated Done. Expected: the same session resumes after the restart, each request is answered by one tap, an unanswered request is rejected at its deadline, and the issue reaches a gated Done. Why human: it needs live Linear, Notion, GitHub, the model route, the Telegram channel, disk, and operator approval at each gate.
2. **Confirm the approval channel name.** Expected: one permission message with Approve and Deny buttons only. Why human: "stop-notify path" has no code identifier, so the operator must confirm the channel.

### Gaps Summary

No product-code gap was found for criteria 1 and 2 — verified by code and by targeted tests run at tip. Criterion 3 is green in rehearsal (29/29) and requires live operator proof, so it is human_needed and not a gap. The rehearsal-harness defects from the last record are closed by the four fixes above; the union gate (tsc/lint/format) runs centrally and is recorded as the orchestrator's step.

---

_Verified: 2026-11-28T23:59:21Z_
_Head: `cafc58e6`_
_Verifier: execute-16 (GSD autonomous gap-closure)_
