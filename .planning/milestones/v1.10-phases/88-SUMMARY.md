# Phase 88 SUMMARY — Connector + token provisioning: complete (Branch B)

Branch `gsd/v1-10-88-connector` (worktree `/root/src/worktrees/as-gsd-v110-88`, stacked on 87 branch). Commit `d675edb` (9 files, +711/-3).

## Spike S1 verdict: FAIL → Branch B (recorded on SPE-40851)

Static triple-source evidence: zcode 4.0.0 loader expands only `ZCODE_*` from process env, all other names pass through literally; vendor `diagnosing-mcp` pitfall 3 confirms; live `plugins validate` demonstrated the machinery. Live end-to-end leg blocked (headless aborts in agent bootstrap — missing provider config, out of scope); Phase 90 live session is the backstop. Plugin route deleted from plan.

## What shipped (Branch B only)

- **n1 token rehearsal** (tests only — resolvers already generic): `resolveBearer("zcode")` env→file→tokens-dir order, duplicate-across-surfaces refused, operator steps documented as text. Fixture-only, no live paths touched.
- **n3 connector**: `packages/projector/src/zcode.ts` (216 lines, cursor-mcp precedent) — user-scope merge, strict-schema keys, unknown keys preserved, 0600, full safety rules, `--print-desired` installer contract, `--remove` scoped. Probe semantics in `plugins.ts` (narrow): user-scope primary, agents-fallback-only, wrong-shape honest.
- **n4 docs**: `docs/zcode-surface.md` (token split, Branch B, spike record, rotation) + `swarm-workspace.md` pointer; rehearsal env provisions zcode token (harness unchanged, generic).

## Verification

- `tsc --noEmit`: clean. Union suites 165/165 (zcode, plugins, token, authority, rehearsal-env, vocab-lock, phase-close, docs-lint).
- Projector `--check`→apply→`--check` round-trip on fixtures green; secret scan clean (only `test-token-*` fakes + `<literal>` placeholders).
- Units: P88Spike (verdict), P88UnitN1 (n1), P88UnitN3 (n3), P88UnitN4 (n4). No incidents.

## Tracking

Linear 88-n1 SPE-40849 (+SPE-40850), 88-n2 SPE-40851 (+SPE-40852, verdict comment posted), 88-n3 SPE-40853 (+SPE-40854–56), 88-n4 SPE-40857 (+SPE-40858). Notion mirror rows present. Next: Phase 89 (hook config + S2 + fail-open proof) — separate kickoff.
