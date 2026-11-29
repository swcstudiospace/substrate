# v1.11 Phases 92–99 — Unit Decomposition (N2)

Source: `.planning/ROADMAP.md` phases 92–99; `.planning/MILESTONES.md` v1.11 section.
Code homes verified read-only: `packages/mcp-server/src/corpus/ingest.ts` (25.4 KB),
`packages/mcp-server/src/index-store.ts` (181.6 KB), `packages/mcp-server/src/docs-ingest.ts`,
`packages/mcp-server/src/docs-search.ts`, `packages/mcp-server/src/brief.ts`,
`packages/mcp-server/src/recall-snapshot.ts`, `packages/mcp-server/src/brief-profile.ts`,
`packages/mcp-server/src/planning/index.ts`, `packages/mcp-server/src/planning-hash-store.ts`,
`packages/mcp-server/src/index-archive.ts`, `packages/mcp-server/src/ledger-archive.ts`,
`packages/mcp-server/src/retain-outbox.ts`, `infra/vps/*`, `infra/sandbox/Dockerfile`.
No compose file at repo root; container topology lives in `infra/vps` units + Railway + sandbox Dockerfile.

Rule for all phases below: units run in listed order; filesets are disjoint **within** a phase
(cross-phase reuse of e.g. `brief.ts` is sequenced by the phase Depends chain, not parallel).
Each phase ends with unit **L0** (invariant phase loop, §0) adapted to that phase.

## 0. Invariant phase-loop unit L0 (referenced by every phase 92–99)

Every phase includes this unit last. It owns no product files beyond the phase folder.

- Files: `.planning/milestones/v1.11-phases/<NN>-CONTEXT.md`, `<NN>-PLAN.md`, `<NN>-VERIFICATION.md`, `<NN>-SUMMARY.md` (4 files, phase folder only).
- Acceptance:
  1. `discuss` ran before PLAN and its decisions are recorded in PLAN.md (SLO values, thresholds, headroom, HITL answers — no invented numbers).
  2. PLAN.md lists units, files, and per-unit acceptance; VERIFICATION.md records per-criterion verdicts with real command + exit-code evidence (e.g. `bun test <file>`, exit 0; no live system unless the phase explicitly gates it).
  3. Dogfood recall check: at least one `memory_recall` / `docs_search` query against the live substrate during the phase, recorded in VERIFICATION.md (query, hit/miss, follow-up if miss).
  4. SUMMARY.md publishes the phase's numbers (counts only, no content/secrets) and the handoff to the next phase.
- Applies to: 92, 93, 94, 95, 96, 97, 98, 99.

## 92. Projection contract, consumer side (depends: nothing)

- **92-U1 Header parse + legacy ingest.** Files: `packages/mcp-server/src/planning/index.ts`, `packages/mcp-server/src/planning/fs.ts`, `packages/mcp-server/src/planning-hash-store.ts`. Acceptance: header fields (runtimeId, transition seq, content checksum, generated-at, correlation id) parsed and verified; headerless files ingest as `legacy-unverified`, never rejected; fixture matrix covers each missing-field case.
- **92-U2 Provenance store + recall carry.** Files: `packages/mcp-server/src/index-store.ts`, `packages/mcp-server/src/corpus/ingest.ts`. Acceptance: every ingested file node stores checksum/seq/generated-at/ingested-at/class; recall results carry the class with no second lookup; migration for new columns is contract-tested (frozen digests pattern).
- **92-U3 Drift findings → brief surface.** Files: `packages/mcp-server/src/brief.ts`, `packages/mcp-server/src/reconcile.ts`, `packages/mcp-server/src/corpus/reflect-service.ts`. Acceptance: checksum mismatch / seq regression records a finding (ids + field + expected/actual checksum prefixes only); drifted file graphs as drifted; findings appear in the brief; redaction rules hold (no content in findings).
- **92-U4 Backfill + census + L0.** Files: `packages/mcp-server/src/backfill.ts`, `packages/mcp-server/src/docs-archive.ts`, plus L0 folder files. Acceptance: backfill re-ingests live projects with provenance; SUMMARY census by project (verified / legacy / drifted, counts only); one hand-edited fixture caught end-to-end (edit → ingest → finding → brief); L0 satisfied.

