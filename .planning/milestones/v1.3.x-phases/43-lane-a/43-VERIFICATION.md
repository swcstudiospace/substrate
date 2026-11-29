---
phase: 43-lane-a
verified: 2026-11-29T00:00:00Z
head: cafc58e6
status: human_needed
score: 2/2 roadmap criteria proven in-repo; 2 live checks not run (operator-gated)
behavior_unverified: 0
overrides_applied: 0
covered_files: ["packages/dispatcher/src/substrate_dispatcher/sessions.py", "packages/dispatcher/src/substrate_dispatcher/dispatch.py", "packages/dispatcher/src/substrate_dispatcher/__main__.py", "packages/dispatcher/src/substrate_dispatcher/host.py", "packages/dispatcher/tests/test_readoption.py", "packages/host/src/sandbox-options.ts", "packages/host/src/sandbox-options.test.ts", "packages/host/src/sandbox-provider.ts", "docs/runbooks/lane-a-host.md", "docs/dispatcher.md"]
human_verification:
  - test: "Live egress enforcement: on a substrate-host with the sandbox network up, run a sandbox with SUBSTRATE_SANDBOX_EGRESS set to an allowlist and attempt a connection to an unlisted host (e.g. example.com)."
    expected: "The connection is refused; the allowed destination still connects. DOCKER-USER shows the per-address accepts followed by the source DROP."
    why_human: "Requires the live Docker host network; not run in this verification."
  - test: "Live dispatcher restart: with a running dispatch:claude-code VM task, restart substrate-dispatcher.service and watch the log."
    expected: "Log line '<identifier>: re-adopted VM task <graph>/<node>'; no orphaned VM remains; no second dispatch.failed is emitted."
    why_human: "Requires a live dispatcher and a real VM task on substrate-host; the in-repo tests use a fake host."
---

# 43-VERIFICATION: LANE-A (refresh)

**Phase Goal:** The Lane A sandbox runs under an enforced egress allowlist, and running tasks are re-adopted after a dispatcher restart.
**Verified:** 2026-11-29 (HEAD `cafc58e6`, short hash)
**Status:** human_needed
**Re-verification:** Yes — refresh of the 2026-11-12 verification record. No product code changed; line numbers below are re-confirmed on the current tree.

## Goal Achievement

### Observable Truths

| # | Truth (ROADMAP criterion) | Status | Evidence |
| --- | ------------------------- | ------ | -------- |
| 1 | Enforced egress allowlist for the sandbox container (H-D1) | ✓ VERIFIED (in-repo) | `packages/host/src/sandbox-options.ts:135` `parseSandboxEgress` (deny-all default at `:124`, refuses bad entries); `:208` `egressRules` composes DOCKER-USER accepts then source DROP; wired at `packages/host/src/sandbox-provider.ts:432` (parse before any Docker call) and `:25`/`:444`. `sandbox-options.test.ts:227` "an unlisted host gets no accept rule, and the source DROP is the last rule" passes. Full file: 36 pass, 0 fail (was 35 at last verification — one test added since). |
| 2 | Running tasks re-adopted after a dispatcher restart, no orphaned VMs (H-D3) | ✓ VERIFIED (in-repo, fake host) | `packages/dispatcher/src/substrate_dispatcher/sessions.py:388` `readopt()` (`READOPT_UNREACHABLE_LIMIT=60` at `:40`, `PENDING_GRACE_S=900` at `:42`; 0600/0700 atomic persist at `:165-176`); called before each reap at `__main__.py:93` (exceptions logged, loop continues); record written before launch at `dispatch.py:499-503` (`may_be_open` gate at `:510-513`); `host.py` `HostRefused.may_be_open` at `:46-54`, connect-failure mapping at `:133`, refusal statuses at `:145-147`. `test_readoption.py` 17 tests pass (restart re-adopt, 404, finished, unreachable x60, corrupt file, permissions, prior-claim, give-up ordering). |

**Score:** 2/2 criteria verified in-repo; both live proofs remain human items.

### Required Artifacts

| Artifact | Expected | Status | Details |
| -------- | -------- | ------ | ------- |
| `packages/host/src/sandbox-options.ts` | Allowlist parse + DOCKER-USER composition | ✓ VERIFIED | `parseSandboxEgress` (:135), `egressRules` (:208), `EGRESS_DENY_ALL` (:124) present and tested |
| `packages/host/src/sandbox-provider.ts` | Consumes policy at container create | ✓ VERIFIED | Line 432 parses `SUBSTRATE_SANDBOX_EGRESS`; refuses on conflict before Docker calls |
| `packages/dispatcher/src/substrate_dispatcher/sessions.py` | VM record store and `readopt()` | ✓ VERIFIED | `readopt` at :388; constants at :40/:42; `_write_private_json` 0600/0700 at :165-176 |
| `packages/dispatcher/src/substrate_dispatcher/dispatch.py` | Record written before launch | ✓ VERIFIED | `_launch_recorded` writes before `launch_fn` (:499-505); `may_be_open` drop rule at :510-513 |
| `packages/dispatcher/src/substrate_dispatcher/__main__.py` | readopt before each reap | ✓ VERIFIED | :93, failure-isolated from `reap` |
| `packages/dispatcher/src/substrate_dispatcher/host.py` | `HostRefused.may_be_open` | ✓ VERIFIED | :46-54, :133, :145-147 |
| `docs/runbooks/lane-a-host.md`, `docs/dispatcher.md` | Restart docs | ✓ VERIFIED | Present (content not behaviour-tested) |

