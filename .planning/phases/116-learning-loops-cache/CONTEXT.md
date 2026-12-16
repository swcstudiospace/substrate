# Phase 116 CONTEXT — v1.17 Learning loops and cache intelligence

- **Status:** Integrated on `origin/main` lineage; PR open, awaiting the Muse gate and green CI.
- **Milestone:** v1.17 — Memory fabric intelligence. This phase delivers **MF22, MF23, MF24, MF25 and MF26**.
- **Branch:** `gsd/v117-p116-learning-loops-cache`, merged with `origin/main` (phases 112 through 115 merged, 113 at `4a3b9f7b`).
- **Worktree:** `/root/src/worktrees/as-v117-p116`
- **Source of truth:** `local://V117-CATALOG.md` §"Phase 116"
- **Plan:** `.planning/phases/116-learning-loops-cache/PLAN.md`

## Goal

Make the cache adapt its lifetime to observed reuse, prefetch the likely next recall, admit only useful memory writes, expose duplicate clusters to the warehouse, and decay recall ranking by memory class. Every behavior is behind a flag that defaults off. With all flags off, recall, write, cache and warehouse output is byte-identical to the phase 115 baseline.

## Flags (all off by default)

| Flag | Lane | Values | Effect when on |
|---|---|---|---|
| `SUBSTRATE_CACHE_ADAPTIVE` | 116A (MF22) | `on \| off` | Per-entry TTL from observed reuse. Never serves past expiry. |
| `SUBSTRATE_RECALL_PREFETCH` | 116A (MF23) | `on \| off` | After a recall, publishes `fabric.learn.prefetch` for the top three likely successors. Token bucket 2/s, queue 16. |
| `SUBSTRATE_MEMORY_ADMISSION` | 116B (MF24) | `off \| shadow \| enforce` | Scores each new write (novelty x salience x trust). `shadow` records the decision in the audit event and writes as off does; `enforce` also refuses a write below the reject threshold. |
| `SUBSTRATE_RECALL_DECAY` | 116C (MF26) | `on \| off` | Memory search ranks a hit by its class's utility-driven decay, reading `recall_decay_state`. |

MF25 adds the read-only view `wh_v_memory_clusters` and needs no flag.

## Deviations and open items

- **MF22 and MF23 live paths are unverified.** The Dragonfly Lua scripts were not run against a live Dragonfly, and the NATS JetStream path was not run against a live broker. Both are covered by fakes only.
- **MF24 scoring is a heuristic.** Admit at score 0.3 or more, reject below 0.1, defer between. The decision runs after the exactly-once claim, and it rides the existing `memory.write` audit event, so there is no migration for it.
- **MF25 has no consumer.** `memoryDedupeClusters` is exported, and the warehouse view is registered beside `wh_v_contradictions`. Live Databend DDL for the view is not verified.
- **MF26 uses one shared half-life (30 days).** Per-kind half-lives would conflict with the catalog's acceptance that orders the classes across each other. This is an owner question, not settled here.
- **MF26 derived-hit verdicts do not join `memory_entries`.** `withRecallId` keys by the Hindsight id, so a verdict on a derived hit adds nothing to kind utility. Recorded as a limit.
- **MF26 storage is a plain table**, not a TimescaleDB continuous aggregate (ADR 0004), so migration 69 `recall_decay_state` is an ordinary expand step.

## Rollback

Migration 69 `recall_decay_state` is additive (`create table if not exists`), expand-only, and unconditional. Its rows are written only while `SUBSTRATE_RECALL_DECAY` is on. A deployment that never turns the flag on has an empty table, and dropping the table is safe because nothing reads it while the flag is off.