## 93. Freshness — lag and brief staleness (depends: 92)

- **93-U1 Lag instrumentation.** Files: `docs/observability.md`, `packages/mcp-server/src/corpus/telemetry.ts`, `packages/mcp-server/src/docs-lag-timer.ts`. Acceptance: ingest lag defined per project (now − generated-at of newest unreflected change + file-change → graph latency) on existing surfaces only; dashboard shows lag; no parallel stack added.
- **93-U2 SLO + alert-once.** Files: `packages/mcp-server/src/slo.ts`, `packages/mcp-server/src/slo-notify.ts`, `infra/vps/substrate-alert@.service`. Acceptance: SLO values from discuss (suggestion p95 < 5 min ingest, < 15 min brief staleness); breach alerts via existing Linear-issue path, once per breach window; forced backlog alerts exactly once; quiet period observed silent.
- **93-U3 Brief freshness header + steering read.** Files: `packages/mcp-server/src/brief.ts`, `packages/mcp-server/src/brief-profile.ts`, `packages/mcp-server/src/planning/steering.ts`. Acceptance: every brief carries generated-at / graph-as-of / lag; steering reads lag programmatically and labels/withholds above the discuss-set threshold; backlog brief shows staleness header.
- **93-U4 Fixture timing proof + L0.** Files: `packages/mcp-server/src/docs-freshness.test.ts`, plus L0 folder files. Acceptance: fixture change timed through ingest matches stopwatch within tolerance; L0 satisfied.

## 94. Storage consolidation, decided by eval (depends: 92)

- **94-U1 Pre-registration.** Files: `docs/corpus-eval.md` (harness, new), `packages/mcp-server/src/docs-golden.ts`. Acceptance: H1/H2 hypotheses, metrics (recall@k, precision, p95 latency, RSS, disk), corpus, and decision rule (demote / keep / inconclusive-and-rerun) written in PLAN.md **before** measuring; corpus extended only by addition; Dragonfly/Solana out-of-removal-scope reasons stated.
- **94-U2 Blinded runs.** Files: `scripts/corpus-eval.*` (new, ≤3 files: runner, blinding shim, report), `packages/mcp-server/src/planes/lightrag.ts` (read-only config flags for the under-test topology). Acceptance: both configurations run blinded where the harness supports it; same corpus + seed → same verdicts within tolerance.
- **94-U3 Decision + topology + L0.** Files: `docs/adr/0008-storage-consolidation.md` (new), `docs/ussr-integration.md`, plus L0 folder files. Acceptance: decision follows the pre-registered rule; ADR merged with full numbers table; demote = standby (stopped, data retained, restart documented) for one full milestone before any decommission with rollback proven; keep = footprint accepted and budgeted; architecture docs match the running topology whatever the outcome; L0 satisfied.

## 95. Ephemeral test stack + resource limits (depends: 94)

- **95-U0 Duplicate test-pg resolution (pre-task).** Files: `packages/mcp-server/src/rehearsal-env.ts`, `packages/mcp-server/src/testkit.ts`. Acceptance: compose history + referencing configs identify the canonical test-pg; leftover removed with reason recorded, or both kept with written justification. (Proposed re-scope: ROADMAP criterion 4 is enabling work for criterion 1 — run it first, not last.)
- **95-U1 Ephemeral stack.** Files: `infra/vps/substrate-mcp.service`, `infra/vps/substrate-mcp.service.d/*.conf` (drop-ins only), `scripts/test-entrypoint.*` (new). Acceptance: test-pg ×2, test-greptime, test-dragonfly behind explicit up-down owned by test entrypoints (start, wait healthy, teardown incl. volumes); any test needing persistent test data fixed as a bug; cold-host full suite green twice in a row; idle `docker ps` shows prod only.
- **95-U2 Limits everywhere + report + L0.** Files: `infra/sandbox/Dockerfile`, `infra/vps/substrate.slice`, plus L0 folder files. Acceptance: memory + CPU limits on every Substrate container incl. prod, sized from 7-day peak RSS with discuss-decided headroom (sizing evidence delivered; a weekly-OOM limit = failure); prod restarts clean under limits with health checks passing; SUMMARY reports reclaimed RAM/disk + new cold-start cost per run; L0 satisfied.

