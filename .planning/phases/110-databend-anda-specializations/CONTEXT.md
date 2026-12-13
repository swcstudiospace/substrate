# Phase 110 CONTEXT — v1.15 Databend & Anda specializations

- **Status:** Locked planning (code waves outstanding until the orchestrator verifies at join)
- **Date:** 2026-12-13
- **Milestone:** v1.15 — 20 features: 10 warehouse specializations (WH-1..WH-10) + 10 nexus specializations (NX-1..NX-10), over the v1.14 derived warehouse (15 tables + 10 views, ADR 0018)
- **Linear:** parent SPE-48021; W1 SPE-48022 (warehouse), W2 SPE-48023 (nexus), W3 SPE-48024 (ops), W4 SPE-48025 (ship + deploy + repoint + install proof); predecessors SPE-47693 (v1.12 line), SPE-47816 (v1.13), SPE-47878 (v1.14)
- **Notion:** https://app.notion.com/p/435bc1a0c7ae81e48509c2ca55fa30ea
- **Decision record:** ADR [0019](../../../docs/adr/0019-databend-anda-specializations-v115.md) (specialization of the warehouse and nexus as derived mirrors; chain, cache and FSM snapshot sources)
- **Runbook:** `docs/runbooks/databend-warehouse.md` §13 (chain view, cache snapshots, Hindsight repoint note, FSM snapshots, restore drill, prune timer 90d, parity extension)

Per-feature acceptance below is scored at phase verification (SUMMARY), not in this file. "Done-when" SQL/log checks are the evidence each feature must produce; column projections are confirm-at-join against the synced sources — the table, view, coverage-field, unit and script **names** in this CONTEXT are the contract and do not change without a CONTEXT+ADR update.

## Locked HITL decisions

- **`all20`** — all twenty features (WH-1..WH-10, NX-1..NX-10) are in scope, none deferred without a new operator decision.
- **`quota_manual`** — ship gate attempts Code Actions review first; on quota exhaustion, manual merge on green CI under recorded owner override (never a claimed review that did not run).
- **Hindsight repoint (this wave, post-merge)** — `HINDSIGHT_URL` is repointed to the loopback Hindsight (`:8888`) post-merge by the orchestrator. This is a **data-source change**, not a code change: the warehouse Hindsight legs (NX-7) must work fail-soft either way — before and after the repoint, with no code assuming either endpoint.
- **Prune 90d (installed live post-merge)** — the prune units (`substrate-databend-prune.service` / `.timer`, WH-8) carry a 90-day retention cutoff and are **installed live post-merge by the orchestrator** (first pass recorded), like the v1.14 backup units. Until that install record exists WH-8 is pending, not passed.

## Ambiguities resolved

- **Linear is authoritative** for feature/wave identity (SPE-48021 parent, SPE-48022..SPE-48025 waves) — where any other tracker or doc disagrees, Linear wins and the doc is fixed.
- **Ultrathink = mode-only, N/A-code:** Ultrathink-primary features are consumed through the existing search/brief surfaces with no Ultrathink-mode code change in this phase; their acceptance is the warehouse/nexus read being correct and labelled, not new Ultrathink code.
- **Rubric scored in SUMMARY:** per-feature acceptance is scored at phase verification, not in CONTEXT. This file states done-when checks; SUMMARY records pass/fail per feature.

## Standing constraints (all waves, all features)

