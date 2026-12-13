# ADR 0018: v1.14 feature wave over the derived warehouse (F1–F18)

- **Status:** Accepted (decision recorded; Phase 109 W1–W5 implement it — no authoritative store changes role, no Anda or Hindsight writes, F2/F3 default `off`)
- **Date:** 2026-12-13
- **Tickets:** Phase 109 (Databend & Anda features, v1.14); Linear parent SPE-47878 (W1 SPE-47879, W2 SPE-47880, W3 SPE-47881, W4 SPE-47882, W5 SPE-47883); predecessors SPE-47693 (v1.12), SPE-47816 (v1.13)
- **Deciders:** Operator HITL decisions recorded in `.planning/phases/109-databend-anda-features/CONTEXT.md` and `.planning/STATE.md` (v1.14 section): `expand18`, `quota_manual`, F2/F3 default-off shadow, F12 installed live post-merge
- **Affects:** the warehouse gains `wh_hindsight_bank_stats`, `wh_anda_settlements` and views `wh_v_anchor_coverage`, `wh_v_anda_recall_trend`, `wh_v_error_burn`, `wh_v_resource_usage`, `wh_v_graph_blocked`; new flags `SUBSTRATE_WAREHOUSE_BRIEF`, `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` (`off|shadow|enforce`, default `off`); `warehouse_search` opts `{surface, kind}`; coverage gains optional `docsStale`; CLI `substrate warehouse`; staged units `substrate-databend-backup.service` / `.timer` (installed live post-merge). No authoritative-store, Anda/Hindsight write-path, nexus/graph-store, or deployment changes in-wave.
- **Supersedes:** nothing. Extends ADR 0016 (derived warehouse), ADR 0017 (Anda direct read-only source) — both stand unchanged; see Rejected alternatives.

## Context

ADR 0016 made Databend a derived, fail-open warehouse over the v1.12 estate;
ADR 0017 added the graph/phase estate and Anda as a direct **read-only**
sync source (13 tables + 5 views, `SUBSTRATE_DATABEND_FRESHNESS_S`,
`warehouse_search` opts `{surface}`). Two gaps remained for v1.14:

1. **Coverage-shaped questions still fanned out.** Hindsight bank health,
   Anda settlements and recall trend, anchor-hour coverage, error burn,
   resource growth, and blocked graphs each had a plane-side answer, but no
   single SQL surface where they could be joined to events/memory/graph
   rows — and no governance views that name gaps instead of hiding them.
2. **Warehouse reads were all-or-nothing.** The warehouse could be queried
   by operators, but the brief and `memory_search` — the two surfaces every
   agent reads first — never benefited from it. Making them warehouse-backed
   by default would silently change bytes every surface depends on; never
   trying it at all would waste the one estate that joins all planes.

The operator settled the v1.14 shape by HITL (recorded in the Phase 109
CONTEXT): all eighteen features land (`expand18`); the two warehouse read
flags ship **default `off`** in `off|shadow|enforce` modes
(F2/F3 default-off shadow); the backup units are staged in-wave and
**installed live post-merge** (F12); review attempts Code Actions first
with a quota-manual fallback (`quota_manual`).

## Decision

### 1. The v1.14 estate: two tables, five views, same sync rules

Every new table carries `content_hash STRING` + `ingested_at TIMESTAMP`,
dedupes by `content_hash`, is recorded per run in `wh_sync_runs`, and is
synced redactor-first through the existing plane clients only — Hindsight
through `planes/hindsight.ts`, Anda through `planes/anda.ts`. The sync
script stays free of store-specific literals (reads go through
`planes/databend-sources.ts`, per the store-lock textual rules):

| Table | Source of truth | Content (confirm at join) |
|---|---|---|
| `wh_hindsight_bank_stats` | Hindsight, read-only via its plane client | per-bank stats for the configured banks (F1) |
| `wh_anda_settlements` | Anda, direct read-only source via its plane client | Anda settlement records in the synced scope (F4) |

