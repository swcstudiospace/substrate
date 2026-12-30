# ADR 0033: Continuum data plane v2

- **Status:** Accepted for the pilot parts (decisions 1, 2 and 4 to 8, and the fail-open rule in decision 10). **Proposed** for the Groth16 proof leg (decision 3), any SpacetimeDB expansion (decision 9) and the lakehouse (decision 10, Iceberg part)
- **Date:** 2026-12-28
- **Deciders:** Owner request: ground-up data plane, data typing and memory redesign of the Continuum Toolkit (Ultrathink, Substrate, Swarm, Realm, Core)
- **Milestone:** v1.23 "Continuum data plane v2", phases 156 to 165. Pilots, not the whole feature catalogue
- **Amends:** ADR 0024, ADR 0025, ADR 0028
- **Keeps:** ADR 0029 (document index), ADR 0029 (SOON stack, still Proposed), ADR 0032
- **Design:** [`docs/dataplane/`](../dataplane/README.md)

"Accepted" records the decision. It does not say a part is built, enabled or deployed; the status of each resource is in [planes.md](../dataplane/planes.md).

## Context

- The index database holds no hypertable (`.planning/audit/codebase-resource-inventory.md:32`, `docs/data-planes.md`). The `create_hypertable` calls in `timescale-ledger.ts` and `loop-clock.ts` run on no production path.
- Tool-call capture is partial: emitters exist for Muse, Cursor (no tool name), Grok and the desktop driver only (`packages/projector/src/muse.ts`, `cursor.ts`, `packages/collectors/src/grok-map.ts`, `desktop/driver.ts`). The MCP audit chain is separate from the ledger and is not anchored on a chain.
- Most governed memory writes never reach Hindsight: the forward refuses a request without `source_event` (`memory-retain.ts`, refusal `retain.unsourced`).
- The bank topology exists (`memory-banks.ts`, migration 71) and runs in `shadow`; the last recorded read-back showed an empty registry.
- The same phase lifecycle is implemented five times across three repositories, and most other lifecycles are flat tables or hand-written switches.

## Decision

1. **One authoritative writer per dataset.** Existing owners stay: GreptimeDB for the event ledger and anchors; Postgres/TimescaleDB for index, coordination and governance; Hindsight and Anda for memory; Delta for thread bodies. New append-only runtime records (tool receipts, actor transitions) are TimescaleDB hypertables. Current-state tables that rely on compare-and-swap or uniqueness (`graph_*`, `memory_*`, leases, HITL questions) stay plain tables, because a hypertable unique index must include the time column, which breaks lease and idempotency keys. "All logic in hypertables" means append-only histories.
2. **Every tool call becomes a ledger event:** kind `tool.call`, `payload.action` `tool.receipt`. It joins the per-session hash chain and is covered by the hourly Merkle root anchored to Solana devnet and, when enabled and reachable, the EVM leg (EXPchain testnet). There is no transaction per call; each call has an inclusion proof.
3. **Zero knowledge (Proposed, owner HITL).** The Expander leg stays parked (ADR 0032). The proposal to spike is Groth16 over BN254 with Poseidon batch commitments, verifiable on Solana (`alt_bn128` syscalls) and on EVM (pairing precompile), with no AVX2 requirement. The offline spike has been run ([results](../dataplane/ledger-proofs.md#offline-spike-results)): 505,640 constraints for up to 1024 leaves; proving took 124 to 221 s and 2.7 to 2.8 GB on 8 cores of a loaded host without AVX2, over the server's 120 s command limit; verification costs 91,434 compute units on Solana and 215,856 gas on an EVM; wrong roots are rejected. The proof does not show that the Poseidon and SHA-256 roots cover the same leaves. No verifier is deployed and nothing is claimed about any recorded hour; the decision stays Proposed.
4. **Memory banks, generation `ct2`, three levels.** Names are `<HINDSIGHT_BANK_PREFIX>topic-ct2-<key>`, the existing topic-bank kind, with no schema change: one top bank `continuum`, five area banks and twenty-one leaf banks, 27 in all. Governed memory entries are also retained into their leaf's area bank and `continuum`. Edges are kind `informs`. Legacy banks are untouched and nothing is deleted.
5. **Deterministic routing** of receipts, accepted memory writes and selected events into leaf banks. A retain carries a `source_event` and a deterministic document id. See [memory-hierarchy.md](../dataplane/memory-hierarchy.md).
6. **Flags default off; off means unchanged behaviour.** A derived write never blocks or fails a request. Queues are bounded and count what they drop. Content is redacted before it leaves the authoritative store.
7. **Context windows** are DragonflyDB streams per (surface, session), bounded by approximate length and TTL, assembled under a token budget with priority pinned, then steering, then recall, then recent output.
8. **Statecharts** use XState 5.33.5, already a dependency of the continuum kernel, claude-ultrathink and agent-swarm: hierarchical and parallel charts, actors and persisted snapshots. Conformance and shadow come first; existing tables stay the authority until equivalence is proven. In this repository XState is allowed only in `packages/continuum-kernel`.
9. **SpacetimeDB (Proposed expansion)** holds live collaborative state (presence, huddle, steering, dispatch) through reducers, and exports durable facts to TimescaleDB through an outbox. Publishing a module is the owner’s step. Until accepted, ADR 0030 stands: a write-only mirror.
10. **Observability and analytics are derived and fail open:** OTLP into GreptimeDB, Langfuse for model traces, Databend over Iceberg (Proposed), Superset read-only.

## What this amends

| ADR | Before | After |
|---|---|---|
| 0024 | Four roles, one implementation each; no role for runtime histories | Adds TimescaleDB hypertables for new append-only runtime records, and Hindsight banks fed by routed events. The bus, warehouse, telemetry and archive choices stand |
| 0025 | Server state stays F22 contracts; XState is UI-only | XState may model more server lifecycles inside the continuum kernel, in shadow. F22 contracts and the existing tables keep deciding until equivalence is proven |
| 0028 | The vendored phase machine is the only statechart | The kernel may hold further statecharts (task, run, planning session, dispatch). The fold of stored transitions for phase nodes is unchanged |

## What stays

- ADR 0029 (document index): LightRAG stays retired.
- ADR 0029 (SOON stack, Proposed): do not build on SOON. Nothing in this milestone writes to it.
- ADR 0032: zkBridge and Expander stay parked; EXPchain anchoring carries no zero-knowledge claim.

## Refused

- Converting the graph, memory, lease or HITL tables to hypertables.
- One chain transaction per tool call.
- Storing tool arguments or results in receipts: digests and argument key names only.
- Deleting or rewriting legacy Hindsight banks.
- A second statechart library, or XState outside the kernel in this repository.

## Consequences

- More ledger events: one per tool call from each instrumented harness. Capture stays client-side, so a skipped hook leaves no trace; a receipt proves what was reported, not that every call was reported.
- A call is anchored only after its hour closes and the anchor job runs.
- Recall reads neighbour banks only under `HINDSIGHT_BANK_TOPOLOGY=enforce`, at most four per recall.
- Two stores hold facts about one call (ledger event, hypertable row). The ledger event is the evidence; the row names it by `event_id` and `event_hash`.
- Rollback is turning flags off. Hypertables and banks that were created remain.
