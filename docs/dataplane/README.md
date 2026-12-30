# Continuum data plane v2

Design for milestone v1.23. The decision record is [ADR 0033](../adr/0033-continuum-dataplane-v2.md).

This is a design, not a description of a running system; the phase 165 and 166 feature catalogues are implemented (behind `SUBSTRATE_DATAPLANE`, default off). Its pilot code lands in substrate #652, swcstudiospace/ultrathink#696 and swcstudiospace/swarm#268. "Live", "dark" and "retired" come from code and repository records; no host was checked while writing these pages. Anything marked **Design** or **Proposed** is not built.

| Page | Contents |
|---|---|
| [planes.md](planes.md) | Every resource: role, authority, writer, readers, degradation, status |
| [types.md](types.md) | Envelope, identifiers, receipts, banks, context items, actor snapshots, Delta types |
| [memory-hierarchy.md](memory-hierarchy.md) | The 27 `ct2` banks, edges, routing and recall |
| [ledger-proofs.md](ledger-proofs.md) | Receipts, hash chain, anchoring, inclusion proofs, the proposed ZK leg |
| [statecharts-actors.md](statecharts-actors.md) | XState charts, actors, snapshots, shadow and conformance |
| [live-state-analytics.md](live-state-analytics.md) | Context windows, SpacetimeDB, telemetry, lakehouse, dashboards |

## Finding a feature

The served features are too many to list to an agent. `dataplane_describe` takes `search`, a few plain words about the job, and answers the best matches (8, or `limit` up to 25) with their actions and queries; `surface` narrows it. Then `feature` gives one match's states, roles and input schemas. Each match says what the caller's role may call (`you_can`), a feature the caller can neither drive nor read ranks lower, and a catalogue entry's `when` phrases are matched as intents. The ranking is lexical and deterministic (`engine/search.ts`): no model, store or network. The MCP server's `instructions` tell a non-guest surface to search before building its own tracker, with the calls for the common moments (`dataplaneInstructions` in `engine/tools.ts`). Only features this process serves are offered. While `SUBSTRATE_DATAPLANE` is on, every non-guest surface's brief carries one `data-plane:` line saying how to search.

## Rules

1. One authoritative writer per dataset. Every other copy is derived and rebuildable.
2. Append-only histories may be hypertables; current-state tables with compare-and-swap or uniqueness stay plain.
3. Every flag defaults off, and off means unchanged behaviour.
4. A derived write never blocks or fails a request. Queues are bounded and count drops.
5. Redact before content leaves the authoritative store.

## Tool-call flow

```mermaid
flowchart TD
  H[Harness hook or member] -->|digests, key names, bounded summary| V[Server: parse capture, stamp identity]
  V --> E["Ledger event tool.call / tool.receipt (GreptimeDB, per-session hash chain)"]
  E --> R[(Receipt hypertable, TimescaleDB)]
  E --> Q{{Bounded queue, drops counted}}
  Q --> B1[Hindsight member leaf bank]
  Q --> B2[Hindsight tools bank]
  E --> M[Hourly Merkle root]
  M --> S[Solana devnet memo]
  M -. optional .-> X[EVM leg memo]
  S --> P[Per-call inclusion proof]
```

The ledger event is the record. The receipt row and the banks are written after it and may lag or miss.

## Phases

| Phase | Scope |
|---|---|
| 156 | Data contracts and capture spine |
| 157 | Hindsight three-level memory banks |
| 158 | Harness and member tool-call capture |
| 159 | Dual-chain anchoring and proofs |
| 160 | Agent context windows |
| 161 | Hypertables, JetStream and telemetry |
| 162 | Statecharts and actors |
| 163 | SpacetimeDB live state |
| 164 | Lakehouse, analytics and tracing |
| 165 | Catalogue delivery waves |
| 166 | Substrate subsystem enhancements |

## Phase 166 surfaces

| Surface | Ids | Features | Covers |
|---|---|---|---|
| loops | CF-LOOPS-01 to 17 | 17 | health policy, halt advice, budgets and claim holds, incremental folds and checkpoints, transition integrity, FSM conformance, outcome write-back |
| planning | CF-PLANNING-01 to 17 | 17 | co-edit conflict holds and merges, step checkpoints, programme and subgraph graphs, blockers, verdicts, landing receipts, the phase continuum |
| corpus | CF-CORPUS-01 to 17 | 17 | drift findings, delete debt, refused documents, secret rescans, documentation gaps, sync watches, durable refresh jobs, embedding migration |
| recall | CF-RECALL-01 to 17 | 17 | served-set verdicts, golden questions, source-mix trials, warm snapshots, plane lag and embedding parity, memory reverification, Nexus attestation |
| sessions | CF-SESSIONS-01 to 17 | 17 | shadow grants, presence and file contention, context window pins and rehydration, briefing receipts and deltas, checkpoint retention, memory capsules |
| skills | CF-SKILLS-01 to 17 | 17 | proposal arbitration and repair, duplicate and reference checks, rollout and withdrawal, mining coverage, lending, lessons |
| collectors | CF-COLLECTORS-01 to 17 | 17 | refused event redrive, rescans and checkpoints, source ownership, session identity, transcript custody, capture drift |
| planes | CF-PLANES-01 to 17 | 17 | failure episodes, plane suspension, reconcile and repair, chain verification, retention, restore rehearsal, signer funding, read copy freshness |
| insights | CF-INSIGHTS-01 to 16 | 16 | stored snapshots and findings, threshold watches, digests and subscriptions, calibration, objective ownership and attainment |
| identity | CF-IDENTITY-01 to 16 | 16 | call attribution, revocation and rotation, lockout, elevation, write grants and guest shares, tenant allowances, redaction rules, unaudited calls |
| governance | CF-GOVERNANCE-01 to 16 | 16 | court follow-through and appeals, gate precedent, blocking questions, board close-out, handoffs, completion approvals, artefact retention, agent cards |
| operations | CF-OPERATIONS-01 to 16 | 16 | deploy journal, gate receipts, rollback safety, bake watch, freeze and maintenance, alerts and incidents, job freshness, backup proof, disk reclaim |
