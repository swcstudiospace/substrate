# Architecture decision records

One file per decision, numbered in the order it was taken. An ADR records the
context that forced a choice, the choice, what it deliberately refuses, and what
it costs — so the next person does not have to re-derive the argument from the
code.

| # | Decision | Status | Tickets |
|---|----------|--------|---------|
| [0001](0001-agent-swarm-as-sdlc-mesh-on-substrate.md) | Integrate [Agent Swarm](https://github.com/swcstudiospace/agent-swarm) as the SDLC mesh on Agent Substrate | Accepted | [SPE-5051](https://linear.app/swcstudio/issue/SPE-5051) / [SPE-5050](https://linear.app/swcstudio/issue/SPE-5050) |
| [0002](0002-anda-kip-concept-mapping.md) | Anda and KIP concept mapping for the memory nexus (concepts only, no code copied) | Accepted | v1.6 phase 60 |
| [0003](0003-memory-nexus-design.md) | Memory nexus design: record identity, verification, capsules, redaction and the limits of immutability | Accepted | v1.6 phase 60 |
| [0004](0004-store-roles.md) | Store roles: TimescaleDB coordination index, GreptimeDB authoritative ledger, DragonflyDB cache only, Hindsight derived memory, LightRAG docs graph, Solana devnet roots | Accepted | v1.6 phase 62 |
| [0005](0005-rollback-semantics.md) | Session rollback semantics: append-only, files restored locally, memory superseded, ledger and transcripts untouched | Accepted | v1.6 phases 61, 62 |
| [0006](0006-memo-only-anchoring.md) | Memo-only anchoring: memo v1 fixed, hourly roots with inclusion proofs, devnet as evidence, operator gates | Accepted | v1.6 phases 59, 62 |
| [0007](0007-checkpoint-triggers-and-sibling-hooks.md) | Checkpoint triggers and the hook proposals for the sibling repositories (proposals only, no sibling changed) | Accepted (proposals) | v1.6 phases 61, 62 |
| [0008](0008-closeout-blueprint-layered-planes-with-contract-first-cross-.md) | Closeout blueprint: layered planes with contract-first cross-repo and reconcile surfaces | Accepted | v1.8 closeout, v1.7 gaps 66-68 |
| [0009](0009-idempotency-breaker-and-lease-fencing-for-closeout-operation.md) | Idempotency, breaker and lease fencing for closeout operations | Accepted | v1.8 closeout, phases 71, 74, 78 |
| [0012](0012-demote-greptime-and-lightrag-to-standby.md) | Demote GreptimeDB and LightRAG to standby: H1/H2 verdicts, standby proofs, staged scope, observation plan | Accepted (decision recorded; topology unchanged until demote executes) | Phase 94 |
| [0014](0014-lightrag-evidence.md) | LightRAG working-state evidence for ADR 0013's keep/demote arm | Proposed | D1-D7 |
| [0021](0021-nats-jetstream-plane.md) | NATS JetStream as the durable event plane (FABRIC stream); Dragonfly stays cache and wake-up hints only; Greptime remains the single ledger writer | Accepted (decision recorded; flag off, no deploy) | Phase 112 (MF1–MF5) |
| [0022](0022-vector-stream-olap-planes.md) | Qdrant, Redpanda and ClickHouse as derived, flag-off dataplanes beside NATS and Databend; no new authoritative store | Accepted (decision recorded; flags off, no deploy) | Phase 119 (NF1–NF9) |
| [0023](0023-memory-fabric-intelligence-v118.md) | v1.18 recall on the vector plane, cognition (class tag, consolidation, hints, calibration), analytics on the stream and OLAP planes | Accepted (decision recorded; flags off, no deploy) | Phases 120–123 (NF10–NF30) |
| [0024](0024-consolidated-data-plane.md) | Consolidated data plane: one bus (NATS), one warehouse (Databend), one telemetry store (GreptimeDB), one archive (Iceberg on R2); retires Redpanda/ClickHouse/Qdrant planes; GreptimeDB stays as telemetry | Accepted (decision recorded; phased, flag-gated) | Substrate 50 Phase 0 (P-SPE-39) |
| [0025](0025-core-fsm-stays-f22-xstate-ui-only.md) | Core FSM stays F22 contracts (loops/claims/phase gates unchanged); XState is UI-only under `packages/ui/**` and removable per XFD-60; server-import and dependency ban enforced by fitness rule R4 | Accepted (narrowed by ADR 0028: the vendored continuum kernel also holds XState) | Phase 134 (SWC-676), XFD-51/XFD-58 |
| [0026](0026-iceberg-catalog-and-writer.md) | Iceberg lakehouse: R2 Data Catalog as the catalog, a small writer of our own, the ledger archive as the source; derived, never the record | Accepted (decision recorded; flags off, nothing provisioned) | Phase 130 (XFD-11–XFD-20) |
| [0027](0027-hosted-read-copies.md) | Hosted databases hold read copies, never the system of record: `cloud-tls` endpoint class, placement by residency, counter-eviction gate, SpacetimeDB no-go | Accepted (decision recorded; flags off, no account, no cloud call) | Phase 131 (XFD-21–XFD-30) |
| [0028](0028-graph-phase-continuum.md) | Graph Phase Continuum: stored loop transitions folded through the vendored estate kernel, Databend as a required record, a JetStream subject per node | Accepted (`SUBSTRATE_GPC` shadow and enforce modes; enforce rests on owner ruling FR-42, held outside this repository; deployment state not recorded here) | |
| [0029](0029-soon-stack.md) | No SOON Stack rollup: no reachable SOON test network; anchoring stays on Solana devnet, no SpacetimeDB relay | Proposed | Web3 feasibility |
| [0029](0029-document-index-replaces-lightrag.md) | A document index (pgvector and full text, TEI embeddings) in the substrate Postgres replaces LightRAG, behind `SUBSTRATE_DOCS_BACKEND=index` | Accepted (unset is `lightrag` where `LIGHTRAG_URL` is set, else `index`) | Owner request, 2026-12-24 |
| [0030](0030-spacetime-live-board.md) | SpacetimeDB holds a live board: a write-only mirror of presence and huddles, behind `SUBSTRATE_SPACETIME`; amends 0027 point 6 | Accepted (flag off) | Owner request, 2026-12-24 |
| [0031](0031-f6-f7-retirement.md) | The F6/F7 tables are retired (no writer, no reader, zero rows); F5 ordered event log stays, wired to the steering audit | Accepted | FR-06 census, 2026-12-27 |
| [0033](0033-continuum-dataplane-v2.md) | Continuum data plane v2: one authoritative writer per dataset, Timescale hypertables for append-only runtime records, a receipt for every tool call, three-level Hindsight banks, bounded context windows, statecharts in the continuum kernel | Accepted for the pilot parts; Proposed for Groth16 proofs, SpacetimeDB expansion and the lakehouse | Milestone v1.23, owner request, 2026-12-28 |
| [0034](0034-zk-ledger-proofs-on-solana.md) | Each anchored hour's root gets an SP1 zero-knowledge proof verified on Solana devnet, replacing the down EXPchain leg; supersedes 0032 | Accepted (flag off) | Owner decision, 2026-12-29 |
| [0035](0035-lightrag-graph-augmentation.md) | LightRAG returns as a knowledge graph beside the document index, not as a docs backend, behind `SUBSTRATE_DOCS_GRAPH` and `SUBSTRATE_DOCS_GRAPH_FEED`; amends 0029 | Accepted (flags off) | Owner decision, 2026-12-29 |
| [0036](0036-anonymous-live-steering.md) | An untokened agent on this host or the tailnet may use Live Session Steering as the `anonymous` surface, behind `SUBSTRATE_STEERING_ANONYMOUS`; never an operator, never through the public edge | Accepted (flag off) | Owner instruction, 2026-12-29 |
| [0037](0037-data-mesh-and-event-currents.md) | A data mesh registry and an Event Current contract: every subject, view and dataset has one owning product; consumers are pushed, and interval timers may only fall | Accepted | Owner request, 2026-12-29 |
Superseding an ADR means a new file that says so, not an edit to the old one. A
decision that was taken and then reversed is two records; the reasoning in the
first is the reason the second was needed.
