---
phase: 109-databend-anda-features
plan: "109"
type: execute
wave: 1
depends_on: ["108-databend-anda-enhancements"]
files_modified:
  - packages/mcp-server/src/planes/databend-sources.ts
  - packages/mcp-server/src/planes/databend.ts
  - packages/mcp-server/src/config.ts
  - packages/mcp-server/src/flag-registry.ts
  - packages/mcp-server/src/fabric/
  - scripts/databend-sync.ts
  - infra/vps/ (staged substrate-databend-backup units - confirm at join)
  - docs/runbooks/databend-warehouse.md
  - docs/data-planes.md
  - docs/adr/0018-databend-anda-features-v114.md
autonomous: true
requirements: [Databend & Anda features, v1.14, Phase 109 W1-W5]
must_haves:
  truths:
    - "The warehouse stays derived and fail-open: authoritative stores unchanged, redactor first, Anda and Hindsight legs read-only; rollback is unset DATABEND_URL (zero truth loss) and F2/F3 bytes revert with the flags off."
    - "Every wave accepts only against the shared contract in CONTEXT.md (tables wh_hindsight_bank_stats, wh_anda_settlements; views wh_v_anchor_coverage, wh_v_anda_recall_trend, wh_v_error_burn, wh_v_resource_usage, wh_v_graph_blocked; flags SUBSTRATE_WAREHOUSE_BRIEF, SUBSTRATE_WAREHOUSE_MEMORY_MERGE mode off|shadow|enforce default off; search opts {surface, kind}; coverage docsStale; CLI substrate warehouse; units substrate-databend-backup.service/.timer)."
    - "With both new flags off (the default), brief and memory_search bytes are identical to v1.13; shadow changes counters only; enforce lines are labelled derived-from-warehouse with ingested_at (F17 honesty rule)."
  artifacts:
    - ".planning/phases/109-databend-anda-features/CONTEXT.md and PLAN.md - the 18 features (F1-F18), HITL decisions, ambiguity resolutions, textual-lock constraints, wave done-when checks."
    - "docs/adr/0018-databend-anda-features-v114.md - feature-wave decision, rejected alternatives (per-system 40-80 scope, enforce-by-default shadow, replacing nexus/graph stores), consequences."
    - "docs/runbooks/databend-warehouse.md section 12 and the docs/data-planes.md v1.14 section - CLI, flags, new tables/views, prune, backup, parity procedures."
---

# Plan 109: Databend & Anda features (v1.14, waves W1-W5)

Objective: extend the derived warehouse with Hindsight-bank and Anda
settlement tables, five governance/observability views, two opt-in
warehouse read flags (brief + memory merge, default off), a `kind` search
filter and `docsStale` coverage, and the operator surface (CLI, prune,
backup units, parity procedure) — without changing any authoritative
store and without deploying code in-wave.
Source of truth: CONTEXT.md (F1-F18; HITL expand18 / quota_manual /
F2-F3-default-off-shadow / F12-post-merge-install; ambiguity resolutions:
Linear authoritative, Ultrathink mode-only N/A-code, rubric scored in
SUMMARY); ADR 0016 (v1.12), ADR 0017 (v1.13), ADR 0018 (this wave);
runbook `docs/runbooks/databend-warehouse.md`.
Linear: parent **SPE-47878**; W1 **SPE-47879**, W2 **SPE-47880**,
W3 **SPE-47881**, W4 **SPE-47882**, W5 **SPE-47883**. Predecessors:
SPE-47693 (v1.12 line), SPE-47816 (v1.13 parent).
Notion v1.14 page: https://app.notion.com/p/435bc1a0c7ae815a9bd4f71c69df6337

Contract names (fixed; see CONTEXT.md for the confirm-at-join column rule):
tables `wh_hindsight_bank_stats`, `wh_anda_settlements`; views
`wh_v_anchor_coverage`, `wh_v_anda_recall_trend`, `wh_v_error_burn`,
`wh_v_resource_usage`, `wh_v_graph_blocked`; flags
`SUBSTRATE_WAREHOUSE_BRIEF`, `SUBSTRATE_WAREHOUSE_MEMORY_MERGE`
(`off|shadow|enforce`, default `off`, warehouse plane); search opts
`{surface?: string, kind?: "memory"|"event"|"resource"|"doc"}`; coverage
`docsStale?: number`; CLI `substrate warehouse`; units
`substrate-databend-backup.service`, `substrate-databend-backup.timer`.

Wave order: W1 (new tables) first — W3's recall-trend view and W5's parity
read their output; W2 (flags) is independent of W1's tables and may run
parallel-safe after the flag-registry pattern (Lane 2) is ready; W4 after
W1-W3 (it reports on their output); W5 last (ship gate + post-merge live
steps). Per-feature done-when checks are in CONTEXT.md; each wave below
restates the checks that gate *that* wave.

