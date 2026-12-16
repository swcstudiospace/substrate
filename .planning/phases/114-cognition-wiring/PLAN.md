# Phase 114 plan

Two lanes, one worktree (`gsd/v117-p114-cognition-wiring`, based on origin/main 70d060f3).

- 114A: MF12 sleep scheduler and scope recording (`anda-sleep.ts`), MF13 brief section (`brief.ts`, golden `fixtures/brief-golden-flag-off.txt`), and the phase-114a service markers.
- 114B: MF14 doc formation consumer (`anda-docs.ts`), MF15 attention merge (`anda-attention.ts`), MF16 lane outcome observations (`anda-playbook.ts`), and the phase-114b service markers.

Verification: typecheck, biome, targeted tests per lane, then `bun run verify` once on a clean Postgres after integration. No migration steps, so the digest fixture is unchanged in this phase.