- **Derived warehouse only.** Databend stays a rebuildable, fail-open mirror (ADR 0016/0017/0018 stand unchanged). No authoritative store changes role; rollback is unset `DATABEND_URL` (zero truth loss), and F2/F3 stay exactly as v1.14.
- **F2/F3 default-off unchanged this wave.** `SUBSTRATE_WAREHOUSE_BRIEF` / `SUBSTRATE_WAREHOUSE_MEMORY_MERGE` keep mode `off|shadow|enforce`, **default `off`**; no feature here flips a default, and enforce-by-default is rejected (ADR 0019).
- **Anda read-only.** The nexus legs read through the existing Anda plane client only — no Anda writes, no nexus mutations; Anda unconfigured/down ⇒ zero rows for that run with an honest `wh_sync_runs` status and labelled derived fallback, never a fabricated success (ADR 0017 A4 honesty, extended).
- **Store-lock:** only `packages/mcp-server/src` may contain store-specific SQL literals; `scripts/databend-sync.ts` (and the restore-drill script) stay clean — reads go through `planes/databend.ts` / `planes/databend-sources.ts`, registration only in scripts.
- **Redaction lock:** no new redaction functions or placeholder literals outside the sanctioned module; the sync redacts first and reuses the `scrub*` helpers + imported shared constant.
- **Cast ratchet:** no new unchecked casts (runtime narrowing only).
- **Env registry:** any new env read needs a `flag-registry.ts` row + `.env.example` line from the registry-owning lane; reuse existing names (`DATABEND_URL`, `HINDSIGHT_URL`, `SUBSTRATE_DATABEND_FRESHNESS_S`, …) where possible. No new env vars are planned this wave.
- Every new table carries `content_hash STRING` + `ingested_at TIMESTAMP`, dedupes by `content_hash`, is recorded per run in `wh_sync_runs`, and is synced redactor-first. Views are created by the sync after their source tables land, in the same run.

## Contract names (verbatim — do not rename)

- **New tables:** `wh_cache_snapshot`, `wh_anda_fsm_snapshots`, and `wh_anda_formation_dead` **only if** a durable Anda sink for dead formations is found at join (confirm-at-join; absent that sink the table is not created and NX-2 records the negative finding instead).
- **New views:** `wh_v_ledger_chain`, `wh_v_sync_lag`, `wh_v_lease_turnover`, `wh_v_docs_provenance_gap`, `wh_v_anchor_event_gap`, `wh_v_hindsight_bank_trend`, `wh_v_anda_sessions`, `wh_v_anda_decisions_daily`, `wh_v_anda_recall_sources`, `wh_v_swarm_handoffs`.
- **Coverage:** `docsProvenanceMissing` (optional field on the coverage answer, beside v1.14's `docsStale`).
- **Units:** `substrate-databend-prune.service`, `substrate-databend-prune.timer` (90d retention; staged in-wave, installed live post-merge).
- **Script:** `scripts/databend-restore-drill.ts`.
- The warehouse grows from 15 tables + 10 views to **17 tables + 20 views** (18 tables if `wh_anda_formation_dead` lands).

## Warehouse features (WH-1..WH-10)

### WH-1 — Ledger chain view — `wh_v_ledger_chain`

- **Audience:** Core (primary), Tools.
- **What:** a view over `wh_events` that verifies the hash/`prev` ledger chain inside the warehouse: rows whose `prev` does not match the predecessor's hash, duplicate event ids, and gaps in ingest order are named, not hidden.
- **File targets:** `packages/mcp-server/src/planes/databend-sources.ts` (chain projection, confirm-at-join), `scripts/databend-sync.ts` (view creation after `wh_events` lands).
- **Acceptance:** on a clean sync the view is empty (chain intact); a deliberately broken/seeded gap row in scratch proves the view names it.
- **Done-when:** `SELECT count(*) FROM substrate_warehouse.wh_v_ledger_chain` returns 0 on the live sync, and the scratch-gap SELECT returns the seeded `event_id`; sync log records the view creation in the same run as `wh_events`.

### WH-2 — Sync lag view — `wh_v_sync_lag`

- **Audience:** Core (primary), Swarm.
- **What:** per-table lag: newest `ingested_at` vs the last `wh_sync_runs` finish vs now, so a table quietly going stale is one SELECT instead of a per-table diff. Pairs with the D5 freshness bound (`SUBSTRATE_DATABEND_FRESHNESS_S`).
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation after all source tables land).
- **Acceptance:** every synced table appears exactly once with its lag; a table with no successful run names `never-synced`, never a fabricated zero lag.
- **Done-when:** `SELECT table_name, lag_s FROM substrate_warehouse.wh_v_sync_lag ORDER BY lag_s DESC` lists all 17 tables; the largest lag matches `max(ingested_at)` from the §5 coverage query for that table.

### WH-3 — Lease turnover view — `wh_v_lease_turnover`

