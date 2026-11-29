# Phase 87 SUMMARY — Surface registration and vocabulary gate: complete

Branch `gsd/v1-10-87-surface-registration` (worktree `/root/src/worktrees/as-gsd-v110-87`, from main `bb17b3f3`). Commit `6a18c13` (9 files, +58/-20).

## What shipped (all 5 success criteria met)

1. `SURFACES` carries `"zcode"` after `"rivet-agentos"`, `substrate` last (43 surfaces; single-line diff).
2. Lockstep in one diff, gates green: `vocabulary-lock.test.ts` literal, `scripts/phase-close-check.ts` (`REVIEWED_SURFACE_ADDITIONS` with zcode first, `diffSurfaces` splices after the `rivet-agentos` anchor with append fallback for anchor-less fixtures) + tests (accept/reject positions), `docs/event-vocabulary.md` record.
3. CLI probe: `PLUGIN_SURFACES` + `PATHS` zcode row (workspace limitation documented, `hook` unset→`unknown`); `PROBED` map + hook-unknown assertion. Scratch `plugins --json` with clean env: `surface_in_registry: true, token_present: false, mcp_entry: absent, hook_present: unknown` — exactly the truthful pre-connector state.
4. Protected files byte-identical: `token.ts`, `config.ts`, `admission.ts`, `memory-policy.ts`, `flag-registry.ts`, `mcp.ts`, `herdr-map.ts`, `hook*.ts`, `transcript-port.ts` (absent from diff).
5. `bun run check:phase-close` passes (4 lock files green; `SURFACES equals baseline plus reviewed additions plus substrate at 43`).

## Ripple caught in verification

`authority.test.ts` swarm-block anchor (`slice(11)`) + `.env.example` token-completeness failed after insertion — fixed in the same commit (anchor →12, blank `SUBSTRATE_TOKEN_ZCODE=` after `SUBSTRATE_TOKEN_PI=`). No existing test pinned the old outcome beyond the anchor.

## Verification

- `tsc --noEmit`: clean. Touched suites 255/255 (vocab, phase-close, event-sources, plugins, authority). Phase-close gate green.
- Units: P87UnitA (n1), P87UnitB (n2), P87Fixup (lockstep). One incident: Unit A briefly edited the primary checkout's `types.ts` (wrong cwd) — repaired, primary verified clean.

## Tracking

Linear 87-n1 SPE-40842 (steps SPE-40843–45), 87-n2 SPE-40846 (steps SPE-40847–48). Notion mirror rows present. Next: Phase 88 (spike-gated connector) — separate kickoff.
