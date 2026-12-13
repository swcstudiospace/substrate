# Phase 109: Databend & Anda features (v1.14) — Context

**Gathered:** 2026-12-13
**Status:** Ready for planning
**Mode:** Single-pass, non-interactive. All HITL decisions below were
locked by the operator; this file does not re-open them.

## Domain

Phase 109 extends the v1.12 derived Databend warehouse (Phase 107, ADR 0016)
and the v1.13 enhancements (Phase 108, ADR 0017) with eighteen features
F1–F18: two new derived tables, five new views, two opt-in warehouse read
flags (brief and memory merge, both default `off`), a richer search/coverage
contract, a `substrate warehouse` CLI surface with prune, backup units, and a
documented parity procedure. No authoritative store changes role. The
warehouse stays derived and rebuildable by drop-and-resync (runbook:
`docs/runbooks/databend-warehouse.md` §12; ADR 0016, ADR 0017, ADR 0018).

Linear parent: **SPE-47878**. Waves: W1 SPE-47879, W2 SPE-47880,
W3 SPE-47881, W4 SPE-47882, W5 SPE-47883.
Notion v1.14 page: https://app.notion.com/p/435bc1a0c7ae815a9bd4f71c69df6337
Predecessors: SPE-47693 (v1.12 warehouse line), SPE-47816 (v1.13 parent).

Live estate this phase builds on (verified by the orchestrator, not by this
docs lane): Databend v1.2.881 on loopback `127.0.0.1:18000`, database
`substrate_warehouse` with the v1.12+v1.13 estate — 13 tables (`wh_events`,
`wh_memory`, `wh_graph_nodes`, `wh_resources`, `wh_docs`, `wh_anchors`,
`wh_sync_runs`, `wh_graph_edges`, `wh_graph_steps`, `wh_phase_state`,
`wh_anda_decisions`, `wh_anda_recall_runs`, `wh_anda_formation`; every table
`content_hash STRING` + `ingested_at TIMESTAMP`) and 5 views
(`wh_v_memory_recent`, `wh_v_graph_open_leases`, `wh_v_steering`,
`wh_v_loop_coverage`, `wh_v_anda_formation_health`). Anda nexus/brain are
active and read through the existing Anda plane client only.

### In scope

- Two new derived tables: `wh_hindsight_bank_stats`, `wh_anda_settlements`
  (each `content_hash STRING` + `ingested_at TIMESTAMP`, dedupe by
  `content_hash`, redactor first, like every warehouse table).
- Five new warehouse views: `wh_v_anchor_coverage`, `wh_v_anda_recall_trend`,
  `wh_v_error_burn`, `wh_v_resource_usage`, `wh_v_graph_blocked` (names are
  the contract; column projections confirm-at-join).
- Two new warehouse-plane flags, mode `off|shadow|enforce`, default `off`:
  `SUBSTRATE_WAREHOUSE_BRIEF`, `SUBSTRATE_WAREHOUSE_MEMORY_MERGE`. Default
  bytes are unchanged: with either flag `off` the brief and `memory_search`
  answers are exactly today's.
- Search/coverage contract growth: `warehouse_search` opts
  `{surface?: string, kind?: "memory"|"event"|"resource"|"doc"}` and an
  optional `docsStale` count on the coverage answer.
- Operator surface: `substrate warehouse` CLI (sync/status/coverage/prune
  family — confirm-at-join), a prune procedure, backup units
  `substrate-databend-backup.service` + `substrate-databend-backup.timer`,
  and a warehouse↔source parity procedure.
- Fabric visibility for the new estate and shadow-mode telemetry for F2/F3.

### Out of scope

- Any Anda write, nexus mutation, or Anda-as-authority promotion (rejected;
  ADR 0017, reaffirmed in ADR 0018). Anda stays a direct **read-only** sync
  source through the existing plane client.
- Replacing the nexus or graph stores with warehouse tables (rejected in
  ADR 0018). `wh_*` tables are rebuildable copies, never truth.
- Enforce-by-default warehouse reads: F2/F3 ship `off` (shadow opt-in);
  turning them `enforce` in production is a later operator decision, not
  this phase (rejected alternative in ADR 0018).
