# Phase 88 VERIFICATION — Connector + token provisioning (Branch B)

Date: 2026-11-29. Branch `gsd/v1-10-88-connector` (stacked on 87), commit `d675edbc` (9 files, +711/-3). Worktree `/root/src/worktrees/as-gsd-v110-88`.

## Spike S1 verdict: FAIL → Branch B (evidence on SPE-40851)

Static triple-source: zcode 4.0.0 loader expands only `ZCODE_*` from process env (all other names pass through literally); vendor `diagnosing-mcp` pitfall 3; live `plugins validate` demonstrated the machinery (`plugin_variable_missing` for unset `ZCODE_*`). Live end-to-end leg blocked (headless aborts pre-session, missing provider config); Phase 90 backstop recorded. Plugin route deleted from plan.

## Criterion-by-criterion evidence

1. **Token provisioning rehearsed**: `resolveBearer("zcode")` env→file→tokens-dir order proven; duplicate-across-surfaces refused; operator steps captured as text. Tests-only change (resolvers already generic). Fixture values only; never touched `/etc/substrate/tokens` or live paths.
2. **Spike verdict recorded with evidence** (see above; branch selected before any connector code).
3. **Branch B built**: `packages/projector/src/zcode.ts` (216 lines, cursor-mcp precedent) — user-scope merge, strict-schema keys, unknown keys preserved, `0600` (+`0600` backup, `0700` dirs), idempotent/no-op-on-identical/refuse-on-differing/instruct-to-remove, symlink/non-object/workspace-shape refusals, `--remove` scoped, `--print-desired` contract. No token literals in code.
4. **Projector safety**: covered by (3) + round-trip proof below.
5. **Docs + rehearsal**: `docs/zcode-surface.md` (split, branch, spike record, rotation) + pointer; rehearsal env provisions zcode scratch token (harness unchanged, generic).

## Verification

- `tsc --noEmit`: clean. Touched suites green (zcode 8/8, plugins 11/11 incl. all phase-87 assertions, token, authority, rehearsal-env, docs-lint).
- Projector `--check`→apply→`--check` round-trip on fixtures green; secret scan clean (only `test-token-*` fakes + `<literal>` placeholders).
- No live host install, no production writes, no real tokens.

## Gaps carried (not failures)

Live install is operator-executed in Phase 90 (per plan). No `SUBSTRATE_TOKEN_ZCODE` exists in operator env (expected — Phase 88 scope ends at rehearsal).
