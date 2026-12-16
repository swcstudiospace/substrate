# Phase 116 PLAN — Learning loops and cache intelligence

## Scope

| Item | Lane | Deliverable | Flag |
|---|---|---|---|
| MF22 | 116A | Adaptive cache TTL from reuse; never serves past expiry | `SUBSTRATE_CACHE_ADAPTIVE` |
| MF23 | 116A | Recall prefetch of top-3 successors through `fabric.learn.prefetch` | `SUBSTRATE_RECALL_PREFETCH` |
| MF24 | 116B | Write admission score, off/shadow/enforce | `SUBSTRATE_MEMORY_ADMISSION` |
| MF25 | 116B | `wh_v_memory_clusters` warehouse view | none (read-only view) |
| MF26 | 116C | Utility-driven recall decay by memory class, migration 69 | `SUBSTRATE_RECALL_DECAY` |

## Steps

1. Lanes 116A, 116B, 116C built on the phase 113 tip (`0a4dd9e8`), committed as lane work.
2. Merged `origin/main` (phases 112 through 115, 113 at `4a3b9f7b`) with a merge commit, no rebase.
3. Conflicts resolved by the branch side where the branch added content, and by `main` where the branch side was empty. Two regions kept both sides: the `memory-write.ts` receipt and admission fields, and the `service.ts` import blocks. A duplicate NATS import from the merge was removed.
4. Migration digest regenerated for steps 65 through 69, and `docs/config-reference.md` regenerated.
5. `wh_v_memory_clusters` raised the warehouse view count to 31, so the coverage pin moved to 33 fetch calls.

## Verification

- `bunx tsc --noEmit`: clean.
- `bunx biome lint .`: no errors (two info-level notes in untouched files).
- Targeted suites (cache, cache-swr, cache-breaker, cache-adaptive, recall-prefetch, recall-decay, write-admission, memory-write, memory-receipts, migrate-contract, flag-registry, config, databend, databend-sync, warehouse, mcp): 674 pass before the warehouse pin fix, then the warehouse suite passes after it.
- Full suite on a fresh Postgres: run in progress at the time of writing; the expected host-specific failures are the four `systemd-analyze` checks in `scripts/sandbox-dropins.test.ts`.

## Not verified live

- Dragonfly Lua scripts for MF22 and MF23 (no live Dragonfly).
- NATS JetStream publish path for MF23 (no live broker).
- Databend DDL for `wh_v_memory_clusters` (no live Databend).
- Cross-check of MF26 decay against a live recall corpus.

## Rollback

Flags off restores phase 115 behavior exactly. Migration 69 is additive; see the rollback note in CONTEXT.md.
