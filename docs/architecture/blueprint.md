# Architecture Blueprint — v1.8 Closeout + v1.7 Gaps (66–68) + 15-Repo Ingest + F1–F7 Edge Specialist Features

Single-writer: A03. Task: `T413b-arch`, correlation `413bb545-ac80-4e68-81de-d32bb3dcfbe9`.
Requirement source: `docs/requirements/spec.md` (vv2), `docs/acceptance.md` (AC-1..AC-31),
`docs/requirements/stories.md` (US-1..US-19), `docs/requirements/traceability.md`.
Prior revision: task `Tfb6b-arch`, contract 1.0.0 (6 operations). This revision extends
to contract 1.1.0 (13 operations, additive) and adds F1–F7 interoperability; no API is
invented beyond what those documents imply; the contract mirrors existing HTTP/MCP
surfaces (`server.ts`, `admission.ts`, `cross-repo-ops.ts`, `cross-layer-reconcile.ts`,
`planes/{hindsight,lightrag,tei}.ts`, read-through cache).
## 1. Decisions

- **ADR-0008 (accepted):** layered planes with a contract-first boundary.
:- **ADR-0010 (accepted):** F1–F7 edge specialist features per store, hand-in-hand with phases.
:- **ADR-0011 (accepted):** contract 1.1.0 additive extension for F1–F7 (13 operations).
- Both are L2 (existing stores only, no novel infrastructure, no new first-party
  dependency, no breaking change). Change rule: `arch_adr_transition`
  `proposed -> accepted` = allowed.

## 2. System context (C4 Level 1/2)

Actors: operator (route/scope/unit decisions, evidence-linked Done flips),
agent surfaces (Cursor, Hermes, Omp, Grok Bot, swarm-a01..a15), Linear (SPE-,
team swcstudio) and Notion mirrors via Graphum, Railway-hosted stores
(external endpoints only; no live writes from this repo).

Containers (12; relation budget 6, see §6):

| Container | Technology | Responsibility |
|---|---|---|
| substrate-mcp | Bun + TypeScript, MCP + HTTP on `127.0.0.1:7410` | Sole door to ledger, memory and leases |
| coordination | index-store + leases, signed handoffs, drift scan | Exclusivity, correlation→Graph-ID binding |
| index-store | TimescaleDB (Postgres) | `graph_*`, claims, cross-repo operation/step rows, mirrors, F1 hypertables + F2 rollups |
| ledger | GreptimeDB `agent_events` | Append-only hash-chained audit trail, F3 compression/downsampling, F4 burn pushdown |
| cache | Dragonfly (Redis protocol) | Read-through cache, forget marks, brief snapshots, F5 ordered event log |
| retrieval | LightRAG `PGTableGraphStorage` + Hindsight + TEI | Docs/planning graph, governed memory, causal recall (F6), hybrid search (F7) |
| embedding | TEI `bge-small-en-v1.5` | Vector source behind retrieval; never emits LLM output |
| ingest-orchestrator | Python state machine | 15-repo dry-run ingest, resume, sample queries |
| tracker-mirror | Linear + Notion via Graphum | SPE- issue/sub-issue proposals (10 + 20+, 0 creates before approval), mirror rows, evidence links |
| observability | `@substrate/observability` breaker + SLO | `callPlane`/`gatedFetch`, per-plane gates |
| fleet | worktree registry + disk floor | Worktree inventory, safe prune, conflict forecast |
| rollups | Timescale continuous aggregates + Greptime views | F2 hourly freshness, F3 hourly downsampled buckets |

Relations (12): substrate-mcp → coordination, index-store, ledger, cache,
retrieval, observability; retrieval → embedding; ingest-orchestrator → retrieval;
tracker-mirror → index-store; index-store → fleet (registry reads); index-store →
rollups; ledger → rollups. `arch_c4_fanout`: 12 containers, 12 relations,
`max_fan_out` 6, `over_budget` [], `isolated` [].

```mermaid
flowchart TB
  OP[Operator] --> MCP[substrate-mcp]
  AG[Agent surfaces] --> MCP
  MCP --> CO[coordination]
  MCP --> IX[index-store]
  MCP --> LG[ledger]
  MCP --> CA[cache]
  MCP --> RT[retrieval]
  MCP --> OB[observability]
  OR[ingest-orchestrator] --> RT
  TM[tracker-mirror] --> IX
  IX --> FL[fleet]
```

## 3. Module layering

`layer_order` (outermost → innermost): `edge, service, plane, store`.
A module depends only on its own layer or a later one.