## Wave W1 - new tables: Hindsight bank stats + Anda settlements (SPE-47879)

Enhancements: **F1** (`wh_hindsight_bank_stats`), **F4**
(`wh_anda_settlements`), **F5** (`wh_v_anda_recall_trend`).

Tasks: Hindsight stats source reader in
`packages/mcp-server/src/planes/databend-sources.ts` via the Hindsight
plane client; Anda settlements reader via the Anda plane client (reads
only); table + view SQL builders in `packages/mcp-server/src/planes/databend.ts`;
registration and view creation in `scripts/databend-sync.ts` (store-lock
clean — reads only through `databend-sources.ts`). The recall-trend view
is created after `wh_anda_recall_runs` syncs, in the same run.

Done-when (W1):
- SQL: `SELECT count(*) FROM substrate_warehouse.wh_hindsight_bank_stats`
  equals the source bank set for the synced scope (spot-checked);
  `wh_anda_settlements` count equals the Anda-side settlement count;
  `content_hash` + `ingested_at` present on every row of both tables.
- `SELECT ... FROM wh_v_anda_recall_trend` matches a hand aggregation over
  `wh_anda_recall_runs` for a checked window; empty source ⇒ empty view.
- Zero Anda writes and zero Hindsight writes from any lane (client op
  labels reads-only); source unconfigured ⇒ zero rows + honest
  `wh_sync_runs` status.
- Re-sync with no source change writes zero changed rows; dry-run writes
  nothing.

## Wave W2 - warehouse read flags: brief + memory merge, shadow-first (SPE-47880)

Enhancements: **F2** (`SUBSTRATE_WAREHOUSE_BRIEF`), **F3**
(`SUBSTRATE_WAREHOUSE_MEMORY_MERGE`), **F17** (shadow telemetry +
derived labelling).

Tasks: both flag reads at the config seam with `flag-registry.ts` rows
and `.env.example` lines (registry-owning lane; mode `off|shadow|enforce`,
default `off`); the brief warehouse section at the brief composition
seam; the memory-search warehouse merge at the search seam (index hits
untouched, dedupe by entry id); F17 counters at the existing
observability seams and derived-from-warehouse + `ingested_at` labelling
on every warehouse-sourced line. All warehouse reads fail-open to today's
answers.

Done-when (W2):
- `off` (and unset): brief and `memory_search` bytes identical to v1.13
  (ids, order, ETag where applicable); no F2/F3 counters emitted.
- `shadow`: served bytes unchanged; would-include / would-merge counters
  move; brief latency budget unmoved.
- `enforce`: warehouse lines appear once, deduped, labelled
  derived-from-warehouse with `ingested_at` (label grep over a captured
  brief + search: every warehouse line labelled, no authoritative line
  labelled); warehouse stopped ⇒ answers degrade to today's, never error.
- Invalid flag value ⇒ documented default (`off`) + boot-time naming of
  the variable, never a crash and never a changed byte.

## Wave W3 - governance views: anchor, burn, resource, blocked (SPE-47881)

Enhancements: **F6** (`wh_v_anchor_coverage`), **F7** (`wh_v_error_burn`),
**F8** (`wh_v_resource_usage`), **F9** (`wh_v_graph_blocked`).

Tasks: view DDL in `databend.ts`; creation by the sync after their source
tables land (same run); projections confirm-at-join against the synced
columns (CONTEXT.md F6-F9). No new source readers unless join proves a
synced table lacks the fields — if so, the reader lands in
`databend-sources.ts` in this wave and the docs are corrected same-wave.

Done-when (W3):
- `wh_v_anchor_coverage`: full window ⇒ full coverage; one missing hour
  (partial sync) ⇒ that hour named as a gap, never false coverage.
- `wh_v_error_burn` and `wh_v_resource_usage`: per-window/per-kind counts
  match hand queries over the synced tables on the live estate.
- `wh_v_graph_blocked`: exactly the graphs `wh_phase_state` marks blocked
  (spot-check); unblocking on re-sync drops the graph from the view.
- Empty source tables ⇒ empty views, not errors; views read warehouse
  copies only, never a source store at query time.

## Wave W4 - query surface + operator CLI: kind filter, docsStale, prune, fabric (SPE-47882)

Enhancements: **F10** (`kind` search filter), **F11** (coverage
`docsStale`), **F13** (`substrate warehouse` CLI), **F14** (prune),
**F16** (fabric rows for the v1.14 estate).

Tasks: `{kind}` in the pure `buildSearchSql` + `warehouse_search` handler
(schema-refused values, escaping builders only); `docsStale` in
`coverage()` (additive, absent when not honestly computable); the CLI
subcommands (`sync` with `--dry-run`, `status`, `coverage`, `prune`)
delegating to the databend plane client — no second SQL path, no store
literals outside `packages/mcp-server/src`; prune dry-run-first semantics
per CONTEXT.md F14; fabric databend detail extended to 15 tables + 10
views with per-table freshness.

