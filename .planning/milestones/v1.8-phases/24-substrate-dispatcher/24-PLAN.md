# Phase 24: substrate-dispatcher - Plan

**Goal:** Refresh 24-VERIFICATION.md against commit 248a6572 as a report-only update (SC1/SC2/SC4 stand, SC3/SC5 stay human-gated), with zero behaviour edits.

**Mode:** refresh

## Scope

- MAY touch (verification-only by default): `.planning/milestones/v1.8-phases/24-substrate-dispatcher/24-VERIFICATION.md`.
- MAY touch only if a path reference rotted: `docs/dispatcher.md` wording/path touch-ups (no behaviour edits, per D24-C1).
- MUST NOT touch: `packages/dispatcher/**`, `infra/vps/substrate-dispatcher.service`, `docs/runbooks/dispatch-proof.md` steps, `/etc/substrate/substrate-dispatcher.env`, any operator-owned host state, Linear/Notion. NEVER open the kill-switch-off window autonomously; end state `SUBSTRATE_DISPATCH_DISABLED=1`.

## Steps

1. Re-resolve stale v1.3 evidence paths: confirm `.planning/milestones/v1.3-phases/24-substrate-dispatcher/` plans 24-01..24-04 + summaries + validation still exist via `ls .planning/milestones/v1.3-phases/24-substrate-dispatcher/`; record any missing file as an explicit carry-forward gap in the report (read-only; touches no files).
2. Re-inspect the once-only marker close-out at commit 248a6572 via `git show 248a6572 --stat` and `git show 248a6572 -- packages/dispatcher/src/substrate_dispatcher/dispatch.py`; confirm `MARKERS` gains `at-capacity`/`graph-busy`/`already-running`, `decide()` returns `comment` with those markers (only `gave-up` branch stays silent `skip`), all three markers are in `EVENT_RETRYABLE_MARKERS`, and `tick()` launches only on `action == "launch"` (read-only; touches no files).
3. Re-inspect the reap path in current code via `rg -n "readopt|reap|tick" packages/dispatcher/src/substrate_dispatcher/__main__.py` and `rg -n "_reap_one|_remove_exited|_drop_session|_give_up|CLAIM_TIMEOUT_SECONDS|capacity_left" packages/dispatcher/src/substrate_dispatcher/sessions.py`; confirm `run_loop` order readopt→reap→tick per tick and exited-session slot freeing for queued re-decision (read-only; touches no files).
4. Re-check the test pins without executing them: `rg -n "EXPECTED_MARKERS|already-running|at-capacity|graph-busy" packages/dispatcher/tests/test_claude_code_route.py packages/dispatcher/tests/test_dispatch.py`; confirm the four marker tests exist (`test_issue_with_running_session_posts_one_already_running_marker_and_does_not_launch`, `test_at_capacity_posts_one_queued_marker_then_launches_when_a_slot_frees`, `test_graph_busy_posts_one_queued_marker_and_does_not_launch`, second-issue `graph-busy` expectation) and `_comment_once` tag-over-last-50 semantics (read-only; touches no files).
5. Re-check docs wording for rotted references via `rg -n "at-capacity|graph-busy|already-running|at most one|248a6572|kill|DISABLED" docs/dispatcher.md docs/runbooks/dispatch-proof.md`; fix only rotted path/wording references in `docs/dispatcher.md` if found, no behaviour edits (only file besides 24-VERIFICATION.md that may change, and only stale wording).
6. Rewrite `.planning/milestones/v1.8-phases/24-substrate-dispatcher/24-VERIFICATION.md` in place: new timestamp, `status: human_needed`, `score: 3/5` (SC1/SC2/SC4 verified incl. 248a6572 carried evidence; SC3 `PRESENT_BEHAVIOR_UNVERIFIED`; SC5 `UNCERTAIN operator-gated`), re-verification block citing the 2026-11-19 record, verbatim human checks (Hermes claim/heartbeat/complete under hermes token; 30 s launch; `agent:hermes` + Notion Agent hermes; Claude Code brief ≤60 s; kill switch restored to `SUBSTRATE_DISPATCH_DISABLED=1`; release-cut deploy check), kill-switch-on end-state assertion, no-tests-run disclosure, prior full-suite `298 passed` carried as history only (this step writes 24-VERIFICATION.md; no product code).
7. Self-check the change surface at execute time: `git status --porcelain -- .planning/milestones/v1.8-phases/24-substrate-dispatcher/ docs/dispatcher.md` must show only `24-VERIFICATION.md` (plus `docs/dispatcher.md` iff step 5 found rot) and `git diff --stat` must show no `packages/` or `infra/` hunks; confirm no `TODO`/`FIXME`/`XXX`/`TBD`/stub introduced via `git diff | rg -n "TODO|FIXME|XXX|TBD"` expecting no output (read-only checks; touches no files).

## Acceptance

- Gates at execute time: steps 2–5 read-only inspections complete; step 7 `git status`/`git diff` surface check passes (only 24-VERIFICATION.md ± stale docs wording, zero product-code hunks); `verification.status` honestly `human_needed` with score 3/5 and SC3 + SC5 human_needed carry-over items named verbatim (Hermes live claim/heartbeat/complete, 30 s launch, Claude Code ≤60 s brief, kill-switch restored, release-cut check); kill switch asserted on (`SUBSTRATE_DISPATCH_DISABLED=1`); no live window opened, no operator env read, no tests claimed as run.

## AI-SPEC verdict

N/A — this phase integrates no new AI; it is a verification-refresh of a shipped dispatcher loop (SC1/SC2/SC4 stand at 248a6572, SC3/SC5 operator-gated), so no AI-SPEC.md is created.

## Research note

Re-verification must confirm: (a) v1.3 evidence paths still resolve from the v1.8 phase dir, (b) commit 248a6572 marker/`decide`/`EVENT_RETRYABLE_MARKERS` diff still matches the carried SC1 evidence, (c) reap-before-tick ordering and slot-freeing still present in current code, (d) test pins still name the full once-only marker set, (e) docs marker table/runbook steps unrotted — and must NOT run SC3 live-agent behaviour or the SC5 bounded live window.

## Patterns note

Closest analog: prior 24-VERIFICATION.md refresh pattern itself (2026-11-19 re-verification of the 00:53 record against 248a6572, carried-forward evidence for unchanged files); no new code, so no product-code pattern mapping needed.
