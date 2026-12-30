# Cross-resource data & event fabric — 100 features (XFD-01…XFD-100)

**Status:** BUILT-DESPITE-PROPOSED — 69 of 100 features built (feature-trace census, 2026-12-30); the catalogue was proposed pending HITL and never re-marked. Q1 and Q7 answered 2026-12-21 (Linear spectrumwebco; merge at Muse 5/5 with green CI); Q2–Q6 and Q8 open (appendix B). **Created:** 2026-12-21 (gsd-poteto run).
**Proposed milestone:** v1.19 XFD, GSD phases **129–138** (10 phases × 10 features; numbers verified free — disk max is phase 128).
**Machine-readable source:** `cross-resource-fabric-100.json` (100 objects). **Linear import:** `cross-resource-fabric-100.csv` (same rows).
Linear issues were created host-side after Q1 (2026-12-21): parent SWC-670, phase issues SWC-671…SWC-680, and feature issues SWC-681…SWC-727 for XFD-01…XFD-47 in spectrumwebco (SWC); XFD-48…XFD-100 have no Linear issue yet (workspace active-issue limit). This run created no Notion rows, PRs, cloud resources, or deploys. §6 gives the remaining host-side steps.

## 1. Inventory — believed vs. evidenced

Evidence rule: code/config in this repo + dated records in `.planning/STATE.md` / `docs/data-planes.md`. Live claims without a dated record are marked `[INFERENCE]`.

| Resource | Believed | Code/config evidence | Live evidence (dated) | Verdict |
|---|---|---|---|---|
| Solana ledgering | devnet | Ledger packages, hourly anchor units `infra/vps/substrate-anchor.*`, ADR-0006 memo-only design | Host read-back 2026-12-21: Greptime `anchors` holds 83 devnet hours, newest 2026-11-28T00:00Z; no `substrate-anchor` unit or timer installed on the host; `SOLANA_RPC_URL`/`SOLANA_ANCHOR_KEYPAIR` set | **Built and ran on devnet; anchoring stopped after 2026-11-28 (no anchor job installed now)** |
| Anda Brain + Nexus | yes | `planes/anda.ts`, `SUBSTRATE_ANDA*` modes, `docs/anda-brain.md` pins (anda-brain@75a71f9, anda-db@27d4e16), ADR 0015 | Host read-back 2026-12-21: `substrate-anda-brain`, `substrate-anda-nexus` and `anda-llm-bridge` units active | **Deployed (sidecars running)** |
| Hindsight | yes | `planes/hindsight.ts`, breakers, banks | Railway + VPS docker Hindsight 0.9.1 api/worker/control-plane (STATE 2026-11-28) | **Deployed** |
| LightRAG | yes | `planes/lightrag.ts`, `SUBSTRATE_LIGHTRAG_*` | Deployed 2026-10-28 v1.5.7 + pgvector, naive mode only (Run 11) | **Deployed (naive; graph/hybrid await operator LLM decision)** |
| GreptimeDB | yes | ledger plane, `scripts/greptime-smoke.ts` | Railway Ultrathink + VPS 1.1.4 :24000/24001 (2026-11-28); ADR 0012 demotes to standby | **Deployed** |
| TimescaleDB | yes | Postgres index plane (no hypertables — measured 2026-10-13) | Railway Ultrathink + VPS prod :25432 (2026-11-28) | **Deployed as index; hypertable features unused** |
| DragonflyDB | yes | `planes/` cache gate, `SUBSTRATE_DRAGONFLY_GATE=off` default | Host read-back 2026-12-21: `substrate-prod-dragonfly` container healthy on loopback :26379 and `DRAGONFLY_URL` in the substrate env targets that port; gate flag unset (off); Railway instance idle 180–310 ms RTT | **Deployed on VPS as the configured cache endpoint; gate-dependent paths still off** |
| Databend | yes | Derived warehouse v1.12–v1.16 (`wh_*` views), digest-pinned VPS unit | Deployed Dec 2026 (`release-20261213-*` records), derived + fail-open | **Deployed (derived only)** |
| NATS JetStream | deploying | `@nats-io/jetstream@3.5.0`, `planes/nats.ts` (MF1/MF5), outbox relay, ADR 0021 | Host read-back 2026-12-21: `SUBSTRATE_NATS` unset (off). A NATS JetStream server runs on the host, but it is a separate project's data plane, not wired to substrate | **Plane implemented default-off; no substrate broker yet** |
| Qdrant / Redpanda / ClickHouse | (not named by requester) | v1.18 planes (NF1–NF30, ADR 0022), `planes/{qdrant,redpanda,clickhouse}.ts` | Shipped to main #361–#365 default-off; NF21 producer-only partial | **Implemented; live promotion = XFD-61…70** |
| OpenTelemetry | deploying | `packages/observability` OTEL config + OTLP/HTTP export, off when unset | No collector endpoint recorded | **Library ready; exporter/collector is operator config** |
| Apache Iceberg | deploying | **Absent** — zero grep hits in code/config/docs/infra | — | **Not started → XFD-12…20** |
| Apache Superset | deploying | **Absent** — zero grep hits | — | **Not started → XFD-44…50** |
| XState | deploying | **Absent** as a dependency; core FSM = F21 checkpointing + F22 contract pipeline | — | **Not started; scoped UI-only by XFD-51** |
| SpacetimeDB (Cloud) | deploying | **Absent** — zero grep hits | — | **Spike first → XFD-26** |
| TimescaleDB Cloud / DragonflyDB Cloud / Databend Cloud | introducing | **Absent** — no endpoints, code, or env rows | — | **→ XFD-21…30** |
| Cloudflare object storage (R2) | in use | Ledger archive already sits on an `S3Like`/`Bun.S3Client` port (`blob-store-s3.ts`, `ledger-period-archive-s3.ts`); Cloudflare is DNS-in-front only (`infra/nginx/`) | `ledger-archive` bucket operator-gated (Phase 60) | **No R2 wiring yet; adapter exists → XFD-11 is endpoint+creds+proof, not a new SDK** |
| Postgres index + TEI embeddings | (supporting) | `planes/tei.ts`, index plane | TEI :8080 up 2026-11-28; index healthy | **Deployed** |

**Answer to "we're uncertain what has been deployed" (host read-back 2026-12-21):** live today = GreptimeDB, TimescaleDB (prod container, used as the index; no hypertables), DragonflyDB (VPS container, configured cache endpoint), Databend (derived warehouse), Hindsight 0.9.1, LightRAG v1.5.7 (naive), Anda Brain + Nexus sidecars, TEI, Postgres index. Built but not running = Solana devnet anchoring (83 anchored hours, last 2026-11-28). Implemented-but-dark = NATS, Qdrant, Redpanda, ClickHouse, OTEL export. Absent = Iceberg, Superset, XState, SpacetimeDB, all four clouds, R2.

