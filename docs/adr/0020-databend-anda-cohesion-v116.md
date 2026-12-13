# ADR 0020: v1.16 cohesion of the warehouse and the nexus (WH-1..WH-10, NX-1..NX-10)

- **Status:** Accepted (decision recorded; Phase 111 W1–W4 implement it — no authoritative store changes role, no Anda writes, F2/F3 default `off` unchanged, gate-only compliance)
- **Date:** 2026-12-13
- **Tickets:** Phase 111 (Databend & Anda cohesion, v1.16); Linear parent SPE-48201 (W1 SPE-48202, W2 SPE-48203, W3 SPE-48204, W4 SPE-48205 — the SPE-48025-equivalent ship wave); predecessors SPE-47693 (v1.12), SPE-47816 (v1.13), SPE-47878 (v1.14), SPE-48021 (v1.15)
- **Deciders:** Operator HITL decisions recorded in `.planning/phases/111-databend-anda-cohesion/CONTEXT.md` and `.planning/STATE.md` (v1.16 section): `all20`, gate score-or-quota-fallback (enforce the Code Actions score when it runs; quota/infra failure merges on green CI, recorded, never faked), F2/F3 gate-only with no flip
- **Affects:** the warehouse gains tables `wh_sync_dlq`, `wh_anda_formation_queue`, `wh_anda_salience`, `wh_anda_fsm_transitions` and views `wh_v_anda_sessions`, `wh_v_anda_decisions_daily`, `wh_v_swarm_handoffs` (v1.15 spec'd, never built — built here, WH-1), `wh_v_sync_dlq_trend`, `wh_v_graph_progress`, `wh_v_resource_stale`, `wh_v_corpus_lag`, `wh_v_anchor_trend`, `wh_v_handoff_formation`, `wh_v_anda_recall_perf`, `wh_v_anda_settlement_lag`, `wh_v_anda_nexus_trend`; `latency_ms` ALTERs on Greptime + warehouse `anda_recall_runs` (NX-7, feasibility confirm-at-join); cache class `warehouse` (TTL 300, gen `substrate:v1:gen:warehouse`, `warehouseCacheKey(gen,op,argsHash)` from `cache.ts`); journal legs for the formation-queue/salience/FSM-transitions side files; compliance `warehouse-shadow-parity` + `anda-operations-budget` (gauge `ANDA_ERROR_BUDGET_MAX=0.05` in `fabric/types.ts`); probes `warehouseReconciliation` / `andaHindsightAgreement` / `andaLightragOverlap` (parity v3 fields); `WarehouseBriefSnapshot.docsProvenanceMissing` + brief line. Schema totals: **23 tables + 4 ALTERs + 29 views = 57 statements**. No authoritative-store, Anda/Hindsight write-path, nexus/graph-store, cache-infrastructure, or F2/F3-default changes.
- **Supersedes:** nothing. Extends ADR 0016 (derived warehouse), ADR 0017 (Anda direct read-only source), ADR 0018 (v1.14 features, F2/F3 default-off), ADR 0019 (v1.15 specializations) — all stand unchanged; see Rejected alternatives.

## Context

ADR 0016 made Databend a derived, fail-open warehouse; ADR 0017 added
Anda as a direct **read-only** sync source; ADR 0018 added the
Hindsight/Anda settlement legs and the default-off F2/F3 warehouse reads;
ADR 0019 added the specialization estate (chain/cache/FSM snapshots,
prune timer, restore drill, parity extension). Four cohesion gaps
remained for v1.16:

1. **Spec'd ≠ built.** Three v1.15 views (`wh_v_anda_sessions`,
   `wh_v_anda_decisions_daily`, `wh_v_swarm_handoffs`) were contracted
   but never built, and nothing compared the spec'd view set against
   the built one — the estate could claim parity it did not have.
2. **Fast-changing nexus facts had no durable mirror.** Formation
   queueing, salience scoring and FSM transitions lived only as
   producer-side journal lines/ephemeral state; the warehouse could
   answer "what is queued / how salient / how did it transition" only
   by fanning out live, or not at all when the plane was down.
3. **Warehouse reads were unclassed in the cache and unproven in
   shadow.** There was no `warehouse` cache class (no generation to
   expire by), no compliance evidence that F2/F3 shadow bytes match
   their sources, and recall latency was unmeasured end-to-end
   (no `latency_ms` on either store).
4. **Cross-resource agreement was manual.** Warehouse-vs-source,
   Anda-vs-Hindsight and Anda-vs-LightRAG agreement each required
   bespoke SELECT diffs; the sync DLQ was invisible in the warehouse;
   and the Anda operations error budget had no gauge.

The operator settled the v1.16 shape by HITL (Phase 111 CONTEXT): all
twenty features land (`all20` — ten warehouse, ten nexus, cohesive
cross-resource specializations over the same derived mirrors); the
ship gate enforces the Code Actions score when it runs, with the
quota/infra fallback merging on green CI and recorded (never a faked
score); F2/F3 stay default `off` — this wave adds gate evidence
(`warehouse-shadow-parity`), not a flip.