- **Audience:** Swarm (primary), Core.
- **What:** claim/release/complete turnover over the synced graph estate (`wh_graph_nodes` + `wh_graph_steps`): claims per graph, releases, completions and current open leases per window.
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation).
- **Acceptance:** counts reconcile with `wh_v_graph_open_leases` (v1.13) for the open-lease figure; empty step history ⇒ zero turnover, not an error.
- **Done-when:** `SELECT graph_id, claims, releases, completions FROM substrate_warehouse.wh_v_lease_turnover` runs against the live estate and its open-lease total equals the `wh_v_graph_open_leases` count.

### WH-4 — Docs provenance gap view + coverage `docsProvenanceMissing`

- **Audience:** Realm (primary), Tools.
- **What:** `wh_v_docs_provenance_gap` names `wh_docs` rows missing provenance (`source_path` or `commit` empty/absent). The coverage answer gains optional `docsProvenanceMissing?: number` (the count of such rows; absent when not honestly computable, never a fabricated zero — the F11 `docsStale` honesty rule).
- **File targets:** `packages/mcp-server/src/planes/databend.ts` (coverage answer field), `planes/databend-sources.ts` + `scripts/databend-sync.ts` (view).
- **Acceptance:** view count = coverage field when both computable; pre-v1.15 callers ignoring the new field see no shape break.
- **Done-when:** `SELECT count(*) FROM substrate_warehouse.wh_v_docs_provenance_gap` equals the `docsProvenanceMissing` value in the `warehouse_coverage` answer on the same sync.

### WH-5 — Anchor/event gap view — `wh_v_anchor_event_gap`

- **Audience:** Core (primary), Realm.
- **What:** hours present in `wh_events` with no anchor row in `wh_anchors` (and anchor hours with no events), joining the two apart instead of eyeballing each. Extends v1.14's `wh_v_anchor_coverage` (which counts expected vs present anchor hours) with the event-side gap.
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation).
- **Acceptance:** every named gap hour is verifiable by direct `wh_events`/`wh_anchors` SELECTs for that hour.
- **Done-when:** `SELECT hour_start FROM substrate_warehouse.wh_v_anchor_event_gap` returns only hours where the cross-check SELECTs agree (events present, anchor absent, or the reverse).

### WH-6 — Hindsight bank trend view — `wh_v_hindsight_bank_trend`

- **Audience:** Realm (primary), Core.
- **What:** per-bank trend over `wh_hindsight_bank_stats` (v1.14 F1): stats rows per bank per window, so a bank going quiet is a trend break, not a single missing row.
- **File targets:** `planes/databend-sources.ts` (Hindsight leg through `planes/hindsight.ts` only), `scripts/databend-sync.ts` (view creation).
- **Acceptance:** works identically before and after the post-merge `HINDSIGHT_URL` loopback repoint (NX-7); with Hindsight down the view is empty and `wh_sync_runs` says so honestly.
- **Done-when:** `SELECT bank, window_start, rows FROM substrate_warehouse.wh_v_hindsight_bank_trend ORDER BY bank, window_start` returns ≥1 window per configured bank after a sync with Hindsight up.

### WH-7 — Cache snapshot table — `wh_cache_snapshot`

- **Audience:** Tools (primary), Core.
- **What:** a derived snapshot of the read-through cache's shape (classes/generations present, per-class entry counts — metadata only, **never cached bodies, keys with secrets, or transcripts**), synced read-only through the cache plane's existing bounded reads. Makes "what is the cache serving" a warehouse question.
- **File targets:** `planes/databend-sources.ts` (cache leg through the existing cache client; no new redis command), `scripts/databend-sync.ts` (table + registration).
- **Acceptance:** the table carries the standard `content_hash`/`ingested_at`; cache down/unconfigured ⇒ zero rows + honest status, sync continues. No cached payload text ever lands in the warehouse (redactor-first; metadata-shaped rows only).
- **Done-when:** after a sync, `SELECT count(*) FROM substrate_warehouse.wh_cache_snapshot` > 0 with the cache up, and a redaction-fixture row proves no secret-shaped value is written; sync log shows the cache leg's honest status.

### WH-8 — Prune timer 90d — `substrate-databend-prune.service` / `.timer`

