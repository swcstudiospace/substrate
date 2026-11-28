# Requirements Specification — Autonomous milestone closeout (v1.8 partials + v1.7 gaps) + SOTA program

## 1. Purpose

Close phases 71, 74 and 78 and gap phases 66, 67, 68 in repository code, verify the 15-repository LightRAG ingest evidence, mirror trackers through Graphum, and apply SOTA quality patterns. Live incomplete set: 71 human_needed (database tests), 74 human_needed (route decision plus step-43 rehearsal note), 78 human_needed (unit plus scope decision), 66 gaps_found PARTIAL, 67 PARTIAL, 68 PARTIAL.
Additionally decompose the 10 outstanding phases (46, 61, 66, 67, 68, 71, 74, 76, 77, 78) into proposed Linear issues with sub-issues and Notion/GSD-Core mirror rows under one stable trace key, and add interoperability across TimescaleDB, GreptimeDB, DragonflyDB, Hindsight, LightRAG and TEI selecting 7 edge specialist features mapped hand-in-hand to those phases. Code-quality posture: tsc --noEmit, bun test with SUBSTRATE_TEST_PG_URL, bun run verify plus repository locks stay green; boring/safe patterns, typed contracts, fail-closed guards. Linear and Notion writes are gated: propose structures only, never create records without operator approval. Draft-PR plus Greptile gate rules are preserved.

## 2. Stakeholders and constraints

- Operator: decides route, scope, unit install, rehearsal, evidence-linked Done flips, and approves every Linear/Notion write (Notion database identity, Linear team/key, mapping approval).
- Edit only. No live Railway writes, no deploys, no hook or timer installs.
- Draft pull request only. No merge, no auto-merge, no force-push, no branch deletion.
- Greptile gate: every pull request passes Greptile review with 0 unaddressed findings; a failed, skipped or unavailable review blocks.
- Never flip Linear Done without the Definition-of-Done gate.
- Include telemetry, ledger, redaction and audit fields. No secrets in repository or transcript.
- Keep requirement identifiers stable across revisions. Never renumber.
- Linear is authoritative; Notion is derived. Trace spine is Milestone, GSD Phase, Linear Issue, Sub-Issue, Notion row, keyed substrate:m<ver>:p<num>.

## 3. In scope

- Phase 71: isolation, revocation, restart and ordering acceptance with controlled database run recorded per suite (AC-1, AC-2).
- Phase 74: durable operation with compensated state or explicit needs-attention, plus route decision and step-43 rehearsal note deferred (AC-3, AC-4).
- Phase 78: clean-tick read-only report with per-layer counts, dirty-tick first mismatch key, scope decision and staged unit (AC-5, AC-6).
- Gap 66: telemetry bounds, feedback verdicts, authority weights, shadow-first re-rank, supersession flags, digests and gap listing (AC-7, AC-8).
- Gap 67: compact byte cap with live sections, audit-refusal 503, restart checkpoint hint, stale-session exclusion, scoped delivery proof (AC-9, AC-10, AC-11).
- Gap 68: conflict forecasts, safe pruning, disk floor, registry completeness, guard-caller plan and merge-back lock plan (AC-12, AC-13).
- 15-repository ingest: per-repository graph presence with entities and relations samples for 12 non-empty repositories, 3 empty repositories with recorded reasons, dry-run marker on 15 of 15 artifacts (AC-14, AC-15).
- Trackers: Linear SPE- issues and sub-issues with Notion mirror rows and evidence links (AC-16, AC-17).
- Quality patterns: idempotency keys, breaker threshold 5 and half-open probe after 30 s, validation with redaction, audit chaining, lease fencing with TTL 900 s (AC-18, AC-19).
- Debt confirmation: phases 16-45 owner-accepted, phases 46 and 61 deferred, 0 silent passes (AC-20).
- Outstanding-milestone decomposition: 10 outstanding phases proposed as 10 Linear issues with at least 20 sub-issues and 1 Notion mirror row each, 0 external creates before approval (AC-21, AC-22).
- Edge specialist features, 7 selected, mapped hand-in-hand (AC-23 to AC-29):
  - F1 TimescaleDB hyper-partitioned graph history with compression after 30 days, serves phases 71, 77, 78 history queries.
  - F2 TimescaleDB continuous hourly rollups of reconcile and freshness counters, serves phases 66, 78 and corpus freshness SLO 86400 s.
  - F3 GreptimeDB compression plus hourly downsampled telemetry views, serves phases 46, 66, 76 telemetry and buffer depth.
  - F4 GreptimeDB ledger analytics pushdown for error-budget burn forecasting, serves phases 47-carried, 76 and 78 drift counting.
  - F5 DragonflyDB ordered event log with tiered lifetimes 300/600/60 s and replay-safe delivery at hit rate at least 80 percent, serves phases 50-carried, 66, 67, 75 brief/memory/graph reads.
  - F6 Hindsight graph-structured causal recall with provenance and forget propagation across surface banks, serves phases 40, 49, 57, 61, 66.
  - F7 LightRAG hybrid retrieval with TEI BAAI/bge-small-en-v1.5 embeddings at recall at 5 at least 0.6 and ingest throughput at least 0.2 doc/s, serves phases 46, 63-66, 70.
