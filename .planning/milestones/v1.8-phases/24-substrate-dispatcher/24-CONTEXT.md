# Phase 24: substrate-dispatcher - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Labelling a Linear issue `dispatch:hermes` starts a lease-correct Hermes session on the issue's Graph ID in its own worktree, and every non-dispatched issue says why. DISP-01..08; code complete on `main` plus commit 248a6572 (once-only at-capacity/graph-busy/already-running markers). Verification status `human_needed` (3/5): SC1/SC2/SC4 verified in code; SC3 live-agent behaviour + SC5 bounded live window are OPERATOR-GATED and NOT RUN. This phase is verification-refresh of a stale report, not a rebuild.
**Out of scope:** lease engine, claim mirror, DoD gate (Phase 23); new event kinds; Lane A host (Phases 31–33); production token values; opening the kill-switch-off window autonomously.
</domain>

<decisions>
## Implementation Decisions

### Verification scope (auto-accepted)
- **D24-C1: No code changes.** SC1/SC2/SC4 stand verified at 248a6572; planner emits a report-only refresh, no re-implementation. Rationale: code shipped, gaps closed.
- **D24-C2: SC3/SC5 stay human-gated.** Autonomous run never opens the kill-switch window, provisions `/etc/substrate/substrate-dispatcher.env`, restarts production, or flips `dormant:24`→`live`. Rationale: needs live Linear/Notion/Hermes quota + operator approval.
- **D24-C3: Kill switch stays on.** End state `SUBSTRATE_DISPATCH_DISABLED=1`; report asserts it. Rationale: staged default and DISP-08 close-out step.
- **D24-C4: Refresh, don't re-prove.** Re-resolve stale v1.3 paths against the v1.8 phase dir; carry forward unchanged-file evidence explicitly. Rationale: prior record ran no tests by assignment.

### Claude's Discretion
- Report wording, table layout, and pin-count notes; minor `docs/dispatcher.md` touch-ups only if a path reference rotted — no behaviour edits.
</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `packages/dispatcher/src/substrate_dispatcher/{__main__,dispatch,sessions,launcher,worktree,linear,mcp,host}.py` — loop (readopt→reap→tick, 30 s, flock), once-only `_comment_once` markers, 900 s SIGTERM→SIGKILL reap, `given_up.json` (0600) persistence.
- `infra/vps/substrate-dispatcher.service` + `docs/runbooks/dispatch-proof.md` (steps 1–8, OPERATOR-GATED) + `docs/dispatcher.md` marker table.
### Patterns
- Marker comments `substrate-dispatcher: [<marker>]` idempotent by tag over last 50 comments; retryable markers silent on event plane (`EVENT_RETRYABLE_MARKERS`).
- Dispatcher never claims: session claims with its own hermes token via `issue_get` (untrusted); dispatcher uses `substrate` bearer only.
### Integration Points
- Phase 23 mirror (`dispatch:*`→`agent:<surface>` landed-claim rule); Phase 17 `dispatch.outcome`/`dispatch.failed` rows; Lane A host `127.0.0.1:7411` for `dispatch:claude-code`.
</code_context>

<specifics>
## Specific Ideas

- Refresh target: `24-VERIFICATION.md` (2026-11-19, 3/5) in `.planning/milestones/v1.8-phases/24-substrate-dispatcher/`; source evidence lives in `.planning/milestones/v1.3-phases/24-substrate-dispatcher/` (plans 24-01..24-04, summaries, validation).
- Key diff to cite: commit 248a6572 (`MARKERS` + `decide` + `EVENT_RETRYABLE_MARKERS`, test pins in `test_dispatch.py`/`test_claude_code_route.py`).
- Human checks to name verbatim: Hermes claim/heartbeat/complete under hermes token; 30 s launch; `agent:hermes` + Notion Agent hermes; Claude Code brief ≤60 s; kill switch restored; release-cut deploy check.
</specifics>

<deferred>
## Deferred Ideas

- Live DISP-08 tail + production restart + manifest flip (operator-gated, not this run).
- Dispatched Hermes as unprivileged user (branch D-16 carry-forward).
- `dispatch:claude-code` live launch proof (Phase 33 owns the route).
- Periodic reaper unit beyond the loop's per-tick reap.
</deferred>
