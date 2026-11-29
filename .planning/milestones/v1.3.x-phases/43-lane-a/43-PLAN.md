# Phase 43: LANE-A - Plan

Goal: Refresh the verification record that the Lane A sandbox egress allowlist and dispatcher VM-task re-adoption hold in-repo, leaving the two live proofs as operator-gated human items.

Mode: refresh

Scope (files you may touch — default verification-only): only `.planning/milestones/v1.3.x-phases/43-lane-a/43-VERIFICATION.md` (refresh of the existing `VERIFICATION.md` record) plus stale path/wording fixes inside `.planning/milestones/v1.3.x-phases/43-lane-a/`; NO product code (`packages/dispatcher/**`, `packages/host/**`, `docs/**` untouched).

Steps (verification-only; steps 1–6 are read-only checks, only step 7 writes):

1. Re-run re-adoption behaviours: `python3 -m pytest packages/dispatcher/tests/test_readoption.py -q` — expect 17 passed (fake host; covers restart re-adopt, 404, finished, unreachable x60, corrupt file, permissions, prior-claim, give-up ordering, may_be_open cases).
2. Re-run full dispatcher suite: `python3 -m pytest packages/dispatcher/tests -q` — expect 267–289 passed, 0 failed.
3. Re-run egress policy composition: `bun test packages/host/src/sandbox-options.test.ts` — expect 35 pass, 0 fail, including unlisted-host DROP-last test at `:225`.
4. Re-run typecheck: `bunx tsc --noEmit` — expect exit 0.
5. Re-run full JS suite: `bun test` — expect ~5824 pass / 0 fail (2 pre-existing skips) over ~5826 tests in 217 files.
6. Re-run phase-close gate: `bun run check:phase-close` (or repo `check:phase-close` entrypoint) — expect green.
7. Rewrite `43-VERIFICATION.md` (refresh of `VERIFICATION.md`): re-confirm Truth 1 (H-D1 egress: `sandbox-options.ts:131/204` + `sandbox-provider.ts:432`) and Truth 2 (H-D3 re-adoption: `sessions.py:388 readopt()`, `__main__.py:93`, `dispatch.py:508 may_be_open`, `host.py HostRefused`), required-artifacts table, key-link wiring, spot-checks table with fresh command outputs from steps 1–6, and carry over the two operator-gated human items unchanged (live egress block on substrate-host sandbox network; live dispatcher restart with a running `dispatch:claude-code` VM task).

Acceptance: Steps 1–6 all green as listed above; `verification.status` stays `human_needed` with the 2 live checks carried over as human items (2/2 criteria VERIFIED in-repo, 0 behavior_unverified regressions); no product-code diff.

AI-SPEC verdict: N/A — this phase integrates no new AI; it refreshes verification of shipped egress/re-adoption logic, so no AI-SPEC.md is created.

Research note: Re-verification must confirm `readopt()`-before-reap wiring, `vm_tasks.json` 0600/0700 atomic persist, pending-records-hold-slots accounting, `may_be_open` launch rule (4xx/connect-failure drops, lost-reply/5xx/unreadable-2xx keeps), claim-evidence + `prior_claim_sessions` persistence, Hermes non-persistence by design (`KillMode=control-group`), and egress deny-all-default + accepts-then-source-DROP composition still hold on the current tree.

Patterns note: Closest analog is the existing in-repo evidence itself — fake-host `test_readoption.py` re-adoption suite and the unlisted-host DROP-last composition test; no new code, so no new patterns.