- A per-system 40–80 feature expansion: this wave is the locked 18 features
  (`expand18`, HITL); a larger per-system scope was rejected in ADR 0018.
- Promoting the warehouse into an authoritative read path. Even under
  `enforce`, F2/F3 warehouse hits are labelled derived and dated, and the
  fallback honesty rule (ADR 0017 A4 shape) still applies.
- Installing the backup units in this phase's code lanes: F12 units are
  installed **live post-merge** by the orchestrator (HITL).
- Outstanding GSD phases 46, 61, 66, 67, 68, 71, 74, 78: unchanged,
  operator-gated.

## The 18 features

Audiences: **Core** (substrate core planes/tools), **Realm** (planning /
phase realm), **Ultrathink** (planning-graph consumers), **Swarm**
(coordination / multi-agent surfaces). Per the ambiguity resolutions below,
an "Ultrathink" audience means this feature is *consumed* through the
existing Ultrathink planning/search surfaces — it is mode-only for that
audience and needs no Ultrathink-mode code change (N/A-code).

### F1 — `wh_hindsight_bank_stats` (Core)

- **What:** sync per-bank Hindsight statistics (bank name, entry count,
  last-write age, extraction-mode/observe fields the source offers —
  confirm at join) into `wh_hindsight_bank_stats`, read-only through the
  existing Hindsight plane client, so bank health is one SQL read next to
  the other planes instead of a per-bank probe fan-out.
- **Audience:** Core (primary), Swarm.
- **File targets:** `packages/mcp-server/src/planes/databend-sources.ts`
  (Hindsight stats source reader via the Hindsight plane client),
  `packages/mcp-server/src/planes/databend.ts` (table/SQL builders),
  `scripts/databend-sync.ts` (registration only — store-lock clean, reads
  only through `databend-sources.ts`).
- **Acceptance:** after a sync, row count equals the configured-bank count
  for the synced scope (or the source-reported bank set — confirm at join);
  every row carries `content_hash` + `ingested_at`; re-sync with no source
  change writes zero changed rows; Hindsight unconfigured ⇒ zero rows with
  an honest `wh_sync_runs` status, never a fabricated success; dry-run
  writes nothing.
- **Done-when:** `SELECT count(*) FROM substrate_warehouse.wh_hindsight_bank_stats`
  matches the source bank set spot-checked by hand, and a second sync is a
  no-op on counts.

### F2 — `SUBSTRATE_WAREHOUSE_BRIEF` brief section (Core)

- **What:** a warehouse-derived section for the brief (recent warehouse
  facts the brief does not otherwise carry — exact projection
  confirm-at-join), gated by the new warehouse-plane flag
  `SUBSTRATE_WAREHOUSE_BRIEF` with mode `off|shadow|enforce`, default
  `off`. `shadow` composes and counts the section but serves today's brief
  bytes unchanged; `enforce` serves it, labelled derived-from-warehouse
  with its `ingested_at`.
- **Audience:** Core (primary), Swarm, Realm.
- **File targets:** the flag read (config seam — new env read, listed for
  the registry owner, see Constraints), the brief composition seam, and
  `packages/mcp-server/src/planes/databend.ts` (the warehouse read). No
  registry edit by code lanes.