- **Audience:** Tools (primary), Core.
- **What:** the staged units automate the v1.14 prune procedure (F14) on a schedule with a **90-day retention cutoff**: candidates are derived artefacts older than the cutoff (old backup tarballs / unreachable derived rows; exact candidate set confirm-at-join), listed dry-run-first exactly as F14. Units staged under the infra units tree in-wave; **installed live post-merge by the orchestrator** with a first pass recorded.
- **File targets:** `infra/` units tree (`substrate-databend-prune.service` / `.timer`, confirm-at-join path), `scripts/databend-sync.ts` untouched (prune verbs stay in the F13 CLI).
- **Acceptance:** `systemd-analyze verify` clean on the staged units; the service refuses without a fresh backup precondition exactly as F14; no lane enables the timer in-wave.
- **Done-when:** staged units verify clean in-wave; post-merge (W4) the install record shows timer armed, one manual pass exit 0, and the prune dry-run listing artefact ages straddling the 90d cutoff.

### WH-9 — Restore drill script — `scripts/databend-restore-drill.ts`

- **Audience:** Tools (primary), Core.
- **What:** a scripted, repeatable restore drill: take the §6 backup, restore into a scratch database (never over `substrate_warehouse` live), run the coverage + parity SELECTs, and report match/mismatch — replacing the manual tarball dance as the standing proof that restore works.
- **File targets:** `scripts/databend-restore-drill.ts` (new; store-lock clean — SQL through `planes/databend.ts` only).
- **Acceptance:** drill writes only the scratch database it creates and drops it after; a corrupt/mismatched tarball digest fails the drill loudly (the §6 rule), never a false pass.
- **Done-when:** the script's log shows backup digest verified → scratch restore → per-table counts compared → verdict line; run live post-merge in W4 against `127.0.0.1:18000` and recorded.

### WH-10 — Parity extension

- **Audience:** Core (primary), Swarm.
- **What:** extend the v1.14 parity procedure (F15, runbook §12.8) to the full v1.15 estate: per-table counts + newest `ingested_at` (+ spot `content_hash`) for the 17 (or 18) tables, and SELECT checks for all 20 views. A parity run that reports full match on an unchecked new table/view is itself a finding.
- **File targets:** `docs/runbooks/databend-warehouse.md` §13 (procedure text), `scripts/databend-restore-drill.ts` reuses the same comparison when present (confirm-at-join).
- **Acceptance:** the procedure names every new table/view explicitly; with a source down its tables are named drift-with-honest-status, not silently skipped.
- **Done-when:** a parity run log lists all 17/18 tables + 20 views with `match` or a named gap (table + both counts); zero unlisted estate members.

## Nexus features (NX-1..NX-10) — Anda specializations, read-only throughout

### NX-1 — FSM snapshots table — `wh_anda_fsm_snapshots`

- **Audience:** Realm (primary), Ultrathink-mode.
- **What:** Anda finite-state-machine snapshots synced **read-only** through the Anda plane client into `wh_anda_fsm_snapshots` (state per session/formation at sync time). The warehouse becomes the queryable history of nexus FSM state without touching Anda.
- **File targets:** `planes/databend-sources.ts` (Anda leg through `planes/anda.ts` only), `scripts/databend-sync.ts` (table + registration).
- **Acceptance:** standard table contract (`content_hash`/`ingested_at`/dedupe/`wh_sync_runs` row); Anda down ⇒ zero rows + honest status (NX-8).
- **Done-when:** after a sync with Anda up, `SELECT count(*) FROM substrate_warehouse.wh_anda_fsm_snapshots` > 0 and the newest `ingested_at` matches the run's finish time in `wh_sync_runs`.

### NX-2 — Dead formations table (conditional) — `wh_anda_formation_dead`

