# Resources

Paths are relative to the repository root; `mcp/` is `packages/mcp-server/src/`. Status is taken from code at base `04655e66` and from repository records (host read-backs dated 2026-11-26 to 2026-12-21, `docs/data-planes.md`, the 2026-12-28 store inventory). No host was checked for this page. **Correction pass 2026-12-31 (Substrate Leverage W3, ADR 0033 decisions 4-6 slice): the Hindsight row below was re-verified against the live host (bank list and server env read 2026-12-31); other rows are unchanged.**

- **Live:** a repository record says it runs.
- **Dark:** code exists, the flag is off or nothing is deployed.
- **Retired:** removed by ruling; code may still ship.
- **Unverified:** code exists and no record settles whether it runs.

"Authority" owns the record. "Derived" can be rebuilt from an authority.

## Stores

| Resource | Role and class | Writer → readers | Degradation | Status and evidence |
|---|---|---|---|---|
| GreptimeDB | Authority: event ledger and anchors; telemetry store (ADR 0024) | substrate server → verify, queries, warehouse sync | Appends fail; no second ledger writer | Live. `mcp/greptime.ts`, `mcp/service.ts`; `GREPTIME_URL` |
| TimescaleDB / Postgres | Authority: graph index, leases, memory governance, steering audit, document index. v2 adds hypertables for tool receipts and actor transitions (**Design**) | `mcp/index-store.ts` → server | Coordination writes fail; a receipt-history write fails open | Live with **0 hypertables** (`.planning/audit/codebase-resource-inventory.md:32`). `create_hypertable` in `mcp/timescale-ledger.ts` and `mcp/loop-clock.ts` is applied by no production path |
| DragonflyDB | Derived: cache, budgets, optional pub/sub and event stream. v2 adds context windows (**Design**) | `mcp/cache.ts`, `event-bus.ts`, `event-stream.ts` → server | Cache miss reads through; a context window is lost, not the record | Cache live (`infra/vps/substrate-prod-dragonfly.service`); gate, bus and stream off by default (`SUBSTRATE_DRAGONFLY_GATE`, `SUBSTRATE_EVENT_STREAM`) |
| Delta (delta.dev) | Authority: thread and message bodies of task rooms | `mcp/delta-rooms.ts` via the `delta` CLI → agents, operators | A message not ledgered is not sent; rooms off changes nothing else | Off by default (`SUBSTRATE_DELTA_ROOMS`); deployment unverified |
| Anda Brain and Nexus | Authority for its own cognitive memory (KIP) | accepted memory writes and anchor notes (`mcp/service.ts`, `mcp/planes/anda.ts`) → recall | Fail open; formation retries from local journals | Live per the 2026-12-21 read-back; `SUBSTRATE_ANDA` off, shadow or enforce |
| Hindsight 0.9.1 | Derived memory: recall and retain | `mcp/memory-retain.ts` -> recall (`mcp/planes/hindsight.ts`) | Recall has a time budget; retain goes to an outbox | Live. `HINDSIGHT_BANK_TOPOLOGY` is `shadow` (live env, 2026-12-31). Unsourced writes are refused (`retain.unsourced`). ADR 0033 decision 4 (ct2 banks): **live, 26 of 27** - the live bank list (2026-12-31) holds the top bank `sub-topic-ct2-continuum`, all five `area-*` banks and 20 of 21 leaf banks; the missing leaf is `ultrathink` (a prefix-less bank named `ultrathink` exists, the ct2 leaf does not). Decision 5 routing is writing: `sub-topic-ct2-tools` held 31,000 facts with a last write 2026-12-30. Decision 6: the tandem/docs flags remain default-off and unset live (`SUBSTRATE_DOCS_TANDEM` unset; `SUBSTRATE_DOCS_BACKEND=index` set). `HINDSIGHT_BANKS=sub-claude-code`; no `sub-muse` bank exists (SUBSTRATE-351) |
| TEI | Derived: embeddings, `bge-small-en-v1.5` | server embed calls (`mcp/planes/tei.ts`) | Vector ranking unavailable | Live (`infra/vps/substrate-prod-tei.service`); `TEI_URL` |
| LightRAG | Former documents and graph plane | none | none | **Retired** (ADR 0029 document index, `mcp/docs-index/`, `SUBSTRATE_DOCS_BACKEND=index`). Client code still ships (`mcp/planes/lightrag.ts`). `docs/data-planes.md` still calls it deployed |
| claude-mem | External source: local SQLite on a developer machine | `packages/collectors/src/claude-mem.ts` reads it → `POST /memory` | Collector stops; nothing else changes | Opt-in (`SUBSTRATE_CLAUDE_MEM_PROJECTS`); unverified. Its writes carry no `source_event`, so they do not reach Hindsight |
| Databend | Derived warehouse (ADR 0016) | `scripts/databend-sync.ts`, `mcp/gpc/ledger.ts` → `warehouse_query`, Superset | Fail open for analytics. Under `SUBSTRATE_GPC` it is a required record (ADR 0028) | Live on the VPS (`infra/vps/substrate-prod-databend.service`); cloud twin dark (`SUBSTRATE_DATABEND`) |
| BendSQL | Databend’s command-line client; not part of any path | none: the code speaks HTTP `POST /v1/query/` (`mcp/planes/databend.ts`) | none | No `bendsql` reference found. An operator tool only |
| Apache Iceberg (Cloudflare R2) | Derived archive tables of the ledger (ADR 0026) | `scripts/iceberg-lakehouse.ts` → Databend | Archive lags | Dark: `SUBSTRATE_ICEBERG` off, no account or bucket (`docs/data-planes.md`). **Proposed** for v2 |
| MinIO | Object store for wave evidence and build artefacts, two buckets | `mcp/minio-evidence.ts` (CLI `minio-evidence-run.ts`) → verification | Operations return a failure result; local files remain | Code present with `MINIO_*` settings (`docs/config-reference.md`); deployment unverified |
| SeaweedFS | S3 store inside the Iceberg test twin only | `infra/iceberg-twin/compose.yml` | test only | Test fixture, not a production store |