| Module | Layer | Depends on |
|---|---|---|
| mcp-server | edge | cross-repo-ops, cross-layer-reconcile, worktree-registry, mirror, docs-search |
| cross-repo-ops | service | repo-executor |
| cross-layer-reconcile | service | cache, index-store, ledger |
| worktree-registry | service | fleet |
| mirror | service | linear-client |
| docs-search | service | corpus-reflect |
| repo-executor | plane | coordination |
| cache | plane | dragonfly |
| corpus-reflect | plane | lightrag-client |
| coordination | plane | — |
| fleet | plane | — |
| index-store | store | postgres |
| ledger | store | greptime |
| lightrag-client | store | — |
| linear-client | store | — |
| postgres / greptime / dragonfly | store | — |

Fitness evidence (registry tools): `arch_layer_violations` — 23 edges checked,
0 violations, 0 unassigned; `arch_cycle_check` — 15 nodes, `has_cycle` false.
The graph is acyclic; no inversion or extraction is needed. New service/plane
modules: `rollup-service` → index-store (F2), `telemetry-service` → ledger (F3),
`ordered-log` → dragonfly (F5), `causal-recall` → hindsight-client (F6),
`embedding-client` → tei; `lightrag-client` → tei keeps TEI behind retrieval.


## 4. Contract-first boundary

`contracts/substrate-closeout-1.1.0.json` (OpenAPI 3.1.0, `info.version` 1.1.0):

| # | OperationId | Route | Class | Covers |
|---|---|---|---|---|
| 1 | `composeBrief` | `POST /brief` | read | AC-1, AC-9, NFR-P1 |
| 2 | `crossRepoFanout` | `POST /cross-repo/fanout` | write | AC-3, AC-4 |
| 3 | `crossRepoStatus` | `GET /cross-repo/status` | read | AC-3 |
| 4 | `crossRepoCompensate` | `POST /cross-repo/compensate` | write (operator) | AC-4 |
| 5 | `runScheduledReconcile` | `POST /reconcile/scheduled` | write* | AC-5, AC-6 |
| 6 | `getIngestEvidence` | `GET /ingest/evidence` | read | AC-14, AC-15 |
| 7 | `getGraphHistory` | `POST /graph/history` | read | F1, AC-23 |
| 8 | `getRollupFreshness` | `GET /rollups/freshness` | read | F2, AC-24 |
| 9 | `getTelemetryDownsample` | `GET /telemetry/downsample` | read | F3, AC-25 |
| 10 | `forecastBurn` | `POST /ledger/forecast` | read | F4, AC-26 |
| 11 | `readThroughCache` | `POST /cache/read-through` | read | F5, AC-27 |
| 12 | `causalRecall` | `POST /memory/causal-recall` | read/write | F6, AC-28, NFR-S2 |
| 13 | `docsSearchHybrid` | `POST /docs/search` | read | F7, AC-29, NFR-P2 |

\* `runScheduledReconcile` is read-only by construction (writes nothing on a clean
tick; a repair plan is an explicit, confirmed `applyRepair` step outside this tick).

F1–F7 semantics (from spec + AC-23..AC-29, not invented):

- F1: hyper-partitioned `graph_history` (30-day compression), 100% partition pruning,
  p95 < 1500 ms. Plain tables elsewhere keep today's roles (`docs/data-planes.md`).
- F2: continuous hourly rollups for ledger/index/cache; age < 60 s over 24 refreshes.
- F3: Greptime compression + hourly downsampled views; ±1% bucket match; 30-day raw fidelity.
- F4: burn forecast pushed into ledger store; ≤20% error on 30-day golden set; p95 < 2000 ms.
- F5: Dragonfly ordered event log, lifetimes 300/600/60 s; ≥80% hit rate; replay-safe
  (0 duplicate effects per 100 retries); degraded reads fall through to authoritative store.
- F6: causal recall — every item carries source + chain link; forget propagates to 3/3 banks.
- F7: hybrid LightRAG + TEI `BAAI/bge-small-en-v1.5`; recall@5 ≥ 0.6; 100% cited;
  throughput ≥ 0.2 doc/s (NFR-P2). Tracker proposals (US-11/AC-21,AC-22): 10 issues +
  ≥20 sub-issues + 10 Notion mirror rows under `substrate:m<ver>:p<num>`, 0 creates before approval.

Semantics carried from code (not invented):

- Fan-out: 2..16 canonical repos, key `^[A-Za-z0-9._:-]{1,128}$`, branch never
  read as a git option; operation + step rows persist **before** any git effect;
  a stored key resumes and performs no new git call; key reused with a different
  fingerprint → 409; terminal operations (`done`, `rolled-back`,
  `needs-attention`) are returned untouched; status never reveals a repository the
  caller cannot address (hides existence → identical 404).