- Quality posture: tsc --noEmit clean, bun test green with SUBSTRATE_TEST_PG_URL, bun run verify plus repository locks green, 0 regressions against recorded baselines (AC-30, AC-31).

## 4. Out of scope

- No re-execution of stale archives for phases 16-45 (owner-accepted per STATE.md).
- No live deploys, Railway writes, anchor funding, devnet sends, hook installs, timer installs, production migrations.
- No Linear or Notion create, update or backlink calls until the operator confirms Notion database identity, Linear team/key and mapping approval.
- No bulk corpus reconcile or delete; reconciliation stays report-first and operator-gated.
- No design choices beyond the what and how-well recorded here.

## 5. Backlog (MoSCoW)

Must: US-1 (phase 71 database proof), US-7 (ingest evidence), US-8 (trackers with DoD gate), US-9 (quality patterns), US-10 (deferred debt confirmation), US-11 (outstanding-milestone decomposition proposals), US-12 (F1 hyper-partitioned history), US-13 (F2 continuous rollups), US-14 (F3 compression and downsampling), US-15 (F4 ledger analytics pushdown), US-16 (F5 ordered event log), US-17 (F6 causal recall and forget), US-18 (F7 hybrid retrieval and embeddings), US-19 (quality posture gate).
Should: US-2 (phase 74 route and rehearsal deferral), US-3 (phase 78 unit and scope), US-4 (gap 66 reflect), US-5 (gap 67 steering), US-6 (gap 68 worktree fleet).

## 6. Non-functional requirements

- NFR-P1 (perf): memory_brief p95 below 1500 ms at 50 rps. Verified by A08 load run.
- NFR-P2 (perf): docs_search p95 below 2000 ms at 20 rps and ingest throughput at least 0.2 doc/s in naive mode. Verified by A08 load run.
- NFR-S1 (security): 100 percent of private live-session operations pass the binding check; 0 plaintext proofs in authority, logs, cache keys or audit. Verified by A09 security review.
- NFR-S2 (security): 100 percent of cross-store writes pass validation plus redaction with 0 secrets in artifacts and 0 side effects on invalid payloads. Verified by A10 compliance gate.
- NFR-A1 (a11y): 100 percent of operator pages carry sequential heading levels plus a level-1 title and alt text on every image. Verified by A08 accessibility audit.
- NFR-I1 (i18n): tracker and ledger text round-trips UTF-8 with 0 mojibake across 1000 non-ASCII fixture characters. Verified by A08 unit run.
- NFR-C1 (compliance): 100 percent of writes pass schema validation plus redaction with zero rows persisted on invalid payloads and zero secrets in artifacts. Verified by A10 compliance gate.