### Key Link Verification

| From | To | Via | Status | Details |
| ---- | -- | --- | ------ | ------- |
| `sandbox-provider.ts` | `sandbox-options.ts` `parseSandboxEgress`/`egressRules` | import + call at :432 | WIRED | |
| `__main__.py` | `sessions.py` `readopt()` | call before reap, :93 | WIRED | exceptions logged, loop continues |
| `dispatch.py` launch path | `sessions.py` record store | `note_vm_launch` / `forget_vm_launch` | WIRED | record persists before `launch_fn` |

### Research-note confirmations (current tree)

- `readopt()`-before-reap wiring holds (`__main__.py:93`).
- `vm_tasks.json` 0600/0700 atomic persist holds (`sessions.py:165-176`).
- Pending-records-hold-slots accounting and `may_be_open` launch rule (4xx/connect-failure drops, lost-reply/5xx/unreadable-2xx keeps) hold (`dispatch.py:506-513`, `host.py:133-147`).
- Claim-evidence + `prior_claim_sessions` persistence holds (`sessions.py:157-162` record shape).
- Hermes non-persistence by design holds (`KillMode=control-group`, `infra/vps/substrate-dispatcher.service`).
- Egress deny-all-default + accepts-then-source-DROP composition holds (`sandbox-options.ts:124-135`, `:208`).

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Re-adoption behaviours | `python3 -m pytest packages/dispatcher/tests/test_readoption.py -q` | 17 passed in ~1-2s | ✓ PASS |
| Full dispatcher suite | `python3 -m pytest packages/dispatcher/tests -q` | 315 passed (was 289 at last verification — suite grew, 0 failed) | ✓ PASS |
| Egress policy and composition | `bun test packages/host/src/sandbox-options.test.ts` | 36 pass, 0 fail, 68 expect() calls | ✓ PASS |
| Typecheck | `bunx tsc --noEmit` | exit 0 (~85s) | ✓ PASS |
| Phase-close gate | `bun run check:phase-close` | pass: 4 lock files green, 239 pass / 0 fail | ✓ PASS |
| Full JS suite (`bun test`) | — | not run (operator-directed out of scope for this refresh; targeted suites above cover the phase) | — NOT RUN |
| Live egress block on a host | — | not run | ? SKIP (operator-gated) |
| Live dispatcher restart | — | not run | ? SKIP (operator-gated) |

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ---------- | ----------- | ------ | -------- |
| H-D1 | 43-PLAN | Sandbox egress allowlist enforced (September N3) | ✓ SATISFIED in-repo; live proof human | Truth 1 |
| H-D3 | 43-PLAN | No orphaned VMs after dispatcher restart | ✓ SATISFIED in-repo; live proof human | Truth 2 |

No orphaned requirements: CONTEXT maps only H-D1 and H-D3 to phase 43.

### Anti-Patterns Found

| File | Line | Pattern | Severity | Impact |
| ---- | ---- | ------- | -------- | ------ |
| — | — | No `TBD`/`FIXME`/`XXX` markers in covered source or docs | — | None |

### Human Verification Required

### 1. Live egress enforcement

**Test:** On a substrate-host with the sandbox network up, set `SUBSTRATE_SANDBOX_EGRESS` to an allowlist and try to reach an unlisted host (e.g. example.com) from inside a sandbox.
**Expected:** Unlisted host is refused; listed destination connects; DOCKER-USER shows accepts then the source DROP.
**Why human:** Live Docker network on the host; not run here.

### 2. Live dispatcher restart with a running VM task

**Test:** With a running `dispatch:claude-code` VM task, restart `substrate-dispatcher.service`.
**Expected:** Log `re-adopted VM task <graph>/<node>`; no orphaned VM; no second `dispatch.failed`.
**Why human:** Needs a live dispatcher and a real VM task; in-repo tests use a fake host.

### Gaps Summary

No gaps. Both roadmap criteria are implemented and exercised by passing in-repo tests. The phase is `human_needed` only because the two live proofs (egress enforcement on a host; dispatcher restart with a live VM task) are operator-gated and were not run. Hermes sessions are not persisted by design (D43-a). Full `bun test` was deliberately not run per operator direction (targeted suites cover this phase); tsc and phase-close gate are green.

---

_Refreshed: 2026-11-29 (HEAD `cafc58e6`)_
_Verifier: execute-26 (GSD autonomous execute step)_