## Buses, telemetry and views

| Resource | Role and class | Writer → readers | Degradation | Status and evidence |
|---|---|---|---|---|
| NATS JetStream | Delivery, never authority (ADR 0021, 0024): `FABRIC` stream; `CONTINUUM_MACHINES` for chain-bridge events | `mcp/fabric-outbox.ts` → `mcp/fabric/envelope-consumer.ts` | The Postgres outbox keeps the source of truth | The `FABRIC` path is dark: `SUBSTRATE_NATS` off and `docs/data-planes.md` records no substrate broker. Chain-bridge publisher deployment unverified |
| OpenTelemetry | Derived metrics and traces over OTLP/HTTP | `mcp/observe.ts` → collector (v2: GreptimeDB) | Export dropped | Dark: `OTEL_EXPORTER_OTLP_ENDPOINT` unset; no collector recorded |
| Langfuse | Derived model traces (GPC attempt spans) | `mcp/service.ts`, `scripts/langfuse-maintain.ts` → Langfuse UI | Spans lost | Deployment unverified; spans also need `SUBSTRATE_GPC` |
| Superset | Read-only views over the warehouse; its alerts post back to the server | reads Databend (`infra/superset/`); alerts `mcp/superset/routes.ts` | Dashboards unavailable | Dark, not deployed (`SUBSTRATE_SUPERSET` off) |
| Tailscale | Transport only; holds no data | proxy and Serve (`mcp/fabric/status.ts`, embed bridge) | Remote planes unreachable; each plane degrades as above | Live as transport |
| XState | Library, not a store: statecharts in `packages/continuum-kernel` | kernel driver → `mcp/gpc/` | A chart in shadow cannot change a decision | 5.33.5; one phase and one dispatch machine today. v2 charts are **Design** ([statecharts-actors.md](statecharts-actors.md)) |
| SpacetimeDB | Derived live board (ADR 0030); control-plane module | `mcp/planes/spacetime.ts` (write only), `mcp/spacetime-presence-run.ts` | Queue drops; the server never reads the board | Board dark (`SUBSTRATE_SPACETIME` off); presence unit unverified. Expansion **Proposed** |

## Chains

| Resource | Role | Writer → readers | Degradation | Status and evidence |
|---|---|---|---|---|
| Solana devnet | External evidence: hourly root memo (ADR 0006) | `mcp/anchor.ts`, `substrate-anchor.timer` → `checkpoint_verify` | Hours stay unanchored and are picked up within the lookback | Code complete; the last recorded read-back shows the newest anchor on 2026-11-28 with no anchor unit installed (`.planning/issue-programming/cross-resource-fabric-100.md:14`) |
| EXPchain testnet (chain id 18880) | Optional second anchor, memo as calldata | `mcp/evm-anchor.ts` → verify | A failure does not fail the anchor job | `SUBSTRATE_EVM_ANCHOR` off by default. ADR 0032 records it as live on 2026-12-27; on 2026-12-28 the documented RPCs returned Cloudflare 1033. Current state unverified |
| SOON stack | A private local SVM testnet | nothing writes to it | none | See below |

### SOON stack

What it runs (`infra/soon-testnet/README.md`): a single SOON node `v0.7.4` under emulation, Anvil as a stand-in L1, and an nginx RPC on loopback with a faucet. No batcher, no proposer, stub L1 contracts, no bridge: nothing is posted to an L1 and nothing is proven.

**Nothing writes to it.** `mcp/chain-bridge-run.ts` polls `getSlot` and publishes slot and health to JetStream; `scripts/smoke.py` also reads the slot.

The two sensible uses, neither built:

1. A free rehearsal target for SVM programs (for example an anchor or registry program) before devnet. The anchor job’s devnet guard would need a deliberate change to send there.
2. Load testing frequent writes without faucet or rate limits.

It is not attestation: the operator controls it and can reset it. ADR 0029 (SOON stack, Proposed) says do not build on SOON.

## Intent trackers

| Resource | Role | Writer → readers | Degradation | Status and evidence |
|---|---|---|---|---|
| Linear | Source of truth for intent and dependency edges | people; `mcp/linear.ts`, `packages/host/src/sync.ts`, dispatcher | Sync pauses | External; keys not checked |
| Notion | Task-graph rows | `packages/host/src/sync.ts` | Null without a key | Unverified (`NOTION_API_KEY`) |
| Plane | Issue board for this milestone’s planning | planning tooling outside this repository | Board lags the plan | No Plane integration in this repository’s code |