## 7. Traceability matrix (story to criteria to tasks)

- US-1 → AC-1, AC-2 → phase 71 suites (isolated, restart, authority, steering).
- US-2 → AC-3, AC-4 → cross-repo module and migration step 43.
- US-3 → AC-5, AC-6 → reconcile module, staged systemd unit.
- US-4 → AC-7, AC-8 → telemetry, feedback, authority, re-rank, supersession, digests, gaps.
- US-5 → AC-9, AC-10, AC-11 → brief sections, audit refusal, checkpoint hint.
- US-6 → AC-12, AC-13 → registry, prune, conflicts, disk floor.
- US-7 → AC-14, AC-15 → orchestrator state machine, probe samples.
- US-8 → AC-16, AC-17 → Linear SPE- issues, Notion mirrors, DoD gate.
- US-9 → AC-18, AC-19 → idempotency, breaker, validation, redaction, audit, lease.
- US-10 → AC-20 → STATE and ROADMAP deferred rows with resume commands.
- US-11 → AC-21, AC-22 → proposed Linear issues, sub-issues, Notion mirror rows, trace key.
- US-12 → AC-23 → hyper-partitioned history, compression after 30 days.
- US-13 → AC-24 → continuous hourly rollups, freshness freshness SLO.
- US-14 → AC-25 → compression plus downsampled telemetry views.
- US-15 → AC-26 → ledger analytics pushdown, burn forecasting.
- US-16 → AC-27 → ordered event log, tiered lifetimes, hit rate.
- US-17 → AC-28 → causal recall, provenance, forget propagation.
- US-18 → AC-29 → hybrid retrieval, embeddings, recall and throughput.
- US-19 → AC-30, AC-31 → quality gate, draft-PR and Greptile gate.
- NFR-P1 → AC-1, AC-9. NFR-P2 → AC-29. NFR-S1 → AC-2, AC-10. NFR-S2 → AC-18, AC-28. NFR-A1 → AC-16. NFR-I1 → AC-16. NFR-C1 → AC-7, AC-18.

## 8. Assumptions

- Operator decisions named in AC-4, AC-6, AC-11 and AC-17 remain open until recorded; nothing in this closeout closes them.
- Controlled database address exists in the verification environment for AC-1; absence means the suite reports skip and stays human_needed.
- Dry-run evidence stands in for live ingest proof until an operator-approved live window runs.
- Linear team/key and Notion database identity stay UNVERIFIED until the operator confirms them; proposals never create records.
- Baselines consumed as given: corpus 21 rows with freshness lag 559785 s against 86400 s, 432 orphans plus 35 adds operator-gated, verify parity 31 pass, phase-71 group 113 pass with 33 PG skip, 695 test files, 12 workspaces.
- The 7 edge features are capability selections only; storage topology, migration order and flag defaults are decided by A03/A07.

## 9. Deferred items with resume commands

- D71: run the 4 phase-71 suites with SUBSTRATE_TEST_PG_URL set and record pass and skip counts.
- D74: record the route decision; rehearse migration step 43 on a restored dump before any production enablement.
- D78: install the staged unit per infra instructions, then read the first tick from the journal; record whether the forget pair satisfies the phase goal.
- D66: enable flags, run reflect with execute, rehearse step 38 on a restored dump.
- D67: run hook install dry-run then write after review; choose host events; enable audit flag after rehearsing steps 33-34 and 44-45.
- D68: record the guard-wiring plan and add an external lock for the merge-back check-then-note race.
- DSYNC: operator confirms Notion database identity, Linear team/key and mapping approval in section 2 of the mapping spec, then allow the first idempotent sync run with 3 attempts max per write.
- DRECALL: measure recall at 5 and TTFB p95 on the fixed golden set before gating any hybrid retrieval promotion.