## 2. Outstanding GSD state this builds on (not re-executed here)

- **v1.17 (112–118):** 7/7 phases on main (#350–#358). Open: **MF16 only** — Nexus port has no exact read; closing needs an exact-read API or owner waiver of condition 3. Archive held. → XFD-71.
- **v1.18 (119–123):** shipped #361–#365 + #367/#368; 29/30 NF delivered, **NF21 producer-only partial**; archive held. → XFD-61, XFD-70.
- **Operator-gated carry-forward (unchanged):** phases 46, 61, 66, 67, 68, 71, 74, 76, 77, 78 (live proofs, LLM routes, hook installs). This catalogue does not plan, verify, or close them.
- **Records on disk:** 124 LSS-P1P2, 125 LSS-P3P4, 126 interop, 127 presence-comms, 128 loop-fabric. Phase numbers 129+ are free.
- STATE.md frontmatter (`current_phase: 114`, 7/7) is stale vs. ROADMAP/disk; ROADMAP lines 24–26 govern.
- Prior tracker precedent: **Linear authoritative** (v1.16: SPE-48201 parent, SPE-48202…05 waves; v1.18: SPE-50867), Notion rows mirror with read-back verification.

## 3. Data shapes (named first — every feature below is written against these)

1. **PlaneMode** — `off | shadow | enforce` per plane via `SUBSTRATE_<PLANE>`; URL required when not off, boot error names only the variable; breaker + deadline + fake port + conformance test; status row `unknown` until a probe answers. (Existing: NATS MF1, Qdrant/Redpanda/ClickHouse NF, Databend fail-open.) No new plane may invent a second convention.
2. **PlacementPolicy** — `{ dataClass, residency: local-only | derived-cloud-ok | cloud-ok, stores: StoreName[] }`, extending `dataplane-router.ts`. Authoritative classes (`ledger`, `index`, `coordination`) are local-only until an owner decision says otherwise; cloud stores may only receive derived classes. (XFD-22.)
3. **EventEnvelope** — subject `fabric.<domain>.<entity>.<verb>` (registry XFD-04), `content_hash` as dedupeKey, alerts carry counts/enums only, actor/surface redacted by the one redactor. DLQ subjects `fabric.dlq.>`.
4. **CatalogueRow** — `XFD-NN → phase 129–138 → Linear parent/phase/feature → Notion row → draft PR → proof command`. IDs are stable across JSON, CSV, Linear, Notion, and commits (XFD-98).

## 4. Poteto principles that shaped this catalogue

- **Smallest change that meets the goal** → this run ships only the catalogue (md+json+csv) + STATE/ROADMAP records. No plane code, no dependencies, no provisioning. Provisioning waits for HITL Q2/Q3.
- **Deletion before addition** → XFD-11 reuses the existing `S3Like` port for R2 (no new SDK); XFD-51 keeps F22 contracts as the only backend FSM and confines XState to UI, with XFD-60 closing unused machines as *rejected*; XFD-30 forces an explicit keep/decommission verdict on idle Railway Dragonfly instead of accumulating instances.
- **Name the data shape first** → §3 shapes precede all 100 features; XFD-22 (placement) and XFD-04 (subject registry) are sequenced before any cloud/Iceberg feature that consumes them.
- **Prove it against the real artifact** → §1 verdicts cite files and dated records, not beliefs; every feature's Proof runs twin-gated (skip-clean when unconfigured, never false-green); live promotion stays operator-run per repo rules.

## 5. The 100 features

### Phase 129 — Event backbone: NATS JetStream + outbox (XFD-01…10)

**XFD-01 JetStream stream template for fabric events** · planes: nats · flag: `SUBSTRATE_NATS`
Acceptance: Given mode enforce and a reachable broker, when substrate boots, then stream FABRIC over fabric.> exists with file storage, discard-old and documented limits, created idempotently.
Proof: start-seam fake test + live twin smoke (skipped clean when unconfigured).

**XFD-02 Outbox relay crash recovery with dedupe keys** · planes: nats-outbox · flag: `SUBSTRATE_FABRIC_OUTBOX`
Acceptance: Given unpublished outbox rows and a restart, when the relay resumes, then every row publishes once under its content-hash dedupeKey and consumers dedupe redelivery.
Proof: kill-and-resume relay test against fake port; row counts before/after.

**XFD-03 Ack policy, bounded retry and dead-letter subjects** · planes: nats · flag: `SUBSTRATE_NATS`
Acceptance: Given a poison message, when max deliveries exhaust, then it lands on fabric.dlq.> carrying a reason enum only and the consumer never wedges.
Proof: conformance test with failing consumer double.

**XFD-04 Subject taxonomy registry with a lint gate** · planes: nats,redpanda · flag: none (static check)
Acceptance: Given the registry fabric.<domain>.<entity>.<verb>, when code publishes an unregistered subject, then the static check fails naming the subject.
Proof: registry scan test beside flag-registry-scan.ts.

**XFD-05 Per-aggregate ordering and sequence-gap detection** · planes: nats · flag: `SUBSTRATE_NATS`
Acceptance: Given sequenced events per graph aggregate, when a gap appears, then one fabric alert event with counts only is published and later events still process.
Proof: gap-injection unit test.

**XFD-06 Shadow-to-enforce promotion ladder for the NATS plane** · planes: nats · flag: `SUBSTRATE_NATS`
Acceptance: Given shadow mode counts match the local path for the soak window, when the operator flips enforce, then fabric status shows the probe-backed row ok and rollback is one env change.
Proof: runbook + status-row test; no live flip inside CI.

**XFD-07 Outbox-depth SLO with breaker-aware shedding** · planes: nats-outbox,observability · flag: `SUBSTRATE_FABRIC_OUTBOX`
Acceptance: Given outbox depth past threshold, when derived publishes compete with authoritative ones, then derived are shed first and the depth gauge reports it.
Proof: breaker-integrated unit test + SLO catalogue row.

**XFD-08 Bounded event replay command (dry-run default)** · planes: nats · flag: `SUBSTRATE_NATS`
Acceptance: Given a sequence range, when substrate events replay --dry-run runs, then output is redacted, counts-only per subject, and publishes nothing.
Proof: CLI test with fake stream; secret sentinel never printed.

**XFD-09 One publish, per-plane verdicts (NATS + Redpanda fan-out)** · planes: nats,redpanda · flag: per-plane modes
Acceptance: Given both planes on, when one event publishes, then each plane verdict is recorded and shadow compares counts, never payloads.
Proof: composePublish fan-out test extended to two live-shaped fakes.

**XFD-10 Versioned subject-registry snapshot with fail-open cache** · planes: nats · flag: `SUBSTRATE_NATS`
Acceptance: Given the registry snapshot is stale or unreachable, when a publish is attempted, then the static registry applies and the status row reports degraded, never a guess of ok.
Proof: snapshot-expiry unit test.

### Phase 130 — Lakehouse: Apache Iceberg over Cloudflare R2 (XFD-11…20)

**XFD-11 R2 endpoint wiring for the existing S3 archive adapter** · planes: r2 (S3Like/Bun.S3Client) · flag: `SUBSTRATE_R2_*` (new, flag-registry)
Acceptance: Given R2 env set with an https endpoint, when the ledger archive boots, then bucket reads/writes succeed through the existing S3Like port and no key value is ever printed.
Proof: flag-registry rows + MemoryBucket contract tests pointed at R2 shape.

**XFD-12 Iceberg REST catalog decision record and twin** · planes: iceberg,r2 · flag: `SUBSTRATE_ICEBERG` (new)
Acceptance: Given the ADR picks a catalog, when the twin compose starts, then catalog and R2 warehouse answer health checks with every behavior default-off.
Proof: ADR + twin smoke, skipped clean when unconfigured.

**XFD-13 First Iceberg table ledger_periods from archive manifests** · planes: iceberg,r2,ledger · flag: `SUBSTRATE_ICEBERG`
Acceptance: Given a verified period manifest, when the writer runs, then one Iceberg snapshot exists whose rows match the manifest content hashes exactly.
Proof: parity test local manifest vs Iceberg snapshot.

**XFD-14 Additive-only Iceberg schema evolution gate** · planes: iceberg · flag: none (static check)
Acceptance: Given a schema diff that drops or retypes a column, when CI runs, then it fails; additive nullable columns pass.
Proof: schema-diff test with good and bad fixtures.

**XFD-15 Snapshot expiry and compaction, dry-run first (operator-run unit)** · planes: iceberg,r2 · flag: `SUBSTRATE_ICEBERG`
Acceptance: Given --dry-run, when the job plans, then it lists expiring snapshots and compactions and changes nothing; the unit is staged, never auto-installed.
Proof: dry-run test + staged unit file review.

**XFD-16 Databend external read over Iceberg ledger_periods** · planes: databend,iceberg · flag: `SUBSTRATE_DATABEND + SUBSTRATE_ICEBERG`
Acceptance: Given the external table, when wh_v_ledger_chain runs over Iceberg, then row counts and hashes match the local warehouse view.
Proof: cross-engine parity test in twin.

**XFD-17 ClickHouse read over Iceberg telemetry tables** · planes: clickhouse,iceberg · flag: `SUBSTRATE_CLICKHOUSE + SUBSTRATE_ICEBERG`
Acceptance: Given recall telemetry in Iceberg, when the read-only statement guard runs, then aggregates return and any DDL/DML attempt is refused.
Proof: assertReadOnlyStatement tests plus twin query.

**XFD-18 R2 retention lock probe inside the archive gate** · planes: r2,ledger · flag: `SUBSTRATE_LEDGER_ARCHIVE_GATE`
Acceptance: Given a period without a retention-locked manifest, when TTL runs, then it is refused; with lock verified, TTL proceeds (existing gate semantics preserved).
Proof: gate tests with locked/unlocked fakes.

**XFD-19 R2 operation counters and budget alert (report-only)** · planes: r2,observability · flag: `SUBSTRATE_R2_BUDGET_ALERT` (new)
Acceptance: Given archive traffic, when status is gathered, then class-A/B counters and the threshold state appear with no bucket name or key material.
Proof: status-row unit test with sentinel secrets.

**XFD-20 Restore drill rebuilt from R2 + Iceberg snapshots only** · planes: iceberg,r2,ledger · flag: operator-run drill
Acceptance: Given only the R2 bucket and catalog, when the drill rebuilds the local manifest index in a twin, then every period hash verifies and timing is recorded.
Proof: timed drill record beside backup-drill-timings.md.

### Phase 131 — Cloud placement: hosted databases (XFD-21…30)

**XFD-21 Endpoint policy v2: TLS-required cloud class** · planes: all SQL/cache planes · flag: per-plane `SUBSTRATE_*_URL`
Acceptance: Given a non-loopback cloud URL, when boot classifies it, then plaintext is refused and only TLS endpoints on the allowlisted suffixes classify as cloud-tls; loopback rules unchanged.
Proof: db-endpoints classification matrix tests.

**XFD-22 Placement policy data shape in the dataplane router** · planes: router (all stores) · flag: none (pure function)
Acceptance: Given dataClass plus residency (local-only | derived-cloud-ok | cloud-ok), when routing runs, then stores[] never contains a cloud store for local-only classes.
Proof: router matrix unit tests incl. refusal cases.

**XFD-23 TimescaleDB Cloud read path (authoritative stays on VPS)** · planes: timescaledb-cloud,index · flag: `SUBSTRATE_INDEX_CLOUD_URL` (new, secret-ref)
Acceptance: Given the cloud URL set, when reads run, then transactions are read-only and any write attempt is refused before the wire; unset means byte-identical current behavior.
Proof: read-only guard test + unset-behavior parity test.

**XFD-24 Dragonfly Cloud eviction-mode probe and enforce gate** · planes: dragonfly-cloud,cache · flag: `SUBSTRATE_DRAGONFLY_GATE` (exists)
Acceptance: Given Dragonfly has no maxmemory-policy, when enforce is requested for counter-bearing cache classes, then boot refuses unless the probe proves the invariant or counters moved off cache.
Proof: probe-decision unit tests; ADR 0012/J2 lineage recorded.

**XFD-25 Databend Cloud derived-warehouse twin via sync --target cloud** · planes: databend-cloud · flag: `SUBSTRATE_DATABEND`
Acceptance: Given --target cloud --dry-run, when DDL diffs, then every wh_* statement is listed for cloud with zero mutations sent.
Proof: sync dry-run diff test against recorded DDL.

**XFD-26 SpacetimeDB Cloud spike: presence mirror with go/no-go criteria** · planes: spacetimedb-cloud,presence · flag: `SUBSTRATE_SPACETIME` (new, default off)
Acceptance: Given the spike completes, then a record states measured latency/cost and a go or no-go against pre-written criteria; no production path depends on it either way.
Proof: spike report artifact; exit criteria checked line by line.

**XFD-27 Cloud endpoints stay secret-refs in every status surface** · planes: all cloud planes · flag: per-plane modes
Acceptance: Given any cloud URL configured, when status/health renders, then only endpoint class and state appear — never host, user, or credential text.
Proof: sentinel-secret tests across status serializers.

**XFD-28 Cloud-down failover drill to local stores** · planes: router,all cloud planes · flag: per-plane modes
Acceptance: Given a cloud plane blackholed in twin, when reads run, then routing falls back to local stores and the status row is degraded with a reason enum.
Proof: chaos-style fake-outage test per cloud plane.

**XFD-29 Loopback-vs-cloud latency and cost baseline record** · planes: all planes · flag: report-only
Acceptance: Given twin measurements, then a coverage-baseline-style JSON records p50 per plane and endpoint class with thresholds for the go/no-go calls.
Proof: baseline JSON committed; generator command documented.

**XFD-30 Idle Railway Dragonfly keep/repurpose/decommission record** · planes: dragonfly (Railway) · flag: none (operator decision)
Acceptance: Given the recorded 180–310 ms RTT and idle state, then the operator decision is executed or explicitly deferred with a date; this repo deletes nothing on its own.
Proof: decision record in STATE.md; no Railway write by agents.

### Phase 132 — Cross-resource consistency and reconciliation (XFD-31…40)

**XFD-31 Content-hash verifier across Greptime, Timescale, Databend, Iceberg** · planes: greptime,index,databend,iceberg · flag: report-only command
Acceptance: Given manifests in each store, when verify runs, then mismatches are reported as counts and hashes only, with per-store verdicts.
Proof: verifier test with one injected mismatch per store.

**XFD-32 Per-plane CDC/sync lag SLO rows** · planes: databend,redpanda,qdrant,clickhouse · flag: per-plane modes
Acceptance: Given sync state, when status gathers, then each derived plane carries a lag row against its freshness budget (Databend 86400 s pattern generalized).
Proof: lag-row unit tests incl. stale and unknown states.

**XFD-33 Dedupe-key completeness scan (static gate)** · planes: nats,redpanda,outbox · flag: none (static check)
Acceptance: Given a publish call site without a dedupeKey, when the scan runs, then CI fails naming the file; the current tree passes.
Proof: scan test with planted violation fixture.

**XFD-34 Cross-layer reconcile report rows incl. DLQ counts** · planes: reconcile service · flag: operator-run timer (exists)
Acceptance: Given a reconcile run, then the report carries per-plane counts, DLQ depth, and oldest lag; failures surface as events, never silent skips.
Proof: report-shape test against fake plane snapshots.

**XFD-35 Vector/graph parity sampler (Qdrant vs LightRAG vs Anda)** · planes: qdrant,lightrag,anda · flag: report-only
Acceptance: Given sampled ids, when parity runs, then per-plane presence counts and drift events are emitted without document text.
Proof: sampler test with deliberately drifted fake.

**XFD-36 Triple-check: ledger chain vs Databend view vs Iceberg snapshot** · planes: ledger,databend,iceberg · flag: report-only
Acceptance: Given one command, when the triple-check runs, then all three chain heads and counts agree or the exact diverging leg is named.
Proof: single-command test in twin; disagreement fixture.

**XFD-37 Clock-skew guard on cross-plane timestamps** · planes: all planes · flag: report-only
Acceptance: Given a source clock beyond threshold skew, when rows are classified, then they are marked degraded-skew instead of silently trusted.
Proof: skew-injection unit tests.

**XFD-38 Governed-forget propagation verification per derived plane** · planes: all derived planes · flag: `SUBSTRATE_GOVERNED_FORGET` lineage
Acceptance: Given a forget tombstone, when verification runs, then every derived plane confirms absence and any survivor is listed by id only.
Proof: forget-propagation test across fake planes (Phase 57 lineage).

**XFD-39 Bounded resumable backfill per derived plane (dry-run default)** · planes: databend,qdrant,clickhouse,iceberg · flag: per-plane modes
Acceptance: Given --dry-run, when backfill plans, then rows and ranges are listed and nothing writes; a resumed run never duplicates a content hash.
Proof: resume-after-interruption test.

**XFD-40 Consistency error budgets per data class** · planes: observability,router · flag: report-only
Acceptance: Given mismatch and lag counters, when SLOs compute, then each data class shows budget remaining and burn state next to availability.
Proof: SLO catalogue tests beside existing plane objectives.

### Phase 133 — Observability: OpenTelemetry and Apache Superset (XFD-41…50)

**XFD-41 OTEL traces for gated plane calls (payload-free)** · planes: observability,all planes · flag: `OTEL_EXPORTER_OTLP_*` (exists)
Acceptance: Given an exporter set, when a plane call runs, then one span carries plane, op class and outcome enum — never payloads, URLs, or keys.
Proof: span-shape test with in-memory exporter.

**XFD-42 OTEL metrics: outbox depth, breaker state, sync lag** · planes: observability · flag: `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` (exists)
Acceptance: Given planes running, when metrics scrape, then gauges for depth/breaker/lag exist with bounded label sets.
Proof: metrics-shape test; label-cardinality assertion.

**XFD-43 trace_id correlation column on agent_events (additive migration)** · planes: index (Postgres),observability · flag: expand-only migration
Acceptance: Given the expand migration applied, when events write, then trace_id is stamped when present and null-safe everywhere; rollback is contract-step only.
Proof: migration up/down test on scratch Postgres.

**XFD-44 Superset twin deployment record (digest-pinned, read-only)** · planes: superset,databend,clickhouse · flag: `SUBSTRATE_SUPERSET` (new, default off)
Acceptance: Given the twin up, when health is probed, then Superset answers read-only against derived stores and holds no substrate truth.
Proof: twin smoke; config-review checklist in docs.

**XFD-45 Superset datasets as code over wh_* views** · planes: superset,databend · flag: none (repo artifacts)
Acceptance: Given CI, when dataset YAML is checked, then every dataset SQL name resolves to a real wh_* view or table in the sync DDL.
Proof: static dataset-vs-DDL test.

**XFD-46 Fabric dashboards as code (health, recall latency, ledger)** · planes: superset · flag: none (repo artifacts)
Acceptance: Given the import script --dry-run, when dashboards are diffed, then drift vs repo JSON is listed and nothing imports.
Proof: dry-run import test with fake Superset API.

**XFD-47 Superset role mapping from substrate principals (deny by default)** · planes: superset,gateway identity · flag: `SUBSTRATE_SUPERSET`
Acceptance: Given an unknown principal, when Superset authorizes, then only aggregate views are visible and raw tables are refused.
Proof: role-matrix test; deny-case fixtures.

**XFD-48 Superset alert bridge onto fabric alert subjects** · planes: superset,nats · flag: `SUBSTRATE_NATS + SUBSTRATE_SUPERSET`
Acceptance: Given a Superset alert fires in twin, when the webhook lands, then exactly one fabric.alert.* event publishes with counts only.
Proof: webhook-to-publish test with fake plane.

**XFD-49 Embedded ops views without auth bypass** · planes: superset · flag: `SUBSTRATE_SUPERSET`
Acceptance: Given an embedded view, when rendered, then it requires the same substrate identity as the API and announces status changes accessibly.
Proof: identity-required test; a11y checklist record.

**XFD-50 Superset query smoke inside verify (twin-gated)** · planes: superset · flag: twin-only
Acceptance: Given no Superset configured, when verify runs, then the smoke skips clean; configured in twin, one dataset query must return rows.
Proof: verify wiring test both ways.

### Phase 134 — State machines: scoped XState + FSM interop (XFD-51…60)

**XFD-51 ADR: core FSM stays F22 contracts; XState is UI-only** · planes: loops (F21/F22),ui · flag: none (decision record)
Acceptance: Given the ADR, then backend loops, claims and phase gates provably keep F22 contracts and XState appears in no server package dependency graph.
Proof: ADR + architecture-fitness rule test.

**XFD-52 Loop-run lifecycle machine for the ops UI** · planes: ui,loops · flag: UI build only
Acceptance: Given loop events queued/running/paused/done/failed, when the machine consumes them, then the UI state matches the server truth at every step.
Proof: component tests driving the real machine with event fixtures.

**XFD-53 Plane-status machine mirroring fabric status enums exactly** · planes: ui,fabric status · flag: UI build only
Acceptance: Given status rows unknown/ok/degraded/unavailable/unconfigured, when the machine renders, then no sixth state can be constructed.
Proof: exhaustiveness test against the status enum source.

**XFD-54 F22 contract to XState skeleton codegen (test-only)** · planes: ui,fsm-contract · flag: none (build-time)
Acceptance: Given a published F22 contract, when codegen runs in test, then the generated machine accepts exactly the contract transitions and rejects others.
Proof: golden-fixture codegen test.

**XFD-55 Machine graph snapshots committed and diff-gated** · planes: ui · flag: none (CI check)
Acceptance: Given a machine change, when CI runs, then the committed graph JSON diff is reviewed as part of the PR or the check fails.
Proof: snapshot check test.

**XFD-56 Actor lifecycle bound to component lifetime** · planes: ui · flag: UI build only
Acceptance: Given unmount, when actors stop, then no timers or subscriptions leak (asserted by test double counts).
Proof: mount/unmount actor-count test.

**XFD-57 Status announcements via aria-live from machine state** · planes: ui · flag: UI build only
Acceptance: Given a state transition, when the UI renders, then assistive tech receives the polite announcement and focus is never stolen.
Proof: a11y test with live-region assertions.

**XFD-58 XState dependency pin, bundle budget, server-import ban** · planes: ui,architecture-fitness · flag: none (static checks)
Acceptance: Given any import of xstate outside the UI package, when fitness checks run, then they fail; bundle size stays under the recorded budget.
Proof: fitness rule + budget check in verify.

**XFD-59 UI replay from server event sequence (no client truth)** · planes: ui,loops · flag: UI build only
Acceptance: Given a reconnect, when the UI replays from the server seq, then machine state converges to server state with no client-invented transitions.
Proof: replay convergence test with dropped-event fixture.

**XFD-60 XState exit criteria: unused surface closes features as rejected** · planes: ui · flag: none (decision record)
Acceptance: Given no shipped UI surface consumes a machine by the phase audit, then its features close as rejected-with-record and the dependency is removed, not kept.
Proof: audit checklist item with dated verdict.

### Phase 135 — Derived planes promotion and devnet ledger events: Qdrant, Redpanda, ClickHouse, Solana devnet (XFD-61…70)

**XFD-61 NF21 completion: recall-telemetry producer wired end to end** · planes: clickhouse,recall · flag: `SUBSTRATE_CLICKHOUSE`
Acceptance: Given recall telemetry flowing, when the producer runs, then rows land in the twin ClickHouse table with the v1.18 schema; the producer-only partial is closed.
Proof: producer-to-twin test; v1.18 audit addendum.

**XFD-62 Qdrant live twin smoke against the fake-port contract** · planes: qdrant,tei · flag: `SUBSTRATE_QDRANT`
Acceptance: Given the twin, when create/upsert/search run, then results match the conformance fake contract including dimension refusal.
Proof: live-twin test, skipped clean when unconfigured.

**XFD-63 Redpanda topics as code with lag rows** · planes: redpanda · flag: `SUBSTRATE_REDPANDA`
Acceptance: Given topic definitions in repo, when provisioning --dry-run runs, then fabric-* topics and lag expectations are diffed and nothing is created.
Proof: provisioning dry-run test + lag-row unit test.

**XFD-64 ClickHouse migrations expand/contract with twin rollback proof** · planes: clickhouse · flag: `SUBSTRATE_CLICKHOUSE`
Acceptance: Given a migration pair, when applied then rolled back in twin, then schema returns byte-identical and the read-only guard holds throughout.
Proof: migration round-trip test.

**XFD-65 Hybrid recall router v2 gated by plane health** · planes: router,qdrant,lightrag,anda · flag: per-plane modes
Acceptance: Given a plane row unavailable, when recall routes, then that store is skipped with reason recorded and results still carry provenance.
Proof: router health-gating tests incl. all-degraded case.

**XFD-66 Devnet anchor job restored as an event producer** · planes: ledger,greptime,solana-devnet,nats · flag: SUBSTRATE_NATS (exists); anchor job operator-installed
Acceptance: Given the hourly anchor job runs, when an hour is anchored or fails, then exactly one fabric.ledger.anchor.sent or fabric.ledger.anchor.failed envelope is published with hour, root, count and tx signature only (dedupeKey = hour root); with SUBSTRATE_NATS off the job behaves as today.
Proof: anchor-run tests with fake RPC and fake NATS port; host record of first anchored hour after restore.

**XFD-67 Anchor gap alert and backfill plan for hours after 2026-11-28** · planes: ledger,greptime,solana-devnet,fabric status · flag: report-only
Acceptance: Given the newest anchors row is older than two hours, when fabric status is read, then it shows the gap in hours and emits fabric.alert.anchor.gap with counts only; the reanchor plan for the gap is produced dry-run and nothing is sent.
Proof: loop-anchor-economics and reanchor-plan tests; dry-run plan output for the real gap.

**XFD-68 Iceberg ledger_periods carry the devnet anchor verdict** · planes: iceberg,greptime,solana-devnet · flag: SUBSTRATE_ICEBERG (new, default off)
Acceptance: Given an anchored hour, when ledger_periods is written, then the row holds tx signature, cluster=devnet and verdict (anchored, pending, unanchored, reset-suspected) joined from the anchors table, and a mainnet URL is refused by the existing devnet guard.
Proof: iceberg writer unit tests over fixtures; twin read-back query.

**XFD-69 Anda decision ledgering events with devnet receipt read-back** · planes: anda-nexus,solana-devnet,nats · flag: SUBSTRATE_ANDA_LEDGER_SUBMIT (exists, default off)
Acceptance: Given a threshold-passing Nexus decision, when it is ledgered on devnet, then fabric.anda.decision.ledgered carries the decision id and tx signature and a read-back confirms the memo; refusal or RPC failure publishes .failed with a reason enum and never retries a send.
Proof: ledger-decision and wiring tests with fake RPC and fake NATS port.

**XFD-70 v1.18 archive unblock record (NF21 closure path)** · planes: planes audit · flag: none (planning artifact)
Acceptance: Given XFD-61 evidence, then the v1.18 audit addendum either closes NF21 or carries it explicitly; Archive held is never silently dropped.
Proof: audit addendum file diff-reviewed like prior addenda.

### Phase 136 — Memory fabric cross-plane recall (XFD-71…80)

**XFD-71 MF16: minimal Nexus exact-read port spec + owner decision** · planes: anda-nexus · flag: `SUBSTRATE_ANDA_*` (exists)
Acceptance: Given the spec, then the owner either approves an exact-read API slice or waives v1.17 condition 3 in writing; the lane tally is never fabricated.
Proof: decision record linked from STATE.md v1.17 section.

**XFD-72 Recall fan-out budgets with merged provenance** · planes: anda,hindsight,lightrag,greptime · flag: per-plane modes
Acceptance: Given per-plane deadlines, when fan-out runs, then late planes are marked timed-out (never ok) and merged results keep plane+id provenance.
Proof: deadline-injection fan-out tests.

**XFD-73 Anda Space provisioning plan command (dry-run diff)** · planes: anda · flag: `SUBSTRATE_ANDA_DOCS` lineage
Acceptance: Given desired spaces sub-<surface> + sub-shared, when plan runs, then create/refuse diffs print and nothing provisions without operator apply.
Proof: plan-diff test with fake Nexus port.

**XFD-74 Hindsight bank to Anda Space mapping registry + drift check** · planes: hindsight,anda · flag: report-only
Acceptance: Given the registry file, when drift check runs, then unmapped banks/spaces are listed and cross-scope access stays default-deny.
Proof: registry drift test.

**XFD-75 LightRAG LLM-mode decision executed or stay-naive recorded** · planes: lightrag · flag: `SUBSTRATE_LIGHTRAG_QUERY_MODE`
Acceptance: Given the operator LLM decision, then either graph/hybrid criteria execute in a bounded window or naive-only is re-recorded with a review date.
Proof: decision record update in docs/data-planes.md lineage.

**XFD-76 Greptime recall-leg promotion gate (shadow counts to enforce)** · planes: greptime,router · flag: `SUBSTRATE_RECALL_GREPTIME`
Acceptance: Given shadow counts over the soak window, when enforce is set, then boot requires the recorded evidence row or refuses with the variable named.
Proof: gate unit tests mirroring MF7 closure pattern.

**XFD-77 Cross-plane dedupe/rerank on content-hash join keys** · planes: anda,hindsight,lightrag · flag: per-plane modes
Acceptance: Given the same memory in three planes, when recall merges, then one cited result survives with all three provenances attached.
Proof: conflicting-fixture merge tests (Phase 57 lineage).

**XFD-78 Freshness-aware recall weighting from sync-lag rows** · planes: recall,databend · flag: report-only weighting
Acceptance: Given a stale plane result, when merged, then it is down-weighted and flagged stale in provenance instead of silently ranked equal.
Proof: stale-fixture ranking tests.

**XFD-79 Golden-question recall eval (report-only, twin)** · planes: recall,lightrag,anda · flag: twin-only
Acceptance: Given the golden set, when eval runs in twin, then per-plane hit counts report and a regression vs baseline is a labeled finding, not a silent pass.
Proof: eval harness test with fixed fixtures.

**XFD-80 Provenance export extended to memory recall answers** · planes: recall,docs_search · flag: none (contract extension)
Acceptance: Given a memory answer, when exported, then each source carries plane, id, commit/file ref and hash within the existing size caps.
Proof: export-shape tests incl. oversize refusal.

### Phase 137 — Security, governance and cost (XFD-81…90)

**XFD-81 Cloud egress allowlist doc + placement boot warnings** · planes: all cloud planes · flag: placement policy (XFD-22)
Acceptance: Given a local-only class routed to cloud by misconfig, when boot validates, then it warns/refuses per policy before any connection.
Proof: boot-validation tests.

**XFD-82 Cloud credential rotation runbook rehearsed in twin** · planes: all cloud planes,r2 · flag: operator-run
Acceptance: Given rotated twin credentials, when services restart, then health returns green and the old credential is rejected — recorded like the 2026-11-16 rotation.
Proof: timed rotation record; secrets by env name only.

**XFD-83 Per-plane R2 keys: least-privilege bucket policies as code** · planes: r2,iceberg,ledger · flag: `SUBSTRATE_R2_*`
Acceptance: Given policy files, when checked, then archive/iceberg/backup keys each scope to their prefix and cross-prefix denial is proven in twin.
Proof: policy-shape test + twin denial probe.

**XFD-84 No second user system: Superset/Spacetime auth = substrate identity** · planes: superset,spacetimedb · flag: per-service flags
Acceptance: Given a principal unknown to substrate, when any new service authorizes, then access is denied by default with an audit record.
Proof: deny-by-default tests per service.

**XFD-85 Per-plane usage showback rows (counts/bytes, no invented prices)** · planes: observability,all planes · flag: report-only
Acceptance: Given traffic, when status gathers, then per-plane request/byte counters appear; currency math is never fabricated in repo surfaces.
Proof: showback-row unit tests.

**XFD-86 Data-residency inventory command (authoritative vs derived)** · planes: all stores · flag: report-only
Acceptance: Given placement policy, when inventory runs, then every store is classified authoritative/derived and cloud egress per class is listed.
Proof: inventory test against router matrix.

**XFD-87 Digest-pin inventory for every container plane** · planes: infra (all containers) · flag: none (repo artifact)
Acceptance: Given the pin list, when checked, then every prod/twin image reference is digest-pinned exactly as the Databend unit precedent.
Proof: static pin-scan test over infra units.

**XFD-88 Audit-record completeness for cloud-plane calls + CI secret scan** · planes: audit,all cloud planes · flag: per-plane modes
Acceptance: Given a cloud call, when audit is inspected, then a record exists with outcome enum and no secret text; CI secret scan stays green.
Proof: audit-completeness tests + scan in verify.

**XFD-89 Retention/TTL table per plane with dry-run expiry** · planes: ledger,r2,iceberg,derived planes · flag: per-plane gates
Acceptance: Given the retention table, when expiry --dry-run runs, then candidates per plane list with gate state and nothing deletes.
Proof: dry-run tests incl. archive-gate refusal case.

**XFD-90 Runbooks: cloud-down, R2-down, catalog-down** · planes: docs/runbooks · flag: none (docs)
Acceptance: Given each failure mode, then a runbook names detection, flag-off rollback, and the exact status rows to read — linked from substrate-red.
Proof: link/coverage check in docs golden test.

### Phase 138 — Quality gates and delivery (XFD-91…100)

**XFD-91 Verify extensions twin-gated for every new plane** · planes: scripts/verify.ts · flag: twin-only
Acceptance: Given a plane unconfigured, when bun run verify runs, then its live tests skip clean and the summary says skipped — never a false pass.
Proof: verify-summary fixture tests both ways.

**XFD-92 tsc-strict and Biome ratchets with zero new suppressions** · planes: all packages · flag: none (gates)
Acceptance: Given the phase diff, when tsc strict and biome lint run, then error-any/non-null baselines only shrink and no new suppression comments appear.
Proof: gate outputs attached to the phase PR; baseline diff check.

**XFD-93 Architecture-fitness rules for planes, UI deps, CLI boundary** · planes: architecture-fitness · flag: none (static checks)
Acceptance: Given a plane file outside planes/ or xstate imported by mcp-server, when fitness runs, then it fails; existing R2 (CLI boundary) rule still passes.
Proof: fitness tests with planted violations.

**XFD-94 Flag-registry completeness for every new env var** · planes: flag-registry,config-reference · flag: `SUBSTRATE_* / OTEL_*`
Acceptance: Given a new env read anywhere, when the registry scan runs, then a documented flag-registry row exists and config-reference regenerates clean.
Proof: registry scan test + generated-docs diff check.

**XFD-95 Docs revision: data-planes, observability, runbooks for XFD estate** · planes: docs · flag: none (docs)
Acceptance: Given the merged phases, then data-planes.md supersedes the 2026-09-30 table row-by-row and every new plane has a wiring row with env names only.
Proof: docs-golden + link checks in verify.

**XFD-96 One phase = one PR with proof-command template** · planes: delivery · flag: none (process)
Acceptance: Given a phase diff, then its PR merges to main only at Muse Review 5/5 with every required CI check green (auto-merge may be armed) per repo AGENTS.md, is sized to one phase, and its body lists the exact verify commands and results.
Proof: PR template file + this catalogue as the worked example.

**XFD-97 CI matrix pin: Bun 1.4.0, uv Python suites, phase-close check** · planes: ci · flag: none (CI)
Acceptance: Given a phase PR, when CI runs, then frozen install, tsc, bun test, uv Python suites and check:phase-close execute at pinned versions from AGENTS.md.
Proof: CI run links recorded per PR; local bun run verify mirrored.

**XFD-98 Linear, Notion, commit and PR identity sync with read-back** · planes: linear,notion,github · flag: none (process)
Acceptance: Given created rows, when sync verifies, then Linear ids appear in commits, Notion status mirrors parent state, and a row query reads back every id.
Proof: read-back query output attached; unmatched ids fail the audit.

**XFD-99 Milestone audit generated from the catalogue JSON** · planes: planning · flag: none (generator)
Acceptance: Given the JSON source, when the audit generator runs, then counts per phase/flag/proof and open HITL items reproduce the audit draft byte-stable.
Proof: generator test: regenerated audit matches committed draft.

**XFD-100 Closeout: v1.17/v1.18 archive decisions executed or carried explicitly** · planes: planning,STATE,ROADMAP · flag: none (governance)
Acceptance: Given MF16 and NF21 end states, then archives run or an owner override record carries them with reasons — STATE/ROADMAP never claim COMPLETE over open conditions.
Proof: closeout record diff; audit conditions checked line by line.

## 6. Linear + Notion programming map (post-Q1/Q7 state, 2026-12-21)

Hierarchy (Linear = authoritative, per v1.16/v1.18 precedent) and execution state:

- **1 parent:** `v1.19 XFD — Cross-resource data & event fabric (100 features)` in spectrumwebco (SWC) — created as **SWC-670**.
- **10 phase sub-issues:** phases 129–138 (one per §5 group) — created as **SWC-671…SWC-680**.
- **100 feature sub-issues:** XFD-01…XFD-47 created as **SWC-681…SWC-727** (IDs in each feature's JSON `linear` field); XFD-48…XFD-100 have no Linear issue yet — the workspace's active-issue limit stopped creation at XFD-47. When the limit lifts, create them via CSV bulk import of `cross-resource-fabric-100.csv` (columns: id, title, phase, group, planes, flag_default, acceptance, proof, milestone), parented to their phase issue, and record the returned IDs in the JSON `linear` fields.
- **Notion:** one row per feature mirroring Linear (columns: XFD ID, Title, Phase, Linear ID, Status, PR, Proof) — not yet created; the workspace is restricted. Prior pattern: Task status `Implementing` at kickoff; read-back row query verifies every ID exists (STATE Wave-7 record).
- **Commits/PRs:** Linear ID in every commit subject (existing `SPE-#####` pattern); one PR per phase (XFD-96), merging to main per Q7/`AGENTS.md` only at Muse 5/5 with all required CI green (auto-merge may be armed).

**Remaining host steps:** the initial sandbox run created no tracker rows (no `gh`, no `mcp-linear`/`mcp-notion` binaries or credentials there, `which` verified 2026-12-21); the SWC-670/SWC-671…SWC-680/SWC-681…SWC-727 creation above was host-side after Q1. Still to do host-side: create XFD-48…XFD-100 when the workspace limit lifts (record IDs read-back-verified, per the read-back precedent), then create/mirror Notion rows and read back, then open the catalogue draft PR.

## Appendix A — Regenerate CSV from JSON (host, python3)

```bash
python3 - <<'PY'
import json, csv, pathlib
d = pathlib.Path('.planning/issue-programming')
data = json.loads((d/'cross-resource-fabric-100.json').read_text())
assert len(data['features']) == 100
with open(d/'cross-resource-fabric-100.csv','w',newline='') as fh:
    w = csv.writer(fh)
    w.writerow(['id','title','phase','group','planes','flag_default','acceptance','proof','milestone'])
    for f in data['features']:
        w.writerow([f['id'],f['title'],f['phase'],f['group'],f['planes'],f['flag'],f['acceptance'],f['proof'],data['milestone']])
print('rows:', len(data['features']))
PY
```

JSON `linear` contract (optional key): XFD-01…47 carry a `linear` string (SWC-681…SWC-727); XFD-48…100 omit the key, which consumers/generators (e.g. XFD-98/XFD-99 sync/audit tooling) must treat as `null` (no Linear issue yet) — see the `feature_linear_contract` field in the JSON `linear` object. Add the SWC id as the feature's `linear` string when its issue is created.

Per-phase proof commands (repo pins): `bunx tsc --noEmit`, `bun test` (focused suites first), `bun run verify`, `bun run check:phase-close`, `bun run lint`. Live/twin tests skip clean when unconfigured; a skip is reported as skipped, never as pass.

## Appendix B — HITL blocking questions (Q1 and Q7 answered 2026-12-21; catalogue stays PROPOSED pending Q2–Q6 and Q8)

- **Q1 Tracker parent.** Approve: new SPE Linear parent + 10 phase sub-issues + 100 feature sub-issues, Notion mirroring with status `Implementing`? Which Notion database? *(Recommendation: yes, v1.16/v1.18 pattern.)* **Answered 2026-12-21:** Linear team spectrumwebco (SWC) — parent SWC-670, phases SWC-671…SWC-680, features SWC-681…SWC-727 for XFD-01…XFD-47 (XFD-48…XFD-100 pending the workspace active-issue limit); Notion rows wait (workspace restricted). See §6 and Appendix C.
- **Q2 Cloud accounts, regions, cost.** Do TimescaleDB Cloud, DragonflyDB Cloud, Databend Cloud, SpacetimeDB Cloud accounts exist? Which regions? Monthly spend cap? Who provisions (repo rules: operator-run only; agents never buy)? Is any authoritative data allowed off-VPS, or derived-only to cloud strictly? *(Recommendation: derived-only, XFD-22 local-only default for ledger/index/coordination.)*
- **Q3 Cloudflare R2 + Iceberg catalog.** R2 bucket(s) and per-plane keys provisioned by operator into the substrate env (names only in repo)? Catalog choice: self-hosted REST catalog on VPS vs hosted? *(Recommendation: self-hosted catalog in twin first, XFD-12 ADR before any prod unit.)*
- **Q4 Superset hosting + auth.** Same VPS (digest-pinned container) read-only over Databend/ClickHouse derived stores? Auth via substrate principals only (XFD-47/84)? *(Recommendation: yes.)*
- **Q5 XState scope.** Confirm: core loops/claims/phase-gates stay on F22 contracts; XState only for ops-UI state (XFD-51), removable via XFD-60 if no UI ships? Or reject XState entirely? *(Recommendation: confirm UI-only.)*
- **Q6 Sequencing vs MF16.** Run v1.19 planning now while v1.17 archive is held on MF16 (v1.18 already shipped past it), or require MF16 exact-read slice / waiver first (XFD-71)? *(Recommendation: proceed; MF16 decision is XFD-71, not a gate on planning.)*
- **Q7 Merge policy conflict.** Repo `AGENTS.md` desk rules say **draft PR only, no merge**, Greptile gate blocks merge-ready claims. Your brief says merge to main via PRs at 5/5. Confirm override reading: agents open draft PRs; merge happens only after Greptile 5/5 + green CI, by operator merge or explicit instruction — 5/5 can never be promised in advance? *(Recommendation: confirm.)* **Answered 2026-12-21:** `AGENTS.md` desk rules now allow merge to main at Muse 5/5 with all required CI green (owner ruling 2026-12-21, replacing the draft-PR-only rule).
- **Q8 Live windows.** Approve bounded operator-run live windows for NATS promotion (XFD-06), Dragonfly/Databend live paths still open from v1.17, and R2/Iceberg twin→prod steps — each with flag-off rollback? *(Recommendation: approve per-phase, recorded in STATE.)*

## Appendix C — Run record (2026-12-21)

- Detached HEAD at `00964786` (#409). Working tree already carried unrelated untracked files (`.wt/`, `.f14-patch.py`, `.gsd/`, …) — untouched.
- Verified absent from this sandbox: `docker`, `gh`, `mcp-linear`, `mcp-notion`, `mcp-greptile`, `omp-plugin/` scripts. Verified present: git, node, bun, python3.
- No Linear/Notion/PR/cloud writes attempted. No existing phase renumbered. MF16, NF21, and operator-gated phases 46/61/66/67/68/71/74/76/77/78 unchanged.
- 2026-12-21 host review (Duet thread): XFD-66…69 replaced (generic plane hygiene) with Solana devnet ledger-event features, since no feature covered the devnet ledger and anchoring has stopped. Inventory rows for Solana, Anda, Dragonfly and NATS corrected from host read-back (systemd units, container list, env variable names only, Greptime `anchors` count). Catalogue rebased onto `origin/main` `f103ad02` (phases 129+ still free). JSON parses (100 features, unique IDs, 10 per phase); CSV regenerated from JSON; `bun run check:phase-close` passes (240 tests).
- 2026-12-21 tracker (owner answers Q1, Q7): Linear team spectrumwebco (SWC). Created parent SWC-670, phase issues SWC-671…SWC-680, and feature issues SWC-681…SWC-727 for XFD-01…XFD-47 (47 features); the workspace's active-issue limit stopped creation at XFD-47, so XFD-48…XFD-100 have no Linear issue yet. IDs are in the JSON `linear` fields. Notion rows wait: the workspace is restricted. Merge rule: AGENTS.md now allows merge to main at Muse 5/5 with all required CI green.