## 96. Backup + tested restore (depends: 95; HITL-gated)

- **96-U1 State inventory (no HITL needed).** Files: `packages/mcp-server/src/blob-store.ts`, `packages/mcp-server/src/blob-store-s3.ts`, `docs/runbooks/restore.md` (new). Acceptance: per-store inventory (Postgres/Timescale, Hindsight, LightRAG-or-successor, Greptime, Dragonfly in/out by ADR, non-container state by reference); backups never become a secret store (owner re-provisions documented).
- **96-U2 Nightly backup job (HITL: destination + key custody + retention).** Files: `infra/vps/substrate-ledger-archive.service`, `infra/vps/substrate-ledger-archive.timer`, `infra/vps/substrate-index-archive.service`. Acceptance: nightly off-box encrypted backup with owner-decided destination/keys/retention (suggestion 7 daily + 4 weekly); job scheduled; nothing runs until HITL answers land in PLAN.md.
- **96-U3 Restore drill + sabotage + L0.** Files: `packages/mcp-server/src/index-archive.ts`, `packages/mcp-server/src/ledger-archive.ts`, plus L0 folder files. Acceptance: monthly automated drill into the Phase-95 ephemeral stack (restore, fixed known-answer recall smokes, ledger continuity, receipt with backup id/duration/smoke results); failures file Linear issues automatically; first drill supervised in-phase; sabotage variant (truncated artifact copy) detected, not greened; runbook matches the real drill with measured timings; L0 satisfied. Never closes on an unrestored backup.

## 97. Session retention + memory governance (depends: 96)

- **97-U1 Policy text.** Files: `docs/memory-governance.md`, `packages/mcp-server/src/memory-expiry-config.*` (config + test, 2 files). Acceptance: raw transcripts expire at 7-day default, configurable per source, gated on verified abstraction (lessons extracted, skill updates written, recall-verified); unabstracted sessions queue with a reported backlog metric, never expire; no fork of the governance doc.
- **97-U2 Expiry engine + holds.** Files: `packages/mcp-server/src/retain-outbox.ts`, `packages/mcp-server/src/lease-sweeper.ts`, `packages/mcp-server/src/session-events.ts`. Acceptance: expiry in small batches with per-source counts + bytes logged (never content); holds for open HITL / open Linear issues / active loops decided by FSM/collector state, not age.
- **97-U3 State-DB assessment + first cycle + L0.** Files: `packages/mcp-server/src/consistency-verify.ts`, plus L0 folder files. Acceptance: `~/.hermes/state.db`, Omp history DBs and similars each under policy or explicitly excluded with reason; fixture session abstracted→verified→expired on accelerated clock; abstraction-disabled fixture NOT expired and present in backlog metric; held fixture survives birthday, expires after hold clears; steady-state numbers published (bytes/source before-after, backlog trend, first month of expiry logs); closes only after one full cycle; L0 satisfied.

## 98. Trace ids + drift in every brief (depends: 92, 93)