Done-when (W4):
- Search: each `kind` value returns only its table's hits, identical to
  the unfiltered query restricted by hand; no-opts search byte-identical
  to v1.13; unknown `kind` refused by schema.
- Coverage: `docsStale` equals a hand count over `wh_docs` under a set
  freshness bound; `DATABEND_URL` unset still answers `not-configured`.
- CLI: all subcommands answer against the live loopback container or
  degrade fail-open with closed reason labels; `sync --dry-run` proven
  write-free by before/after counts; prune dry-run deletes nothing and a
  real run deletes only listed derived artefacts.
- Fabric: detail counts equal `information_schema` on all 15 tables +
  10 views; `unconfigured` (never `ok`) with `DATABEND_URL` unset.

## Wave W5 - backup units, parity, rebuild proof in docs, and the ship gate (SPE-47883)

Enhancements: **F12** (backup units, staged), **F15** (parity procedure),
**F18** (rebuild + ship closure). Decision record: ADR 0018.

Tasks: staged `substrate-databend-backup.service` / `.timer` under the
infra units tree (confirm at join) implementing runbook §6/§12 (tar +
sha256 of `databend-data` only, digest recorded); runbook §12 landed
(cli/flags/views/prune/backup/parity, confirm-at-join markers where code
lanes adapted); data-planes v1.14 section landed; ADR 0018 landed;
ROADMAP v1.14 bullet + STATE v1.14 section present; rebuild drill text
covers all 15 tables + 10 views with the source-down behaviours (Anda
down ⇒ `wh_anda_*` empty+labelled; Hindsight down ⇒
`wh_hindsight_bank_stats` empty+labelled). **No lane installs the backup
units or deploys code in-wave** — the live install is the orchestrator's
post-merge step (HITL F12), recorded in STATE.md. Live container proof
(sync → view SELECTs → rebuild drill → parity run → fabric re-proof
against `127.0.0.1:18000`) is likewise the orchestrator's post-merge run.

Done-when (W5):
- Staged units pass `systemd-analyze verify`; the service unit runs the
  §6 procedure against `databend-data` only and records the digest; F12
  stays `pending post-merge install` until the orchestrator's install
  record (enable + one manual pass + digest) exists in STATE.md.
- Parity procedure (runbook §12) run end-to-end names every table `match`
  or the drifted table with both counts; a deliberately partial sync is
  named as drift; the procedure writes nothing.
- Rebuild from sources alone recreates all 15 tables + 10 views (F1/F18
  legs read-only; either source down ⇒ its tables empty and labelled);
  rollback proof restated: unset `DATABEND_URL` ⇒ `not-configured`
  everywhere, F2/F3 bytes revert to v1.13, zero truth loss.
- Docs set names one contract everywhere: 15 warehouse tables (v1.12's 7 +
  v1.13's 6 + F1/F4's 2), 10 views (v1.13's 5 + F5-F9's 5), both flags
  `off|shadow|enforce` default `off`, `{surface, kind}`, `docsStale`,
  `substrate warehouse`, `substrate-databend-backup.service` / `.timer`,
  SPE-47878 / SPE-47879..SPE-47883, the Notion v1.14 page.

## Ship gate (HITL: quota_manual + F12 post-merge install)

1. **Code Actions review attempt first.** After the PR opens, attempt the
   review via Code Actions; record the attempt and its outcome verbatim
   (score/comments, or the exact unavailable/quota result). A review that
   did not run is recorded as not run — never as a pass.
2. **Quota-manual path:** if the review quota is exhausted (or Code
   Actions review is otherwise unavailable), merge is manual on green CI
   under the recorded owner override — the v1.9/v1.11/v1.13 precedent —
   with the skip and its reason recorded in STATE.md and the PR. Green CI
   is still required; there is no merge on red.
3. **No deploy and no install in-wave.** Merging ships code and staged
   unit files only. Post-merge, by the orchestrator, in this order:
   (a) deploy/restart only if the wave's code needs it (recorded);
   (b) **install `substrate-databend-backup.service` / `.timer` live**
   (`daemon-reload`, `systemd-analyze verify`, enable the timer, one
   manual pass) and record the backup digest in STATE.md — this closes
   F12 (HITL: F12 installed live post-merge);
   (c) **fabric re-proof**: live sync, the new view SELECTs, the rebuild
   drill, the §12 parity run, and a fabric databend row re-read against
   the 15-table + 10-view estate — recorded in STATE.md; until then the
   v1.14 live claims stay `pending post-merge proof`, not passed.
4. Outstanding GSD phases 46, 61, 66, 67, 68, 71, 74, 78 are untouched by
   this gate and remain operator-gated.
