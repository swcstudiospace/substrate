# Phase 87 VERIFICATION — Surface registration and vocabulary gate

Date: 2026-11-29. Branch `gsd/v1-10-87-surface-registration`, commit `6a18c13` (9 files, +58/-20). Worktree `/root/src/worktrees/as-gsd-v110-87`.

## Criterion-by-criterion evidence

1. **SURFACES position**: diff shows single-line insert `"zcode"` after `"rivet-agentos"`, `substrate` last; count 43 (12 original + 30 swarm + substrate). Verified by `git diff` + phase-close output.
2. **Lockstep, one diff**: `types.ts` + `vocabulary-lock.test.ts` + `scripts/phase-close-check.ts` (+test, `REVIEWED_SURFACE_ADDITIONS`/`diffSurfaces` with rivet-agentos anchor + anchor-less fallback) + `docs/event-vocabulary.md`.
3. **CLI probe + scratch truth**: `plugins.test.ts` 7/7; scratch `plugins --json` with clean env returned `surface_in_registry:true, token_present:false, mcp_entry:absent, hook_present:unknown` — exactly the specified pre-connector state. (With operator env present, `token_present:true` via env fallback — correct behavior, noted.)
4. **Untouched registries**: `token.ts`, `config.ts`, `admission.ts`, `memory-policy.ts`, `flag-registry.ts`, `mcp.ts`, `herdr-map.ts`, `hook*.ts`, `transcript-port.ts` byte-identical (absent from diff).
5. **Gates**: `bun run check:phase-close` PASS — 4 lock files green, `SURFACES equals baseline plus reviewed additions plus substrate at 43`.

## Ripple found in verification (fixed same commit)

`authority.test.ts` swarm-block anchor `slice(11)` → 12; `.env.example` gained `SUBSTRATE_TOKEN_ZCODE=`. No existing test pinned the old outcome beyond the anchor.

## Suites

`tsc --noEmit` clean. 255/255 across vocabulary-lock, phase-close-check, event-sources, plugins, authority (87 worktree + stacked children re-verified: 165/165 in phase 88 union, 323/323 in phase 89 union).

## Incidents

Unit A briefly edited the primary checkout's `types.ts` (wrong cwd) — repaired and verified clean the same run. No live system, no tokens.
