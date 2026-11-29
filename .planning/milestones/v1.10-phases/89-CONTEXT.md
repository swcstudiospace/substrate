# Phase 89 CONTEXT — Session hook configuration

Date: 2026-11-29. Milestone v1.10. Worktree `/root/src/worktrees/as-gsd-v110-89`, branch `gsd/v1-10-89-hook` stacked on `gsd/v1-10-88-connector` (Phases 87, 88 complete). Depends on 87-n1 only.

## Goal (ROADMAP.md Phase 89)

Printed zcode hook configuration (Stop→turn, SessionStart→baseline, UserPromptSubmit→context) with a spike on the Stop-envelope shape (S2) and an isolated fail-open proof.

## Files (all under packages/cli/src/session/, discovered live)

`hook-config.ts` (+ test), `hook-install.ts` (+ test), `hook.ts` (+ test). Usage text owner (`command.ts` or equivalent) discovered by the n1 unit read-only first.

## Nodes (matches Linear + tree)

- **89-n1** (SPE-40859/60): `hook-config.ts` `zcode` target + usage + golden tests. Config-file block with `enabled:true` and/or plugin fragment; event mapping Stop→turn, SessionStart→baseline, UserPromptSubmit→context; strict `{"additionalContext"}` contract.
- **89-n2** (SPE-40861/62): spike S2 — capture one live hook stdin; verify `session_id`+`cwd` present or lock in the `${CLAUDE_SESSION_ID}` fallback; confirm `hook.ts`/`hook-install.ts` stay unchanged. Live leg may be blocked the way S1's was (headless aborts pre-session) — then triple-sourced static verdict (bundle code + guides + validator behavior) with Phase 90 as backstop. Never simulate.
- **89-n3** (SPE-40863/64): fail-open proof, isolated — outage-simulated dry run: exit 0, self-timeout, plain-HTTP only. Prove existing behavior first; implement minimally only if absent (then it is a behavior change to report loudly, not a silent fix).

## Invariants

- No live-host install, no production writes, no real tokens/secrets anywhere.
- `hook.ts`/`hook-install.ts` transport logic unchanged (n2 confirms; n3 proves).
- Fixture-only proofs; scratch dirs under /tmp.

## Out of scope

Connector work (88, done), E2E live proof (90), production deploy.