- Reconcile: ledger window (`RECONCILE_LEDGER_LIMIT`), at most 200 keys judged,
  plan records ≤ 50 items under the 16 KB ledger cap, report names ≤ 20 mismatches
  with exact counts; a full page is a truncated window and is not judged;
  unavailable layer → `Failure` carrying the layer, never a throw.
- Ingest evidence: 15 repositories, `completed` 15/15 in dry-run; 12 non-empty
  with entity/relation samples, 3 empty (`desklanes`, `token-optimisation`,
  `trading-desk`) each with one recorded reason; 15/15 carry the dry-run marker,
  0 live submissions, 0 deletes.

Contract evidence: `arch_contract_check` (script) status `ok`, `verdict` `pass`,
`operations` 13, `breaking` [], `findings` [], `skipped` [] against base 1.0.0;
`shared_verdict` with severities [] → `pass`; `arch_semver_bump` 1.0.0→1.1.0,
bump `minor`, `required_bump` `minor`, `compliant` true; `arch_field_breaks`
(request: added optional `context`, breaking []) → `breaking_change: false`.
`breaking_change: false`.

Compatibility: additive changes get a minor bump; breaking changes are L3
(`BLOCKED needs=human-approval: breaking_contract`) and require a major bump, a
migration plan and A05/A06 acknowledgements. The 30-day N-1 window is honoured by
keeping the previous version servable until the next minor lands.

## 5. NFR allocation (100 % coverage)

`arch_nfr_allocation`: 7 NFRs, all allocated, `coverage_pct` 100,
`fully_allocated` true, `unallocated`/`unmeasurable`/`unknown_nfr_ids` empty.
No assumed values: every NFR arrives with a number in the spec.

| NFR | Limit | Bound to |
| NFR-P1 | p95 < 1500 ms at 50 rps | `POST /brief` clause; `memory_brief` component budget |
| NFR-P2 | docs_search p95 < 2000 ms at 20 rps; ingest ≥ 0.2 doc/s (naive) | `POST /docs/search` clause; retrieval component budget |
| NFR-S1 | 100 % binding-checked; 0 plaintext proofs | `bearerAuth` + identical-404 clause; `server.authority` budget |
| NFR-S2 | 100 % cross-store writes validate+redact; 0 secrets; 0 rows on invalid | `ValidationRefusal` on `/memory/causal-recall`, `/docs/search`; `memory_write` budget |
| NFR-A1 | 100 % operator pages (L1 title, sequential headings, image alt) | `brief-render` component budget |
| NFR-I1 | UTF-8 round-trip, 0 mojibake / 1000 chars | `brief-profile` component budget |
| NFR-C1 | 100 % writes schema-valid + redacted; 0 rows persisted on invalid | `ValidationRefusal` schema clause |

Derived operational budgets (from acceptance criteria, not from A02 wording):
breaker threshold 5 / open 30 000 ms (AC-19); lease TTL 900 s (AC, ADR-0009);
docs telemetry ≤ 200 chars, ≤ 10 keys, 2000 ms write budget, ≤ 1000 rows/batch
(AC-7); authority weights 0.35/0.20/0.15/0.30 (AC-8); fan-out ≤ 16 repos (AC-3);
reconcile ≤ 200 keys (AC-5). A budget never measured is unmeasured, never filled
with a guess (see `arch_nfr_budget` in the handover; A08 supplies measurements).

## 6. Capacity and coupling budgets

- C4 coupling budget: 6 distinct relations per container. The gateway's fan-out
  of 6 is the budget, which is why the first fan-out run (budget 5) reported
  `over_budget` ["substrate-mcp=6"] and was revised to 6 with the gateway rationale
  recorded — not silently accepted. Raising the budget further needs an ADR.
- Ingest capacity: 15 repositories, state machine
  `pending → discovered → submitted → polling → completed` with resume-from-partial
  and retries; dry-run marker on 15/15 evidence artefacts. Headroom factor is
  `assumed: true` (the forecast carries no number) — open question to A13.
- F1–F7 capacity: F1 1000 rows / 1.0 GB fixture with 30-day compression; F2 3 layers,
  24 refreshes < 60 s age; F3 180 days / 100000 points, ±1% buckets; F4 30-day golden set,
  ≤20% error, p95 < 2000 ms; F5 1000 reads, ≥80% hit rate, lifetimes 300/600/60 s;
  F6 50 items × 3 banks (+forget to 3/3); F7 100 golden queries, recall@5 ≥ 0.6,
  ≥ 0.2 doc/s. Per-plane load budgets beyond NFR-P1/P2 belong to `capacity.model`
  once A13 delivers a forecast. No capacity number is invented.

