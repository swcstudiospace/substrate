# Phase 89 VERIFICATION — Session hook configuration

Date: 2026-11-29. Branch `gsd/v1-10-89-hook` (stacked on 88), commit `d7890d39` (5 files, +218/-20). Worktree `/root/src/worktrees/as-gsd-v110-89`.

## Spike S2 verdict: FALLBACK-LOCKED, live-proven (evidence on SPE-40861)

Real-binary probes via `session hook turn`: empty stdin + `--session` flag → checkpoint created, transcript ref not recorded, exit 0; unknown zcode-shaped envelope → tolerated, flag wins, exit 0. Constraint relayed to n1 mid-flight and pinned: every printed zcode line carries `--session "${CLAUDE_SESSION_ID}"`. Zcode-fired stdin capture blocked (same headless-abort class); Phase 90 backstop recorded. `hook.ts`/`hook-install.ts` need no changes (exact lines in spike delivery). Side effect: 2 namespaced probe checkpoints on the loopback collector (clearly labeled test residue).

## Criterion-by-criterion evidence

1. **Printed config**: `zcode` target in `hook-config.ts` — Stop→turn (bare tokenizable), SessionStart→baseline + surface, UserPromptSubmit→context (shell:true where needed), timeout 15, all lines carry `--session`.
2. **S2 envelope**: fallback locks in deterministically (see verdict); no transport changes.
3. **Fail-open**: 6 pins in `hook.test.ts` (server down exits, hung lookups self-terminate at the hook budget, plain-HTTP only) — runtime already failed open; test-only, no behavior change.

## Strict contract proof

`{"additionalContext"}` via POSIX awk one-liner (escapes `\`, `"`, newlines; empty digest prints nothing, exit 0). A `sed` join was rejected after proving it emits raw text on single-line digests; awk verified with JSON.parse round-trips (multi-line, single-line, quotes, backslashes). Goldens pin the full zcode block (deterministic `JSON.stringify`, `enabled:true`, event keys, shell flags, timeout, `--session`).

## Verification

- `tsc --noEmit`: clean (after a 2-line test-type fix-up, NonNullable convention).
- Union 323/323 across 9 suites (89 files + 87/88 regression: plugins, token, authority, zcode projector, rehearsal-env, docs-lint).
- No live host install, no production writes, no real tokens.