- **Acceptance:** flag unset/`off` ⇒ brief bytes and ETag identical to
  pre-F2; `shadow` ⇒ served bytes unchanged while the would-include counter
  moves; `enforce` ⇒ the section appears, is labelled derived + dated, and
 brief latency budget is unmoved (one bounded warehouse read, fail-open to
  today's brief on any warehouse error).
- **Done-when:** the three mode checks above are demonstrated against a
  scratch server, and rollback (`off`) restores byte-identical briefs.

### F3 — `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` search merge (Core)

- **What:** `memory_search` optionally merges warehouse-derived hits
  (`wh_memory` rows the index search did not surface) into its answer,
  gated by `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` with mode
  `off|shadow|enforce`, default `off`. Merged hits are labelled
  derived-from-warehouse with `ingested_at`; provenance/forget semantics of
  index hits are unchanged.
- **Audience:** Core (primary), Ultrathink (consumed via existing search
  surfaces; mode-only, N/A-code).
- **File targets:** the flag read (config seam, registry-listed), the
  memory-search merge seam, `packages/mcp-server/src/planes/databend.ts`
  (warehouse read). Index-plane hits keep their existing path untouched.
- **Acceptance:** `off` ⇒ answers identical to today (ids, order, bytes);
  `shadow` ⇒ counts would-merge hits, serves today's answer; `enforce` ⇒
  warehouse-only hits appear once, deduped against index hits by entry id,
  each labelled derived + dated; warehouse down ⇒ degraded to today's
  answer, never an error.
- **Done-when:** dedupe and labelling are shown on a seeded scratch index
  for all three modes; `off` is byte-identical to pre-F3.

### F4 — `wh_anda_settlements` (Ultrathink)

- **What:** sync Anda settlement records (settlement id, scope/surface,
  timestamps, outcome fields the source offers — confirm at join) into
  `wh_anda_settlements` through the Anda plane client, read-only, so
  settlement history joins to decisions/recall in SQL.
- **Audience:** Ultrathink (primary; consumed via existing surfaces,
  mode-only N/A-code), Core.
- **File targets:** same three files as F1, with the Anda source reader in
  `databend-sources.ts` calling the Anda plane client only.
- **Acceptance:** row count equals the Anda-side settlement count for the
  synced scope; dedupe by `content_hash`; zero Anda writes (client op
  labels reads-only); Anda unconfigured ⇒ zero rows + honest
  `wh_sync_runs` status.
- **Done-when:** counts spot-check against the Anda source and a re-sync is
  a no-op.

### F5 — `wh_v_anda_recall_trend` view (Ultrathink)

- **What:** a recall-trend view over `wh_anda_recall_runs` (per-window run
  counts, hit counts, trend direction — confirm at join) so recall
  behaviour over time is one view read.
- **Audience:** Ultrathink (primary; mode-only N/A-code), Core.
- **File targets:** view DDL in `packages/mcp-server/src/planes/databend.ts`,
  created by `scripts/databend-sync.ts` after `wh_anda_recall_runs` syncs.
- **Acceptance:** the view aggregates exactly the synced recall rows
  (spot-check a window by hand against the table); empty table ⇒ empty
  view, not an error; query text never appears raw (redactor-first rule
  from A2 carries into any projection).
- **Done-when:** a hand-aggregated window matches the view's row for that
  window.

### F6 — `wh_v_anchor_coverage` view (Realm)

- **What:** an anchor-coverage view over `wh_anchors` (hours present vs
  hours expected in the synced window — confirm at join) so missing anchor
  hours are a query, not a manual diff.
- **Audience:** Realm (primary), Core.
- **File targets:** view DDL in `databend.ts`; created by the sync after
  `wh_anchors` lands.
- **Acceptance:** a fully synced window reports full coverage; deleting one
  hour's rows from a scratch copy (or a partial sync) makes the view name
  that hour as a gap — never a false full-coverage row.
- **Done-when:** the partial-sync gap check names the missing hour.

### F7 — `wh_v_error_burn` view (Swarm)

- **What:** an error-burn view over synced error/failure rows (`wh_events`
  error kinds and/or `wh_sync_runs` failures — confirm at join against what
  the sources actually carry) so burn rates are queryable in SQL.
- **Audience:** Swarm (primary), Core.
- **File targets:** view DDL in `databend.ts`; sync registration in
  `scripts/databend-sync.ts`. No new source reader unless join proves the
  synced tables lack the fields.
- **Acceptance:** counts per window/kind match a hand query over the synced
  tables; a table with no failures answers zero rows, not an error; the
  view never invents a burn rate for a window it did not check.
- **Done-when:** hand query and view agree on the live synced estate.

### F8 — `wh_v_resource_usage` view (Swarm)

- **What:** a resource-usage view over `wh_resources` (per-kind counts,
  newest `updated_at`, size fields where offered — confirm at join) so
  resource growth is one read.
- **Audience:** Swarm (primary), Core, Realm.
- **File targets:** view DDL in `databend.ts`; created by the sync.
- **Acceptance:** per-kind counts match `wh_resources`; empty table ⇒
  empty view; no authoritative resource store is read at query time (the
  view is over the warehouse copy only).
- **Done-when:** view counts equal table counts on the live estate.

### F9 — `wh_v_graph_blocked` view (Swarm)

- **What:** a blocked-graph view: graphs whose current node/step state says
  blocked or waiting on a dependency (over `wh_graph_nodes` +
  `wh_graph_steps`/`wh_phase_state` — exact projection confirm at join) so
  blocked work is one query for coordination surfaces.
- **Audience:** Swarm (primary), Realm, Core.
- **File targets:** view DDL in `databend.ts`; created by the sync after
  the graph tables land.
- **Acceptance:** returns exactly the graphs the synced rows mark blocked
  (spot-check vs `wh_phase_state`); a graph that unblocks on re-sync drops
  out of the view; empty estate ⇒ empty view.
- **Done-when:** spot-check against the synced phase-state rows matches.

### F10 — `kind` search filter (Realm)

- **What:** `warehouse_search` opts grow from `{surface}` (v1.13 G3) to
  `{surface?: string, kind?: "memory"|"event"|"resource"|"doc"}`: `kind`
  restricts hits to the one warehouse table family it names (`wh_memory`,
  `wh_events`, `wh_resources`, `wh_docs`). Both opts unset is
  byte-identical to the v1.13 search.
- **Audience:** Realm (primary), Core, Swarm.
- **File targets:** `packages/mcp-server/src/planes/databend.ts`
  (`buildSearchSql` gains the optional `kind` filter; pure-builder contract
  kept), the `warehouse_search` tool handler (opts plumbing).
- **Acceptance:** each `kind` value returns only hits from its table,
  identical ids/`contentHash` to the same query unfiltered-and-restricted;
  an unknown `kind` is refused by the tool schema, never interpolated; the
  filter value passes through the pure escaping builders only.
- **Done-when:** all four kinds spot-check against direct table queries;
  no-opts search is byte-identical to v1.13.

### F11 — Coverage `docsStale` (Realm)

- **What:** the coverage answer (`warehouse_coverage` /
  `DatabendClient.coverage()`) gains an **optional** `docsStale?: number`:
  the count of `wh_docs` rows older than the freshness bound (D5 flag) —
  or the documented fallback when the flag is unset (confirm at join). The
  field is additive: absent when it cannot be computed honestly, never a
  fabricated zero.
- **Audience:** Realm (primary), Core.
- **File targets:** `packages/mcp-server/src/planes/databend.ts` (coverage
  shape + query), fabric databend detail if it surfaces coverage.
- **Acceptance:** with a freshness bound set and stale docs present,
  `docsStale` equals a hand count over `wh_docs`; with `DATABEND_URL`
  unset the tool still answers `not-configured` (fail-open unchanged);
  pre-F11 callers ignoring the field see no shape break.
- **Done-when:** hand count and `docsStale` agree; unset-flag behaviour is
  the documented one.

### F12 — Backup units (Core)

- **What:** staged systemd units `substrate-databend-backup.service` and
  `substrate-databend-backup.timer` (repo files under the infra units tree,
  confirm-at-join location) that take the runbook §6 volume backup on a
  cadence and record its digest. **Installed live post-merge by the
  orchestrator** (HITL) — code lanes stage the unit files and docs only;
  nothing installs or enables a timer in-wave.
- **Audience:** Core (primary), Swarm (operations).
- **File targets:** the staged unit files (`infra/vps/` units tree —
  confirm at join), runbook §12 backup procedure, `.planning/STATE.md`
  install record (orchestrator, post-merge).
- **Acceptance:** `systemd-analyze verify` clean on the staged units; the
  service runs the §6 tar+digest procedure against `databend-data` only,
  writes the timestamped tarball, and prints/records the sha256 — never a
  credential or URL; timer cadence is documented in the unit and runbook.
- **Done-when:** staged units verify clean in-wave; post-merge, the
  orchestrator's install record (enable + one manual pass + digest logged)
  closes F12. Until that record exists F12 is `pending post-merge install`,
  not passed.

### F13 — `substrate warehouse` CLI (Core)

- **What:** the operator CLI surface under `substrate warehouse`:
  `sync` (incl. `--dry-run`), `status`, `coverage`, and `prune` (F14) —
  spelling confirm-at-join per the runbook §4 note; the semantics are the
  contract (dry-run writes nothing; one `wh_sync_runs` row per real sync;
  errors name variables, never values).
- **Audience:** Core (primary), Swarm.
- **File targets:** the CLI package's warehouse command module (confirm at
  join), delegating to the planes/databend client — no second SQL path in
  the CLI (store-lock: no store literals outside `packages/mcp-server/src`).
