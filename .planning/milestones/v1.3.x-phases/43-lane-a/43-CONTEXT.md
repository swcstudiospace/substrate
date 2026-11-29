# Phase 43: LANE-A - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Phase 43 closes the Lane A sandbox gap: enforced egress allowlist (H-D1,
September N3 could reach example.com) plus dispatcher re-adoption of running
VM tasks after restart so no orphaned VMs remain (H-D3, N4). Code is shipped
on the phase worktree and proven in-repo; only the two live proofs are
operator-gated. Canonical dir is `.planning/milestones/v1.3.x-phases/43-lane-a/`
(expected `.planning/phases/43-lane-a` is stale and absent).
</domain>

<decisions>
- Accept the shipped re-adoption design as input: `vm_tasks.json` (0600/0700,
atomic replace), `readopt()` before each reap, pending records count as active
and hold `max_sessions` slots, give-up drops the record first (D43-b/c/d/e/j).
- Accept `may_be_open` launch rule as input: 4xx-refusal/connect-failure drops
the record, lost reply/5xx/unreadable-2xx keeps it for `readopt()` (D43-i).
- Accept claim-evidence + `prior_claim_sessions` persistence as input; Hermes
sessions stay unpersisted by design under `KillMode=control-group` (D43-a/f/k).
- Accept egress composition as input: `parseSandboxEgress` deny-all default +
`egressRules` accepts-then-source-DROP, wired in `sandbox-provider.ts:432`.
- Plan no code changes; this round only refreshes the verification record and
leaves the two live proofs as OPERATOR-GATED human items.

### Claude's Discretion
- Wording of the refreshed verification report and which passing suites to cite.
- Whether to note the stale expected path vs canonical dir in the report body.
</decisions>

<code_context>
- Reusable: `packages/dispatcher/.../sessions.py:388 readopt()`, `dispatch.py`
`note_vm_launch`/`forget_vm_launch` (`:508 may_be_open`), `__main__.py:93`,
`host.py HostRefused`, `packages/host/src/sandbox-options.ts:131/204`.
- Patterns: fake-host re-adoption tests (`test_readoption.py` 17 tests),
unlisted-host DROP-last composition test, 0600/0700 atomic persist precedent.
- Integration: `docs/runbooks/lane-a-host.md` Restarts section,
`docs/dispatcher.md` restart statement; live proofs need substrate-host Docker
network + running `dispatch:claude-code` VM task.
</code>

<specifics>
- VERIFICATION.md status `human_needed` (2026-11-12): 2/2 criteria VERIFIED
in-repo; 2 live checks not run (egress block on host, dispatcher restart).
- In-repo evidence: dispatcher 267-289 passed, sandbox-options 35 passed,
`bun test` 5824 passed / 0 failed, `tsc --noEmit` exit 0, `check:phase-close` green.
- No gaps in code; nothing to re-implement without operator live environment.
</specifics>

<deferred>
- Live egress proof on substrate-host sandbox network (operator-gated).
- Live dispatcher restart with a running VM task (operator-gated).
- Worktree `/root/pr-fix/v143-lanea` cleanup after close-out approval.
</deferred>