Views are derived twice over — cheaper reads, never new truth (names are
the contract; projections confirm-at-join): `wh_v_anchor_coverage` (F6),
`wh_v_anda_recall_trend` (F5), `wh_v_error_burn` (F7),
`wh_v_resource_usage` (F8), `wh_v_graph_blocked` (F9). Views are created
by the sync after their source tables land, in the same run.

Source-down honesty extends ADR 0017's A4 shape to the new leg: Hindsight
or Anda unconfigured/unavailable ⇒ its table syncs zero rows for that run
with an honest `wh_sync_runs` status; a warehouse-sourced answer is
labelled derived-from-warehouse with its `ingested_at`, never presented as
a live source answer.

### 2. F2/F3: warehouse reads behind default-off shadow flags

`SUBSTRATE_WAREHOUSE_BRIEF` (brief warehouse section) and
`SUBSTRATE_WAREHOUSE_MEMORY_MERGE` (`memory_search` warehouse merge) are
warehouse-plane flags with mode `off|shadow|enforce`, **default `off`**:

- `off` (and unset/invalid): served bytes are byte-identical to v1.13.
  This is the shipped default and the rollback position.
- `shadow`: the warehouse read runs, would-include/would-merge counters
  move (F17), served bytes do not change. Shadow is how an operator earns
  evidence before enforce.
- `enforce`: warehouse lines are served, deduped against authoritative
  hits, each labelled derived-from-warehouse with `ingested_at` (F17).
  Any warehouse error degrades fail-open to today's answer.

Both reads land with `flag-registry.ts` rows owned by the registry lane
(code lanes list the reads; registry-adjacent files are not edited in the
same change). Warehouse data never becomes authoritative under `enforce`:
provenance labelling is permanent, and the authoritative planes keep
their existing paths untouched.

### 3. Query-surface growth: `kind`, `docsStale`, fabric

- **Search:** `warehouse_search` opts become
  `{surface?: string, kind?: "memory"|"event"|"resource"|"doc"}` (`kind`
  names the warehouse table family: `wh_memory`, `wh_events`,
  `wh_resources`, `wh_docs`). Both unset is byte-identical to v1.13;
  filter values pass through the pure SQL builders only.
- **Coverage:** `warehouse_coverage` / `coverage()` gain optional
  `docsStale?: number` (stale `wh_docs` count under the D5 freshness
  bound — confirm-at-join fallback when unset). Additive and honest:
  absent when it cannot be computed, never a fabricated zero.
- **Fabric:** the `databend` row reports the full 15-table + 10-view
  estate with per-table freshness, and stays `unconfigured` — never
  `ok` — with `DATABEND_URL` unset.

### 4. Operator surface: CLI, prune, backup units, parity

- **CLI:** `substrate warehouse` gains `sync` (incl. `--dry-run`),
  `status`, `coverage`, `prune` — delegating to the databend plane client
  (no second SQL path; store-lock clean). Dry-run writes nothing.
- **Prune (F14):** dry-run lists, real run deletes only listed derived
  artefacts (old backup tarballs / unreachable derived rows — scope
  confirm-at-join); the volume and live tables are never pruned without
  the fresh §6 backup. Drop-and-resync remains the nuclear relief path.
- **Backup (F12):** `substrate-databend-backup.service` / `.timer` are
  staged in-wave (tar + sha256 of `databend-data`, digest recorded) and
  **installed live post-merge by the orchestrator** — enable + one manual
  pass + digest in STATE.md closes F12; until then it is pending, not
  passed.
- **Parity (F15):** the runbook §12 procedure compares per-table counts +
  newest `ingested_at` (+ spot content-hash) warehouse-vs-source,
  report-only, naming drift instead of repairing it.

### 5. Ship and proof posture

No deploy and no unit install in-wave. Review attempts Code Actions
first; on quota exhaustion the manual-merge-on-green-CI path applies
with the skip recorded (`quota_manual`) — a review that did not run is
never recorded as a pass. Post-merge, the orchestrator installs the
backup units live, then re-proves the estate (sync, view SELECTs, rebuild
drill, parity run, fabric row) against the live loopback container and
records it in STATE.md; until then v1.14 live claims are
`pending post-merge proof`.

## Consequences