- **Acceptance:** each subcommand answers against the live loopback
  container or degrades fail-open with the plane's closed reason labels;
  `sync --dry-run` writes zero rows (proven by counts before/after);
  help text names the flags F2/F3/F12 where relevant.
- **Done-when:** the four subcommands run against the live container in the
  orchestrator's proof; dry-run is proven write-free.

### F14 — Prune procedure (Swarm)

- **What:** a documented, CLI-backed prune path for warehouse weight:
  old backup tarballs and unreachable derived rows only (exact scope
  confirm at join), gated by a dry-run that lists what would go. The
  warehouse is derived, so prune relief never touches a source store; the
  nuclear option remains drop-and-resync (runbook §7/§11.6).
- **Audience:** Swarm (primary), Core (operations).
- **File targets:** `substrate warehouse prune` (F13), runbook §12 prune
  procedure, disk-guard text update (§9 relief path now names prune first).
- **Acceptance:** dry-run lists candidates and deletes nothing; a real run
  deletes only listed derived artefacts and reports counts; `databend-data`
  volume and any live table are never pruned without the §6 fresh backup —
  the procedure refuses otherwise (confirm at join: refusal shape).
- **Done-when:** dry-run → real-run counts match on a scratch volume or a
  tarball-only scope; source-store counts unchanged before/after.