- **Audience:** Realm (primary), Swarm.
- **What:** formations Anda has marked dead, IF a durable read-side sink for that fact is found in the existing Anda plane client at join (confirm-at-join). If no durable sink is found, the table is **not** created and this feature records the negative finding with the evidence checked — no fabricated sink, no write path invented to fill it.
- **File targets:** `planes/databend-sources.ts` (only if the sink exists), `scripts/databend-sync.ts` (only then).
- **Acceptance:** either the table syncs dead formations read-only, or SUMMARY records "no durable sink found" naming what was checked. Both outcomes close the feature honestly; a silent skip does not.
- **Done-when:** `SELECT count(*) FROM substrate_warehouse.wh_anda_formation_dead` > 0 after a sync, OR the SUMMARY negative-finding paragraph exists and no `wh_anda_formation_dead` table was created.

### NX-3 — Anda sessions view — `wh_v_anda_sessions`

- **Audience:** Ultrathink-mode (primary, N/A-code), Realm.
- **What:** per-session roll-up over the synced Anda estate (sessions seen in recall runs / FSM snapshots / decisions): first/last seen, run counts, latest FSM state where available. Read through existing search/brief surfaces; no Ultrathink-mode code.
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation after the Anda tables land).
- **Acceptance:** every session in the underlying synced tables appears once; sessions with no FSM snapshot name `unknown`, never a guessed state.
- **Done-when:** `SELECT session_id, last_seen_at FROM substrate_warehouse.wh_v_anda_sessions ORDER BY last_seen_at DESC` returns rows bounded by the synced Anda tables' session sets.

### NX-4 — Anda decisions daily view — `wh_v_anda_decisions_daily`

- **Audience:** Realm (primary), Core.
- **What:** per-day counts over `wh_anda_decisions` (decisions per day, per kind where the synced projection carries one), turning the v1.13 decisions table into a trend instead of a row dump.
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation).
- **Acceptance:** daily sums reconcile with `count()` over `wh_anda_decisions` for the same window; an empty decisions table ⇒ empty view, not an error.
- **Done-when:** `SELECT day, decisions FROM substrate_warehouse.wh_v_anda_decisions_daily` sums to `SELECT count(*) FROM substrate_warehouse.wh_anda_decisions`.

### NX-5 — Anda recall sources view — `wh_v_anda_recall_sources`

- **Audience:** Realm (primary), Tools.
- **What:** recall provenance over `wh_anda_recall_runs`: runs grouped by source/bank where the synced projection carries it, with hits — so "where did recall answers actually come from" is one SELECT. Query text stays redacted/hashed per A2, never raw.
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation).
- **Acceptance:** no raw query text in the view or its sources (redactor-first, A2 rule extended); source-less runs group under an explicit `unknown` label.
- **Done-when:** `SELECT source, runs, hits FROM substrate_warehouse.wh_v_anda_recall_sources` runs against the live estate and a fixture proves no unredacted query text reaches the warehouse.

### NX-6 — Swarm handoffs view — `wh_v_swarm_handoffs`

- **Audience:** Swarm (primary), Core.
- **What:** handoff packets as a warehouse read: handoff events from `wh_events` (joined to graph/surface where present), newest first, id/surface/graph only — the signed-packet bodies stay in their stores; the warehouse holds the index-shaped copy, redactor-first.
- **File targets:** `planes/databend-sources.ts`, `scripts/databend-sync.ts` (view creation).
- **Acceptance:** counts reconcile with a direct `wh_events` SELECT for the handoff kinds in scope (confirm-at-join kind list); no packet body/secret text in the view.
- **Done-when:** `SELECT count(*) FROM substrate_warehouse.wh_v_swarm_handoffs` equals the direct handoff-event count SELECT on `wh_events` for the same sync window.

### NX-7 — Hindsight loopback repoint, fail-soft either way

- **Audience:** Core (primary), Realm.
- **What:** the post-merge `HINDSIGHT_URL` repoint to loopback `:8888` (orchestrator step, W4) is a data-source change: the Hindsight legs (`wh_hindsight_bank_stats`, `wh_v_hindsight_bank_trend`, WH-6) read `HINDSIGHT_URL` by name through `planes/hindsight.ts` exactly as before, work against either endpoint, and fail soft (honest zero-row status, labelled fallback) when the named endpoint is wrong/down — never crash, never hardcode an endpoint in code or SQL.
- **File targets:** no endpoint literal anywhere; `planes/hindsight.ts` read path unchanged confirm-at-join. The repoint itself is env-file + restart (W4, orchestrator).
- **Acceptance:** pre-repoint and post-repoint syncs both record honest statuses; fabric `hindsight` row proof post-repoint is a W4 step, not an in-wave claim.
- **Done-when:** sync logs before and after the repoint (W4 record) both show the Hindsight leg's honest status with rows written when the endpoint answers; fabric `hindsight` row reads `ok` against the loopback endpoint after restart.