## Decision

### 1. Cohesive cross-resource specializations — same sync rules

Every new table carries `content_hash STRING` + `ingested_at TIMESTAMP`,
dedupes by `content_hash`, is recorded per run in `wh_sync_runs`, and is
synced redactor-first through the existing plane clients only — Anda
through `planes/anda.ts`, Hindsight through `planes/hindsight.ts`, the
cache through its existing bounded reads, journals through their
env-named side files (§2). Scripts stay free of store-specific literals
(registration/view creation only, per the store-lock textual rules).
The joins are the point of this wave: handoffs×formations (NX-6),
Anda×Hindsight agreement (NX-3), Anda×LightRAG overlap (NX-8),
warehouse×sources reconciliation (WH-4) — each a derived read over
derived mirrors, never a new truth path. The warehouse grows to
**23 tables + 4 ALTERs + 29 views = 57 statements** (confirm-at-join
count reconciliation renames nothing).

### 2. Journals as read-only side-file sources

Three producer-owned, append-only journals become read-only sync legs:

- **Formation queue** — `$SUBSTRATE_ANDA_FORMATION_QUEUE_PATH` else
  `/var/lib/substrate/anda-formation-queue.jsonl`, lines
  `{id,surface,action,at}` → `wh_anda_formation_queue` (NX-1).
- **Salience** — `$SUBSTRATE_ANDA_SALIENCE_PATH` else
  `/var/lib/substrate/anda-salience.jsonl`, lines
  `{id,surface,salience,space,at}` → `wh_anda_salience` (NX-2).
- **FSM transitions** — `$SUBSTRATE_ANDA_FSM_TRANSITION_PATH` else
  `/var/lib/substrate/anda-fsm-transitions.jsonl`, lines
  `{from,to,reason,at}` → `wh_anda_fsm_transitions`, with
  `wh_anda_fsm_snapshots` extended by **healthz-loopback sampling**
  only (NX-4).

The env override is the contract: the default path is a fallback, never
a hardcoded sole source. A missing/unreadable journal is an honest
zero-row leg; malformed lines are skipped-and-counted. No lane writes,
truncates, or rotates a journal — the warehouse only ever reads them.

### 3. Cache class `warehouse` — reuse the Dragonfly generation pattern

No new cache infrastructure. The existing Dragonfly cache gains class
`"warehouse"` at **TTL 300**, generation key
`substrate:v1:gen:warehouse`, and the exported helper
`warehouseCacheKey(gen,op,argsHash)` in `cache.ts`. A successful sync
bumps the generation **fail-soft** (a failed bump is logged, never a
sync failure), so warehouse reads expire by generation and by TTL.
Serving stays fail-open: cache down ⇒ uncached read, labelled, byte-identical (WH-2).

### 4. Compliance gate-only: shadow parity + operations budget

- **`warehouse-shadow-parity` (WH-3)** — compares F2/F3 shadow-mode
  warehouse bytes against the source answers they would replace and
  reports the verdict with both counts. It is **gate evidence for a
  future operator decision**: both flags stay `off|shadow|enforce`,
  default `off`; this wave flips nothing and serves no new bytes.
- **`anda-operations-budget` (NX-5)** — gauge
  `ANDA_ERROR_BUDGET_MAX=0.05` in `fabric/types.ts`; the check compares
  the live Anda operations error ratio against it and names
  pass/breach/`unavailable` honestly (Anda down is never a pass).

### 5. Built-means-built: WH_VIEWS parity, parity probes, latency ALTERs

- **WH_VIEWS parity (WH-1)** — the three v1.15-spec'd views are built,
  and every sync compares the spec'd view set to the built set, naming
  any spec-only view as a finding. The v1.15 gap class cannot recur silently.
- **Parity probes v3 (WH-4/NX-3/NX-8)** — `warehouseReconciliation`,
  `andaHindsightAgreement`, `andaLightragOverlap` emit parity-v3 fields
  (per-resource match state, both counts, agreement/overlap verdicts),
  or honest `unavailable` when a side is down.
- **Recall latency (NX-7)** — `latency_ms` on Greptime + warehouse
  `anda_recall_runs` (the named ALTER pair of the 4-ALTER total) feeds
  `wh_v_anda_recall_perf`; pre-ALTER rows are absent/null, never
  0-as-measured. Feasibility is confirm-at-join: an infeasible ALTER
  records a negative finding and lands no fake column.
- **Brief provenance (WH-10)** — `WarehouseBriefSnapshot.docsProvenanceMissing`
  (Lane 3 field) + its brief line, counted from `wh_v_docs_provenance_gap`.

### 6. Unchanged: F2/F3, Anda read-only, honesty, rollback

F2/F3 stay default `off` (no flip this wave — §4). Anda remains
read-only through its plane client and the §2 journals; no nexus
mutations, no writes invented to fill a table. Warehouse-sourced
answers stay labelled derived + dated (ADR 0017 A4 honesty, extended
to the journal legs). Rollback is unchanged: unset `DATABEND_URL`
(zero truth loss); journals are append-only side files whose removal
is optional and never required for rollback.

