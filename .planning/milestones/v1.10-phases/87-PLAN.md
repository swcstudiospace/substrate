# Phase 87 PLAN — execution units

Context: `87-CONTEXT.md`. Worktree `/root/src/worktrees/as-gsd-v110-87` (branch `gsd/v1-10-87-surface-registration`, from main). Edit only; skip ALL gates/formatters/tests for final verdict (orchestrator verifies). No commits. No merges.

## Unit A — n1 registry + vocabulary gate (87-n1, SPE-40842)

- Extend ONLY: `packages/mcp-server/src/types.ts` (SURFACES), the vocabulary-lock test (`vocabulary-lock.test.ts` wherever it lives — discover by glob, read-only first), `scripts/phase-close-check.ts` + its test, `docs/event-vocabulary.md`. Discover exact paths by glob; do NOT edit any other file, especially nothing under `packages/cli/src`.
- Change: insert `"zcode"` in SURFACES after `"rivet-agentos"`, `substrate` last; update the lockstep literal + `REVIEWED_SURFACE_ADDITIONS`/`diffSurfaces` + reviewed-addition record in the same diff.
- Acceptance: vocabulary/admission/probe suites green for the touched files; `token.ts`, `config.ts`, `admission.ts`, `memory-policy.ts`, `flag-registry.ts`, `mcp.ts`, `herdr-map.ts`, `hook*.ts` byte-identical (prove with `git diff --name-only`).
- Verify: `bun test` on touched suites, all passing.

## Unit B — n2 CLI probe (87-n2, SPE-40846)

- Extend ONLY: the CLI surface registry/probe files (`PLUGIN_SURFACES`, `PATHS` — discover exact paths by glob under `packages/cli/src`) + `plugins.test.ts` (+ its fixtures if co-located and required). Do NOT edit anything under `packages/mcp-server/src`, `scripts/`, or `docs/`.
- Change: `PLUGIN_SURFACES` gains `"zcode"`; `PATHS` gains `{ mcp: ".zcode/cli/config.json", marker: "substrate" }` with the workspace-scope limitation documented; `hook` left `unknown`; `plugins.test.ts` PROBED map gains the zcode row.
- Acceptance: probe unit tests green; golden/usage text updated iff the probe prints the new row.
- Verify: `bun test` on touched suites, all passing.

## Shared non-goals

No token provisioning, no connector, no hook wiring, no live system, no new files unless justified in output (path + why inline was impossible). No commits. No lint/format runs.