- Cross-plane questions (bank health next to memory rows, settlements next
  to decisions, blocked graphs next to phase state) become single SQL
  reads; gap-shaped questions (missing anchor hours, stale docs, error
  burn) become named views/fields instead of manual diffs.
- **F2/F3 make provenance load-bearing in the two hottest read paths.**
  Any consumer of a brief or search answer must propagate the
  derived/dated labelling; a future caller that drops it reintroduces
  exactly the confusion the A4/F17 honesty rules exist to prevent. That
  would be a new ADR, not a clean-up.
- Shadow-first flags mean the warehouse read path can be exercised with
  zero byte risk — but also that `enforce` stays an operator decision
  with evidence requirements (counters, latency), not a flip someone
  makes casually.
- The warehouse grows from 13 to 15 tables and 5 to 10 views on the same
  `databend-data` volume: disk pressure grows, and the relief path is now
  prune-first (F14), drop-and-rebuild second — never endangering a source
  store.
- One more leg to monitor: a Hindsight stats break shows up as honest
  `wh_sync_runs` status + stale labels, not silent zeros (zero rows with
  a live source is a sync gap, per the runbook).
- Backup stops being a manual procedure: a scheduled, digest-recorded
  volume backup exists post-merge — while rebuild-from-sources remains
  the recovery of record (the warehouse is derived).

## Rejected alternatives

- **Per-system 40–80 feature scope — rejected (HITL `expand18`).** A
  broader wave sized per system (40–80 features across planes) was
  considered and rejected: the locked scope is exactly F1–F18 over the
  warehouse estate, where every feature shares one sync contract, one
  runbook, and one proof. Anything beyond the eighteen needs its own
  operator decision and CONTEXT, not silent wave growth.
- **Enforce-by-default shadow flags — rejected (HITL F2/F3 default-off
  shadow).** Shipping `SUBSTRATE_WAREHOUSE_BRIEF` /
  `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` defaulting to `enforce` (or to
  `shadow` presented as harmless) was rejected: the brief and
  `memory_search` bytes are a contract every surface builds on, and a
  warehouse-backed byte must be earned through shadow evidence first.
  Default `off` keeps v1.14 byte-identical to v1.13 until an operator
  opts in.
- **Replacing the nexus/graph stores with warehouse tables — rejected.**
  `wh_anda_*` and the graph tables are rebuildable copies under ADR
  0016's rules; the Anda nexus keeps its own storage, anchoring and
  governance (ADR 0015), and the graph planes keep theirs. Promoting a
  warehouse copy into a truth path would need its own ADR.
- **Anda or Hindsight writes from the substrate — rejected** (reaffirmed
  from ADR 0017): both enter this wave read-only through their plane
  clients. No write-through, no dual-write, no nexus mutation.
- **Installing the backup units in-wave — rejected (HITL F12).** Code
  lanes stage unit files; the live install is the orchestrator's
  post-merge step, so a bad unit can never arm a timer against the live
  volume before review and CI have passed.
- **Deploying in-phase — rejected.** This phase ships code, staged units
  and docs; the orchestrator proves the estate live afterwards (ship
  gate step 3 in PLAN.md). Reaffirms ADR 0017's posture.

## Operator gates (nothing in this ADR crosses them)

- Any Anda or Hindsight write, nexus mutation, or source-flag default
  change.
- Setting `SUBSTRATE_WAREHOUSE_BRIEF` or
  `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` to `enforce` in production without
  the shadow evidence F17 exists to collect (an operator decision, after
  this phase — not a lane decision inside it).
- Publishing any Databend port beyond loopback, or changing the root
  password on a live instance.
- Installing/enabling `substrate-databend-backup.timer` outside the
  orchestrator's post-merge step, or any `DROP DATABASE` / rebuild
  against other than the derived `substrate_warehouse` database (the
  rebuild itself is runbook §12).
- Promoting the warehouse (or any of its copies) into any authoritative
  read path beyond the labelled F2/F3 merges — that would be a new ADR,
  not a flag flip.
- Claiming a Code Actions review result, a backup-install, a parity run,
  or a live proof that has not actually run.