## 7. STRIDE threat model (trust-boundary crossings)

Zones: operator/agent (untrusted input) | substrate-mcp (trusted boundary) |
stores (semi-trusted, external endpoints) | trackers (third-party SaaS).

| Crossing | S | T | R | I | D | E |
|---|---|---|---|---|---|---|
| Outside → substrate-mcp (all routes) | Bearer token per surface; caller-supplied `surface` must equal the token's or be refused | Schema validation on every body; fixed refusal messages naming the field only | Ledger event per accepted exchange, hash-chained | 404/409 bodies identical; no value echoed | Admission class (read/write/monitor) per route; admission fail-closed on writes | Operator routes (`compensate`, rollback) require operator token |
| substrate-mcp → stores | Internal network; per-plane gated fetch | One write door per store (`store-lock.test.ts`) | `events_verify` chain check | Redaction before persist; proofs via 32-byte randomness, never plaintext | `CircuitBreaker` per plane; `BreakerOpenError.retryAfterMs` | Store credentials never leave server env |
| substrate-mcp → Linear/Notion (tracker-mirror) | API keys server-side only | Payload validation before send | Evidence link required before Done | No secrets in issues or mirrors | Mirror sync idempotent; failure leaves row pending | DoD gate: human verdict required before Done (AC-17) |
| ingest-orchestrator → LightRAG | API key server-side | Doc-hash dedupe; dry-run marker mandatory | State file resume log | Dry-run only until operator live window | Retry with backoff; 3 empty repos carry a reason, not a silent pass | Live ingest is operator-gated (AC-11 class) |
| substrate-mcp → TEI / embedding | Bearer server-side; model pinned | Vector dimension + model-id match enforced; mismatch → `model-mismatch`/`dim-mismatch` reason, never guessed | Embed cache key is model+text hash; ledger records mode | No prompt text sent to TEI; vectors never cross to untrusted callers as raw proof | Breaker per plane; timeout/degraded reasons; naive fallback for F7 | Model change requires ADR; vectors not comparable across models |
| substrate-mcp → rollups/downsample views | Internal; read-only aggregates | Rollup age reported honestly; stale rollup never faked fresh | Hourly refresh audited | Buckets aggregate-only; raw 30-day detail fidelity-guarded | Refresh idempotent; downsample never blocks ledger writes | Aggregate recompute is operator-gated repair, never auto-repair |
| forecastBurn pushdown (F4) | Internal; forecast is advisory | Window capped 1..90 days; forecast error bound returned with value | Query logged | No event payloads echoed; aggregates only | p95 budget enforced; unavailable forecast never blocks ledger writes | Forecast is report-only; never gates admission |

High-risk crossings awaiting A10 co-sign: all three rows above; no disposition is
accepted by A03 (accepting risk is A10's alone).

## 8. Supply-chain and review standards

- SBOM present for every release artefact; dependency allowlist reviewed on bump;
  licence matrix (MIT/Apache-2.0/BSD only for ship) checked by A10.
- Coding standards input for A09: layer order above is mandatory; a `service`
  module never imports a store client directly; plane callers use `callPlane` /
  `gatedFetch` and never swallow `BreakerOpenError`; no second write path to any
  store (`store-lock.test.ts`); every write validates + redacts before persist
  (zero rows on invalid); ids, keys and fingerprints are fixed strings, never
  caller echo.
- Deferred human_needed / gaps_found items are recorded with resume commands and
  are never marked Passed (AC-17, AC-20): D71 (4 suites with
  `SUBSTRATE_TEST_PG_URL`), D74 (route decision + step-43 rehearsal note),
  D78 (staged-unit install + scope decision on the forget pair), D66 (flag-enabled
  reflect + step-38 rehearsal), D67 (hook-install dry-run + steps 33–34/44–45
  rehearsal), D68 (guard-wiring plan + merge-back lock). Phases 16–45 remain
  owner-accepted; phases 46/61 remain deferred; 0 silent passes.

## 9. Deferred and out-of-scope confirmations

- Phases 16–45 (owner-accepted) are not re-executed; phases 46 and 61 stay
  deferred debt, confirmed by reading `STATE.md`/`ROADMAP.md`, not by re-running
  archives.
- No live Railway writes, no deploys, no hook/timer installs, no anchor funding,
  no devnet sends, no production migrations. A live ingest window, the phase-74
  route decision, the phase-78 unit install and any Done flip are operator-gated
  (AC-4, AC-6, AC-11, AC-17) and are left open here with resume commands.
