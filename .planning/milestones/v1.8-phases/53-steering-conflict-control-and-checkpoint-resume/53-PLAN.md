# Phase 53: Steering, Conflict Control and Checkpoint/Resume - Plan

Goal: Refresh verification that steering directives, conflict control, watcher gaps, and checkpoint/resume hold their safety invariants.

Mode: refresh

Scope: Only `.planning/milestones/v1.8-phases/53-steering-conflict-control-and-checkpoint-resume/53-VERIFICATION.md` plus stale path/wording fixes in that dir; NO product code (no changes to `packages/mcp-server/src/planning/*`).

Steps:
1. Confirm steering audit-before-effect still holds in `steering.ts` — check: `rg -n "audit\(entry\)|acceptQueued|records\.set|STEERING_AUDIT_ATTEMPTS|audit-unavailable" packages/mcp-server/src/planning/steering.ts | head -30`.
2. Confirm same-id conflicts emit open events without auto-resolve — check: `rg -n "detectConflicts|status: \"open\"|Nothing is auto-resolved" packages/mcp-server/src/planning/conflicts.ts | head -20`.
3. Confirm watcher gaps mark the view unknown until full rescan — check: `rg -n "nextGap|unknownReport|completeReport|scan-truncated|scan-unlisted" packages/mcp-server/src/planning/report.ts packages/mcp-server/src/planning/observer.ts | head -30`.
4. Confirm plan-step restart yields exactly one completion record — check: `rg -n "completionKey|recordCompletion|putIfAbsent|replaceFile" packages/mcp-server/src/planning/checkpoint.ts packages/mcp-server/src/planning/checkpoint-store.ts | head -30`.
5. At execute time, run steering audit selection — command: `cd packages/mcp-server && bun test src/planning/steering.test.ts -t "audit"`.
6. At execute time, run checkpoint selections — command: `cd packages/mcp-server && bun test src/planning/checkpoint-store.test.ts src/planning/checkpoint.test.ts`.
7. At execute time, run conflict and watcher-gap selections — command: `cd packages/mcp-server && bun test src/planning/conflicts.test.ts src/planning/observer.test.ts -t "conflict|watcher gap|truncated scan|complete scan clears|failed scan"`.
8. Refresh stale refs in `53-VERIFICATION.md` only (`357d6b15` pin, line numbers, phase-dir discrepancy note) and set honest `verification.status`, carrying operator-gated residuals (migration 33 opt-in, live delivery, real kill-and-restart) forward as residuals, not gaps.

Acceptance: All three targeted `bun test` selections pass (prior: 6 + 18 + 50 pass, 0 fail); no tsc/Biome/full-suite gates required (out of scope per phase pattern); `verification.status` stays `passed` with `human_needed: none` for the four criteria, operator-gated residuals carried over.

AI-SPEC verdict: N/A — no new AI integration; pure verification refresh of shipped steering/conflict/checkpoint logic, so no AI-SPEC.md is created.

Research note: Re-verification must confirm queued→acknowledged→audited ordering with hold-on-audit-failure, open-only conflict events, gap→unknown-until-rescan, and single-completion-record restart keyed by phase id + step + file hash.

Patterns note: No new code; closest analog is the archived v1.5 design record (`.planning/milestones/v1.5-phases/53-steering-conflict-control/`) and the 2026-11-18 four-criterion targeted-test refresh pattern.