### F15 — Parity procedure (Swarm)

- **What:** a documented warehouse↔source parity check (per-table count +
  newest-`ingested_at` + spot content-hash comparison against each source,
  via the G4 reconcile pair where it covers the table and direct queries
  where it does not — confirm at join) so "same hits, same provenance,
  every surface" is a repeatable operator procedure, recorded in the
  runbook §12.
- **Audience:** Swarm (primary), Core, Realm.
- **File targets:** runbook §12 parity procedure, `docs/data-planes.md`
  v1.14 section; the report-only reconcile pair (v1.13 G4) is the engine —
  this feature adds the procedure and any missing table coverage it proves.
- **Acceptance:** the procedure, run end-to-end, names every table `match`
  or the drifted table with both counts; a deliberately partial sync is
  named as drift by the procedure; nothing in the procedure writes to a
  source store or the warehouse.
- **Done-when:** orchestrator runs the procedure live post-merge and
  records the per-table verdict in STATE.md.

### F16 — Fabric rows for the v1.14 estate (Swarm)

- **What:** the `databend` fabric row reports the v1.14 estate (15 tables,
  10 views, newest `ingested_at`, D5 freshness per table) and the F2/F3
  mode shadows where fabric can state them honestly (confirm at join);
  still `unconfigured` — never `ok` — with `DATABEND_URL` unset.
- **Audience:** Swarm (primary), Core.
- **File targets:** `packages/mcp-server/src/fabric/` (databend detail),
  `packages/mcp-server/src/planes/databend.ts` (`coverage()`/`status()`
  shapes consumed by fabric).
- **Acceptance:** fabric counts equal `information_schema` counts on the
  live estate; an unconfigured plane never reports ok; stale tables are
  named per table when the D5 bound is exceeded.
- **Done-when:** fabric detail matches a direct `information_schema` query
  on all 15 tables + 10 views.

### F17 — Shadow telemetry + derived labelling for F2/F3 (Core)

- **What:** the counters/labels the F2/F3 modes need to be operable:
  would-include/would-merge counts per mode, per-surface where the existing
  metrics shape allows (confirm at join), and the derived-from-warehouse +
  `ingested_at` labelling on every warehouse-sourced line F2/F3 serves
  under `enforce`. No new metrics backend — the existing observability
  counters only.
- **Audience:** Core (primary), Swarm.
- **File targets:** brief/search seams from F2/F3, the observability
  counter definitions they already use.
