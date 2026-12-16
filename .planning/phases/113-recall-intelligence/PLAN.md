# Phase 113 plan

Three lanes, one worktree (`gsd/v117-p113-recall-intelligence`, based on origin/main 70d060f3).

- 113A: MF6 feedback (`recall-feedback.ts`), MF8 bandit (`recall-bandit.ts`), migrations 67 and 68, the `memory_feedback` tool (fail-closed audit), and the service seam for the cache.
- 113B: MF7 intent router (`brief-recall-intent.ts`, fixture `fixtures/recall-intents.json`), MF10 causal chains (`brief-causal.ts`), and the fan-out hooks behind their flags.
- 113C: MF9 reflect consolidation (`memory-reflect.ts`), MF11 contradictions (`memory-contradiction.ts`), and `wh_v_contradictions` in the three view registries.

Verification: typecheck, biome, targeted tests per lane, then `bun run verify` once on a clean Postgres after integration. Digest fixture regenerated for steps 67 and 68 after phase 115 lands (step 66).