- **98-U1 Correlation id at write.** Files: `packages/mcp-server/src/event.ts`, `packages/mcp-server/src/index-store.ts`, `packages/mcp-server/src/corpus/ingest.ts`. Acceptance: claude-ultrathink Phase-4-format correlation id stored on events/lessons/moments/edges at write; legacy rows id-less and marked so; backfill best-effort from Linear/Notion links, never fabricated. (Proposed re-scope: new nullable columns only — no change to ledger chain/hash computation; tamper-evidence from phase 73 stays untouched.)
- **98-U2 Recall provenance via existing tools.** Files: `packages/mcp-server/src/memory-search.ts`, `packages/mcp-server/src/docs-search.ts`, `packages/mcp-server/src/mcp.ts` (response fields only). Acceptance: recall answers carry session/node/issue provenance via documented queries; new fields on existing tools, no new tools unless MCP review justifies.
- **98-U3 Brief drift section + L0.** Files: `packages/mcp-server/src/brief.ts`, `packages/mcp-server/src/cross-layer-reconcile.ts`, plus L0 folder files. Acceptance: every brief opens with drift counts by view + last reconcile time + lag (one line when clean/fresh); section never silently absent; one real lesson traced end-to-end; id-less legacy lesson returned marked legacy; seeded drift appears in next brief and clears after clean reconcile; real VPS brief shows the section; L0 satisfied.

## 99. Coverage baseline for the fabric (depends: 92–98)

- **99-U1 Baseline now (no phase dependency).** Files: `packages/mcp-server/src/parity-gate.test.ts`, `scripts/coverage-baseline.*` (new). Acceptance: baseline measured and published for `packages/mcp-server` + collectors/dispatcher (write paths + brief path first). (Proposed re-scope: ROADMAP says "depends 92–98 / measure the shipped system" — split the unit: measure the pre-baseline immediately so later phases can't move the floor unnoticed; set floors only in U3.)
- **99-U2 MCP surface pins + failure receipts.** Files: `packages/mcp-server/src/mcp.ts`, `packages/mcp-server/src/mcp.brief.test.ts`, `packages/mcp-server/src/cache-breaker.test.ts`. Acceptance: every read tool's response schema pinned; schema change = versioned, announced event; receipts: MCP-down → host session unaffected (fail-open, visible notice); kill-during-write → no partial state (fail-closed).
- **99-U3 Floors enforced + L0.** Files: CI gate config (`package.json` scripts section only), `docs/coverage-floors.md` (new), plus L0 folder files. Acceptance: floors set at baseline per the Realm template method, enforced on the CI gate leg; baseline report + floors file + two failure-mode receipts present; floors green in CI; L0 satisfied.

## Validation of the ROADMAP split + proposed re-scopes (ROADMAP.md NOT edited)

1. **Phase 94 → 95 → 96 chain is sound** (topology settled → limits → backup). No change.
2. **Phase 95 criterion 4 is mis-ordered, not mis-scoped:** resolving the duplicate test-pg pair enables criterion 1. Propose 95-U0 first (above); ROADMAP text unchanged.
3. **Phase 96 HITL gate is coarse:** criteria 1 (inventory) and drill scaffolding need no owner answers. Propose gating only U2 values (destination/key custody/retention) + first-drill supervision; let U1 proceed. ROADMAP text unchanged.
4. **Phase 98 criterion 1 touches the ledger write path** shared with phase 73 tamper-evidence. Propose scoping to additive nullable columns, zero chain/hash changes (U1 above). If the phase owner wants chain changes, that is a new phase, not a unit.
5. **Phase 99 "depends 92–98" conflicts with "enforced floors":** measuring only at the end lets phases 93–98 move the baseline. Propose U1 baseline-now + U3 floors-after-98 (above). ROADMAP text unchanged.
6. **Units-per-phase check:** largest phase is 92 and 96–98 with 4 units + L0; all within the ≤5-files-per-unit bound; filesets disjoint within each phase. Cross-phase `brief.ts` touches (92-U3, 93-U3, 98-U3) are ordered by the Depends chain (92 → 93; 92+93 → 98) and must not be parallelized across phases.
7. **Phase 94 has no file overlap with 92's recall path** beyond read-only flags — eval stays honest. `planes/lightrag.ts` in 94-U2 is config-flags only; any topology edit belongs to 94-U3 with ADR evidence.