### NX-8 — Nexus fallback honesty extension

- **Audience:** Realm (primary), Tools.
- **What:** extend the ADR 0017 A4 rule to every new nexus table/view (NX-1..NX-6): Anda-sourced warehouse answers are labelled derived-from-warehouse with `ingested_at` in answer text and fabric rows; a read claiming "live Anda" while served from `substrate_warehouse` is the bug to file.
- **File targets:** `packages/mcp-server/src/planes/databend.ts` (labels/freshness surfacing), fabric row builders (confirm-at-join homes).
- **Acceptance:** with Anda down, nexus views serve (or empty) labelled derived + dated; with Anda up, nothing is mislabelled live.
- **Done-when:** a forced-Anda-down sync log shows the three `wh_anda_*` legs + NX-1 (and NX-2 if landed) at zero rows with honest status, and a warehouse read taken then carries the derived label + `ingested_at`.

### NX-9 — Nexus fabric + coverage surfacing

- **Audience:** Tools (primary), Core.
- **What:** the `databend` fabric row reports the full v1.15 estate (17/18 tables + 20 views: counts, newest `ingested_at`, per-table freshness), and stays `unconfigured` — never `ok` — with `DATABEND_URL` unset. No new env var.
- **File targets:** fabric builders (confirm-at-join), `planes/databend.ts` (status/coverage reads).
- **Acceptance:** fabric estate size matches the actual synced schema; unset `DATABEND_URL` ⇒ `unconfigured`.
- **Done-when:** MCP `fabric_status` `databend` row detail lists the 17/18-table + 20-view estate after a post-merge sync, and `unconfigured` with the URL unset.

### NX-10 — Nexus rebuild inclusion

- **Audience:** Core (primary), Tools.
- **What:** the drop-and-resync rebuild (runbook §7/§12.9 shape) recreates the nexus estate too: `wh_anda_fsm_snapshots` (+ `wh_anda_formation_dead` if landed) and the four nexus views, read-only, with the Anda-down empty-and-labelled outcome unchanged. Documented in runbook §13; proved in the W3 ops wave / W4 post-merge proof, not claimed from docs alone.
- **File targets:** `docs/runbooks/databend-warehouse.md` §13 (rebuild paragraph), sync view/table creation in `scripts/databend-sync.ts`.
- **Acceptance:** rebuild recreates every nexus table/view present before the drop (same names); a rebuild with Anda down succeeds with those tables empty and honestly labelled.
- **Done-when:** post-rebuild coverage SELECTs show identical table/view names as pre-drop, and the W4 proof records the Anda-down or Anda-up outcome truthfully.

## Waves

- **W1 (SPE-48022) warehouse:** WH-1..WH-7 (chain, sync lag, lease turnover, docs provenance gap + `docsProvenanceMissing`, anchor/event gap, bank trend, cache snapshot).
- **W2 (SPE-48023) nexus:** NX-1..NX-6 (FSM snapshots, conditional dead-formations, sessions, decisions daily, recall sources, swarm handoffs).
- **W3 (SPE-48024) ops:** WH-8 (prune units staged), WH-9 (restore-drill script), WH-10 (parity extension), NX-7 (fail-soft legs), NX-8 (honesty extension), NX-9 (fabric/coverage), NX-10 (rebuild inclusion docs). Post-merge halves of WH-8/NX-7 execute in W4.
- **W4 (SPE-48025) ship:** ship gate (`quota_manual`), deploy release, `HINDSIGHT_URL` loopback repoint + restart + fabric hindsight proof, prune timer install + first pass, restore drill run, estate re-proof — all recorded in STATE.md/runbook §13 with honest pending states until run.

See `PLAN.md` for per-wave done-when checks and the post-merge sequence.
