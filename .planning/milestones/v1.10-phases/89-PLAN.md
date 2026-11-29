# Phase 89 PLAN — three parallel units, file-disjoint

Context: `89-CONTEXT.md`. Worktree `/root/src/worktrees/as-gsd-v110-89` (stacked on 88 branch). Edit only; skip ALL gates/formatters/tests for final verdict (orchestrator verifies). Do not commit. No merges.

## Unit n1 — printed hook config (89-n1, SPE-40859)

- Extend ONLY: `packages/cli/src/session/hook-config.ts` + its co-located test, and the usage-text owner file (`command.ts` or equivalent — discover by grep for the hook usage strings, read-only first) + its co-located test. Do NOT touch `hook.ts`, `hook-install.ts`, or their tests.
- Change: `zcode` target in the printed config (config-file block with `enabled:true` and/or plugin fragment); event mapping Stop→turn, SessionStart→baseline, UserPromptSubmit→context; strict `{"additionalContext"}` contract; usage text + golden tests pinning the block.
- Verify: `bun test` on touched suites, all passing.

## Unit n2 — spike S2 envelope (89-n2, SPE-40861)

- NO source edits. Read-only recon first: hook stdin envelope schema (hook.ts input parsing), the `${CLAUDE_SESSION_ID}` fallback path, zcode hooks.json event shapes (seven events per S1 recon).
- Live attempt: capture one real hook stdin (installed hook for any surface on this host, or a fired hook via existing tooling). Verify `session_id`+`cwd` present, else confirm the fallback locks in deterministically.
- Output (required): verdict (envelope carries session_id+cwd / fallback-locked / BLOCKED with exact obstacle) + exact commands + observed evidence. If live capture is impossible, give the triple-sourced static verdict (bundle code + guides + validator behavior) and mark it STATIC with Phase 90 as backstop — never simulate.
- Confirm `hook.ts`/`hook-install.ts` need no changes for the zcode envelope; report the exact lines that prove it.

## Unit n3 — fail-open proof (89-n3, SPE-40863)

- Extend ONLY: the hook runtime's co-located test file (prove existing fail-open behavior: exit 0 on outage, self-timeout, plain-HTTP only) via outage-simulated dry runs on fixtures. Do NOT touch `hook-config.ts`, usage files, or install files.
- If and only if the runtime does NOT already fail open: implement the minimal fail-open path in the runtime (never in config/install), report it as a behavior change, and pin it with tests.
- Verify: `bun test` on touched suites, all passing.

## Shared non-goals

No live-host install, no production writes, no real tokens, no new files unless justified in output (path + why inline was impossible). No commits. No lint/format runs.
