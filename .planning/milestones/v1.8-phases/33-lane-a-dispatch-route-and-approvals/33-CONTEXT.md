# Phase 33: Lane A dispatch route and approvals - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

One PR on agent-substrate (`packages/dispatcher`, `packages/host`): close the two HEAD regressions so the fully-faked label-to-Done chain and the dispatcher-driver matrix are green again, then re-verify. No routing, approval, or lease logic is redesigned — SC1 (route + once-only refusal) and SC2 (single-use Approve/Deny + timeout) are VERIFIED in code and unit tests at tip and stay untouched.
**Depends on:** Phase 32 (host core), Phase 24 (dispatcher HostClient), Phase 43 H-D3 (post-phase `sessions.py` change that drifted the driver).
**Out of scope:** Live G1–G5 tail (real label/VM/taps/push/PR/Done) — OPERATOR-GATED, stays a human item; lease engine, claim mirror, DoD gate, EVENT_KINDS, manifest flips.
</domain>

<decisions>
## Implementation Decisions

- **Fix the fake chain harness, not the product:** pass a real linked worktree (`linkedWorktreeRoot`, already appearing at `lane-a-e2e.ts:479`) so `hostfns.ts` commit/gitPush exercise the hardened git boundary — the 27/29 → 29/29 gap is harness-only (33 unit tests pass).
- **Reconcile driver S11/S12 with post-H-D3 `sessions.py` behavior:** update `dispatcher-driver.py` expectations (landed-exit/no-give-up) to the current pending-record path, or fix behavior if the expectation is right — unit route tests (14 pass) pin the contract.
- **Keep refusal vocabulary and approval semantics frozen:** existing `host-refused`/`exited-unclaimed`/`claim-timeout` markers, deny-on-timeout at 900 s via `SUBSTRATE_APPROVAL_TIMEOUT_S`; no new markers, kinds, or log values.
- **Live tail stays operator-gated:** G1–G5 per `docs/runbooks/dispatch-proof.md` (13 OPERATOR-GATED markers) plus confirming the Telegram bot is the intended "stop-notify path" (no code identifier exists).

### Claude's Discretion
- Exact `worktreeRoot` wiring shape inside `lane-a-e2e.ts`, as long as the chain stays one command and fakes-only.
- Driver-vs-behavior call on S11/S12, as long as the verdict is evidence-backed and unit tests stay green.
- Whether the Telegram-channel naming confirmation rides along or stays a pure human checklist item.
</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `packages/dispatcher/src/substrate_dispatcher/{dispatch.py (claude-code branch ~L562), host.py (POST /tasks, HostRefused), sessions.py (give-up path)}` + `packages/dispatcher/tests/test_claude_code_route.py` (14 pass) — the pinned contract.
- `packages/host/src/{tasks.ts (deadlines, sweep, resume), telegram.ts (single-use broker), hostfns.ts (hardened git boundary)}` + `telegram/tasks/hostfns` suites (96 + 33 pass) — SC2/SC3 unit evidence.
- `scripts/{lane-a-e2e.ts (27/29 at tip), dispatcher-driver.py (S11/S12 red)}` — the two files to fix; `docs/runbooks/dispatch-proof.md` — the gated live tail.
- Prior art: `.planning/milestones/v1.3-phases/33-lane-a-dispatch-route-and-approvals/{33-01..03-PLAN.md, 33-CONTEXT.md, 33-RESEARCH.md}`; latest verdicts: v1.3 `33-VERIFICATION.md` (gaps_found) and v1.8 `33-VERIFICATION.md` (human_needed, harness RED warning).

### Patterns / Integration Points
- Rehearsal-first on isolated graphs with fakes; injected clocks, never wall-clock sleeps; approval answers funnel through `respondApproval`; fail-closed timeouts; secrets stay names-only in docs.
</code_context>

<specifics>
- Success = `bun scripts/lane-a-e2e.ts` 29/29 + `dispatcher-driver.py` 0 failures + route/host suites green at HEAD; live G1–G5 explicitly NOT run (human items).
- Do not touch `dispatch.py`/`host.py` routing, `tasks.ts`/`telegram.ts` approval semantics, EVENT_KINDS (12), SURFACES, or manifest rows.
</specifics>

<deferred>
- Live G1–G5 gated tail (operator approval, live Linear/Notion/GitHub/VM/Telegram channel, ≥10 GiB disk) — for the owner after rehearsal is green.
- "Stop-notify path" channel-name confirmation — operator yes/no, no code search will resolve it.
</deferred>