### 7. Ship and proof posture

W4 (SPE-48205) enforces the Code Actions score **when it runs**; on
quota/infra failure it merges on green CI under the recorded owner
override, and the fallback is recorded — never reported as a passed
review. Deploy, fabric proof, live sync and live journal proofs are
W4 post-merge orchestrator steps; until recorded, v1.16 live claims
are `pending post-merge proof`. SUMMARY scores every feature against
its CONTEXT done-when checks, including any NX-7 negative finding.

## Consequences

- Positive: the spec'd estate is provably the built estate (WH_VIEWS parity); formation/salience/FSM-transition history is queryable when the live plane is down; warehouse reads get class-TTL + generation expiry; F2/F3 have honest shadow evidence to decide on later; recall latency, DLQ trend, graph progress, resource/corpus staleness, anchor trend and settlement lag are each one SELECT; the Anda error budget is a named compliance verdict.
- Positive: journal legs are env-overridable and fail-soft, so producer relocation or a missing file degrades to honest zero rows instead of a broken sync.
- Negative: three new file-format contracts (journal line shapes) must be kept stable by their producers; a shape change silently lands as skipped-malformed counts unless the sync log is watched.
- Negative: the NX-7 ALTER pair touches two stores; if either is infeasible, latency reporting is partially or wholly absent and must be carried as a recorded negative finding, not papered over.
- Negative: parity probes add standing read load against Anda/Hindsight/LightRAG surfaces; they must stay bounded/read-only and report `unavailable` rather than retry-storm a down plane.
- Neutral: warehouse estate counts grow (23 tables + 29 views); fabric/coverage surfacing and the runbook (§14) carry the new estate, and rebuild/drop-resync recreates it by the same runbook path.

## Rejected alternatives

- **Flipping F2/F3 to `enforce` (or shadow-by-default) this wave —
  rejected.** WH-3 exists precisely to earn that decision with
  `warehouse-shadow-parity` evidence first; v1.16 adds mirrors,
  journals, a cache class and probes, not new served bytes. Any flip
  is a separate operator ADR on that evidence.
- **Replacing any authoritative store to unify the estate —
  rejected.** The ledger, index, cache, memory, docs, TEI, Greptime,
  Hindsight and Anda planes keep their roles (ADR 0016/0017/0019 stand);
  cohesion is achieved with derived mirrors and read-only journal legs,
  not a store swap.
- **New cache infrastructure for warehouse reads — rejected.** Class
  `warehouse` reuses the existing Dragonfly generation pattern
  (`substrate:v1:gen:warehouse`, TTL 300, `warehouseCacheKey(gen,op,argsHash)`);
  a second cache would split expiry semantics for no measured gain.
- **Writing journals from the warehouse, or Anda writes to fill the
  journal tables — rejected.** The journals are producer-owned inputs;
  a warehouse-side write path would invert the read-only contract
  (ADR 0017) and invent a second writer for an append-only file.
- **Hardcoding journal paths without the env override — rejected.**
  `$SUBSTRATE_ANDA_FORMATION_QUEUE_PATH` / `$SUBSTRATE_ANDA_SALIENCE_PATH`
  / `$SUBSTRATE_ANDA_FSM_TRANSITION_PATH` are the contract; the
  `/var/lib/substrate/…` defaults are fallbacks only.
- **Sampling FSM snapshots from non-loopback healthz — rejected.**
  Snapshot sampling is loopback-only by contract (NX-4); a
  non-loopback healthz is refused, never sampled quietly.
- **Claiming the ship-gate score on quota failure — rejected.**
  Score-or-quota-fallback means: enforce the score when it runs;
  when quota/infra prevents it, merge on green CI with the fallback
  recorded. A review that did not run is never reported as passed.

## Operator gates (nothing in this ADR crosses them)

- Any Anda or Hindsight write, nexus mutation, or source-flag default
  change — including a write invented to populate a journal table.
- Setting `SUBSTRATE_WAREHOUSE_BRIEF` or
  `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` to `enforce` in production (an
  ADR 0018 operator decision on `warehouse-shadow-parity` evidence;
  unchanged this wave).
- Writing, truncating, or rotating any of the three journal files from
  the warehouse/sync side, or reading them without the env override.
- Sampling FSM snapshots from anything but the loopback healthz surface.
- Adding a second cache tier/store for warehouse reads instead of the
  `warehouse` Dragonfly class + generation pattern.
- Publishing any Databend port beyond loopback, or changing the root
  password on a live instance.
- Running any `DROP DATABASE` against other than the derived
  `substrate_warehouse` (rebuild) and the drill's scratch (restore).
- Promoting the warehouse (or any mirror/journal leg in it) into any
  authoritative read path beyond the labelled F2/F3 merges — that
  would be a new ADR.
- Claiming a Code Actions score, a deploy, a fabric proof, a live
  sync/journal proof, or a probe verdict that has not actually run.