- **Acceptance:** `shadow` moves counters and changes zero served bytes;
  `enforce` lines carry the derived label (a grep over a captured enforce
  brief/search shows the label on every warehouse line and on no
  authoritative line); `off` emits no F2/F3 counters.
- **Done-when:** label grep and counter checks pass for all three modes on
  a scratch server.

### F18 — Rebuild + ship closure (Realm)

- **What:** the v1.14 rebuild path and docs closure: drop-and-resync
  recreates all 15 tables + 10 views (Anda and Hindsight legs read-only;
  either down ⇒ its tables return empty and labelled), runbook §12,
  data-planes v1.14 section, ADR 0018, ROADMAP bullet, STATE section —
  this docs set, landed with planning and marked confirm-at-join where the
  code lanes adapt.
- **Audience:** Realm (primary), Core, Swarm.
- **File targets:** `docs/runbooks/databend-warehouse.md` §12,
  `docs/data-planes.md`, `docs/adr/0018-databend-anda-features-v114.md`,
  `.planning/ROADMAP.md`, `.planning/STATE.md`, this phase folder.
- **Acceptance:** the rebuild drill text names all 15 tables + 10 views and
  the two "source down" behaviours; rollback restated (unset
  `DATABEND_URL` ⇒ every v1.14 surface degrades fail-open, F2/F3 bytes
  revert to today's, zero truth loss); the ship gate in PLAN.md is the
  only merge path.
- **Done-when:** W5's orchestrator-run rebuild proof recreates the estate
  from sources alone and records it in STATE.md.

## Implementation decisions (HITL, locked)

Named by the operator for this phase (recorded in STATE.md v1.14 section):

- **expand18:** all eighteen features (F1–F18) are in scope; none is
  deferred or descoped without a new operator decision. A broader
  per-system 40–80 scope was considered and rejected (ADR 0018).
- **quota_manual:** the ship gate attempts Code Actions review; when the
  review quota is exhausted, the manual-merge-on-green-CI path applies
  under the recorded owner override — never a claim of a review that did
  not run (PLAN.md ship gate).
- **F2/F3 default-off shadow:** `SUBSTRATE_WAREHOUSE_BRIEF` and
  `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` ship mode `off|shadow|enforce` with
  default `off`. Default bytes unchanged. Enforce-by-default was rejected
  (ADR 0018).
- **F12 installed live post-merge:** the backup units
  (`substrate-databend-backup.service` / `.timer`) are staged in-wave and
  installed live by the orchestrator only after merge; until that install
  record exists, F12 is pending, not passed.

Plus the standing v1.12/v1.13 decisions that still bind every lane:

- Databend is a **derived warehouse only**; authoritative stores unchanged;
  every warehouse row is rebuildable from source (ADR 0016). Anda stays a
  direct **read-only** source with the A4 honesty fallback (ADR 0017).
- **Fail-open everywhere.** Unconfigured, breaker-open, timeout or any
  client error degrades to the authoritative planes, never blocks a
  caller. Unsetting `DATABEND_URL` is the full rollback.
- **Redactor first** on every sync path — including every new Hindsight and
  Anda read. No secrets, credentials, credentialed URLs or transcripts in
  the warehouse; never log URLs or secrets.
- Dedupe by `content_hash`; no transactions across sources. Freshness is
  stated by `ingested_at` / `wh_sync_runs` (and the D5 labelled verdict),
  not hidden.
- Loopback only; the root password is set by bootstrap env (runbook §11.9)
  before any exposure beyond loopback.

## Ambiguity resolutions (locked for this phase)

- **Linear is authoritative** for feature/wave identity: SPE-47878 (parent)
  and SPE-47879..SPE-47883 (W1–W5) name the work; where any other tracker
  or doc disagrees, Linear wins and the doc is fixed.
- **Ultrathink audience = mode-only, N/A-code:** features whose primary
  audience is Ultrathink (F4, F5; co-audience on F3) are consumed through
  existing Ultrathink search/brief surfaces. No Ultrathink-mode code change
  is in scope or acceptance-bearing in this phase.
- **Rubric scored in SUMMARY:** the per-feature acceptance rubric is scored
  at phase verification (the phase SUMMARY), not re-scored here. This file
  states the checks; SUMMARY records pass/fail per feature with evidence.

## Constraints (textual locks — every lane, every wave)

- **Derived warehouse:** nothing in this phase writes to an authoritative
  store. The sync is one-way, source → warehouse; the Anda and Hindsight
  legs are reads-only. A lane that needs a write anywhere but
  `substrate_warehouse` stops and escalates instead of inventing one.
- **Store-lock textual rules:** only files under `packages/mcp-server/src`
  may contain the store-specific env-name / SQL patterns the store-lock
  test pins; `scripts/databend-sync.ts` and the CLI modules must stay clean
  of those strings — all source reads go through
  `planes/databend.ts` / `planes/databend-sources.ts` (Anda through the
  Anda plane client, Hindsight through the Hindsight plane client).
- **Redaction lock:** no new redaction function definitions and no
  redacted-placeholder literal outside the one sanctioned redaction module;
  new code imports the redactor and the shared placeholder constant and
  uses `scrub*`-named helpers for its own pre-processing.
- **Ratchet (no casts):** no new `as unknown as` casts and no
  `JSON.parse` result casts. Warehouse/Hindsight/Anda rows are narrowed at
  runtime (type guards over the wire rows), exactly as the v1.12 client
  does.
- **New env reads need registry rows:** both new flags
  (`SUBSTRATE_WAREHOUSE_BRIEF`, `SUBSTRATE_WAREHOUSE_MEMORY_MERGE`) are
  warehouse-plane reads landed by the registry-owning lane with
  `flag-registry.ts` rows (and `.env.example` lines); code lanes that read
  them list the reads in their report and do **not** edit the registry in
  the same change. Mode `off|shadow|enforce`, default `off`; unset or
  invalid ⇒ documented default (`off`), never a crash, never a changed
  byte.
- **Anda read-only:** no Anda write endpoint is called by any lane; no
  nexus mutation path is added. The A4 honesty rule binds F4/F5 and any
  F2/F3 warehouse line that restates Anda-derived data.
- **Backup install post-merge:** lanes stage
  `substrate-databend-backup.service` / `.timer` and docs; only the
  orchestrator installs them live, after merge (HITL F12). No lane enables
  a timer, recreates the container, or rebinds a port.
- **No deploy of code in-wave** beyond the orchestrator's post-merge
  steps in PLAN.md. Live proof is the orchestrator's, later, against the
  live loopback container.
- Column shapes for the two new tables and five views are
  **confirm-at-join** where marked above: lanes may adapt projections to
  what the sources actually offer, but may not rename any contract name in
  this file (tables `wh_hindsight_bank_stats`, `wh_anda_settlements`;
  views `wh_v_anchor_coverage`, `wh_v_anda_recall_trend`, `wh_v_error_burn`,
  `wh_v_resource_usage`, `wh_v_graph_blocked`; flags
  `SUBSTRATE_WAREHOUSE_BRIEF`, `SUBSTRATE_WAREHOUSE_MEMORY_MERGE`; search
  opts `{surface, kind}`; coverage `docsStale`; CLI `substrate warehouse`;
  units `substrate-databend-backup.service` / `.timer`). A rename is a
  CONTEXT+ADR change routed through A01, not a lane decision.

## References

- ADR 0018: `docs/adr/0018-databend-anda-features-v114.md`
  (feature-wave decision + rejected alternatives)
- ADR 0017: `docs/adr/0017-databend-anda-warehouse-enhancements.md` (v1.13)
- ADR 0016: `docs/adr/0016-databend-derived-warehouse.md` (v1.12 warehouse)
- ADR 0015: `docs/adr/0015-anda-cognitive-nexus.md` (Anda plane)
- Runbook: `docs/runbooks/databend-warehouse.md` (§12 v1.14)
- Data planes: `docs/data-planes.md` (phase 107 + v1.13 + v1.14 sections)
- Plan: `.planning/phases/109-databend-anda-features/PLAN.md` (waves W1–W5)
- Linear: parent SPE-47878; W1 SPE-47879, W2 SPE-47880, W3 SPE-47881,
  W4 SPE-47882, W5 SPE-47883; predecessors SPE-47693, SPE-47816
- Notion v1.14 page: https://app.notion.com/p/435bc1a0c7ae815a9bd4f71c69df6337
