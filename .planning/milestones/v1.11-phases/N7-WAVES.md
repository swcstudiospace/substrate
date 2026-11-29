# N7 — Wave-parallel execution plan, phases 92–99 (planning only)

Source task: SPE-41246 n7 · Graph Wave 5 unit n7.
Grounding (read, no edits): `N2-DECOMP.md`, `N3-DESIGNS.md`, `N4-OPTIONS.md`,
`N5-AMBUGUITIES.md`, `N6-RISKS.md` in this folder; `.planning/ROADMAP.md` phases 92–99.
No code edits, no commits, no merges. This doc is the deliverable.

## Settled owner decisions (carried on EVERY unit below, not re-asked)

- **Backup:** Owner SSH host (hostname TBD at Phase 5), owner key, 7 daily + 4 weekly,
  secrets-by-reference (env names only, never values). No placeholder-host execution.
- **Retention:** Auto 30-day gated, abstraction-verified; holds (FSM/collector liveness)
  beat raw age. ROADMAP 97-1 "7 days" text treated as stale.
- **Eval rule:** 5% recall standby OK (H1; H2 mirrors at Y = 5% on p95 with absolute ms reported).
- **Freshness labels:** 5m warn / 15m stale on every age readout (display overlay, not the SLO itself).

## Redaction allowlist (carried on EVERY unit below)

Emitted values limited to **ids / counts / checksums (prefixes) / enums / ISO instants**
plus path **prefixes (first 1–2 segments)**. Never content, subjects, bodies, full paths,
or credentials. New code imports shared `redact`, never defines patterns
(`redact-lock.test.ts` five `[]`-offender rules stay green). Reason fields use the closed
reason-code enum, never free text. Redact before any cap. Receipts, SUMMARY censuses,
SLO rows, drill receipts: counts/digests only. N5 fallbacks are labelled assumptions
(`spec-assumed` / `discuss-assumed`), never answers — L0-1 requires real discuss answers
(SLO numbers, thresholds, headroom, HITL) recorded in PLAN.md.

## Cross-wave sequencing rules (from N2 §Validation + N5 cross-phase notes)

1. `brief.ts` touches (92-U3 → 93-U3 → 98-U3) stay sequenced by the Depends chain, never
   parallelized across phases.
2. 94 eval honesty: `planes/lightrag.ts` in Wave 4 is config-flags only; any topology edit
   belongs to the ADR unit with evidence.
3. 98 write path: additive nullable columns only, zero ledger chain/hash change
   (phase-73 tamper-evidence untouched). Any chain/hash diff fails the unit.
4. 99 baseline-now + floors-later: measure the pre-baseline in Wave 1 so phases 93–98
   cannot move the floor unnoticed; set floors only in Wave 8 after Phase 98.
5. Every phase ends with L0 (N2 §0): discuss-before-PLAN, per-criterion VERIFICATION.md
   with command + exit-code evidence, one live dogfood `memory_recall`/`docs_search`
   query, SUMMARY counts (no content/secrets).

---

## Wave 1 — Scaffolding + read-only recon (no product-code writes)

**Purpose:** Freeze contracts, pre-register the eval, and take the coverage pre-baseline
before any phase moves it. All recon is read-only.

**Units + files owned:**
- **W1-U1 Phase folders + PLAN skeletons.** Files: `.planning/milestones/v1.11-phases/92-{CONTEXT,PLAN}.md`
  through `99-{CONTEXT,PLAN}.md` (skeletons only; VERIFICATION/SUMMARY land with their waves).
- **W1-U2 94 pre-registration.** Files: `docs/corpus-eval.md` (harness §, new),
  `packages/mcp-server/src/docs-golden.ts`. Records H1/H2, metrics
  (recall@k k=5 + k=1/10 context, precision, p50/p95, RSS, disk), frozen corpus
  (addition-only), decision rule (demote / keep / inconclusive-and-rerun, never round up),
  blinding scope (blinded legs + every unblinded leg listed), Dragonfly/Solana
  out-of-removal-scope reasons. Blocks all Wave 4 measurement.
- **W1-U3 99 pre-baseline (measure now, floor later).** Files:
  `packages/mcp-server/src/parity-gate.test.ts`, `scripts/coverage-baseline.*` (new).
  Scope: `packages/mcp-server` + collectors/dispatcher, write paths + brief path first;
  per-scope counts published. Floors are NOT set here (Wave 8).

**Done-gate (exact verify commands):**
- `bun test packages/mcp-server/src/parity-gate.test.ts` — exit 0, baseline report present.
- `bun scripts/coverage-baseline.ts 2>&1 | tee /tmp/w1-baseline.log; test -s coverage-baseline.json` — exit 0.
- `rg -l 'redact' packages/mcp-server/src --glob '*.ts' | head -5` — shared-redact import confirmed, no new detector.
- Dogfood: one live `memory_recall` query recorded (query, hit/miss, follow-up).

---

## Wave 2 — P1 chain, Phase 92 (strict order: parse → store → findings → census)

**Purpose:** ROADMAP 92 criteria 1–5. Tolerant provenance reader → sidecar store →
read-time drift check → backfill census. Closes R1 (confident-wrong steering) at the source
and R4 (partial writes) at the row write.

**Units + files owned (disjoint, ordered):**
- **92-U1 Header parse + legacy ingest.** Files: `packages/mcp-server/src/planning/index.ts`,
  `packages/mcp-server/src/planning/fs.ts`, `packages/mcp-server/src/planning-hash-store.ts`
  (+ new pure parser `packages/mcp-server/src/corpus/provenance-header.ts` and
  `packages/mcp-server/src/corpus/provenance-header.test.ts` per N3-a).
  N5-A1 fallback: N3(a) field table IS the spec until a Phase 1/4 reference is cited;
  every fixture marked `spec-assumed`.
- **92-U2 Provenance store + recall carry.** Files: `packages/mcp-server/src/index-store.ts`,
  `packages/mcp-server/src/corpus/ingest.ts`. Sidecar rides the existing fail-closed row
  write (same commit, no second phase); migration contract-tested on frozen digests;
  recall carries the class/tag with no second lookup (N3-b).
- **92-U3 Drift findings → brief surface.** Files: `packages/mcp-server/src/brief.ts`,
  `packages/mcp-server/src/reconcile.ts`, `packages/mcp-server/src/corpus/reflect-service.ts`
  (+ new pure comparer `packages/mcp-server/src/corpus/drift-check.ts` per N3-c).
  `reconcile.ts` stays the sole ordering/dedup owner; the check never writes/repairs/reorders.
- **92-U4 Backfill + census + L0.** Files: `packages/mcp-server/src/backfill.ts`,
  `packages/mcp-server/src/docs-archive.ts`, plus L0 folder files
  (`92-CONTEXT/PLAN/VERIFICATION/SUMMARY.md`).

**Done-gate (exact verify commands):**
- `bun test packages/mcp-server/src/corpus/provenance-header.test.ts` — exit 0; fixture matrix
  covers missing-header / malformed-field:`<name>` / future-dated / checksum-mismatch.
- `bun test packages/mcp-server/src/index-store.test.ts packages/mcp-server/src/corpus/ingest.test.ts` — exit 0.
- Hand-edit proof: edit fixture → ingest → finding (ids + field + checksum prefixes only)
  → brief shows drifted graph; `rg -i 'secret|BEGIN.*KEY|token' VERIFICATION.md` empty.
- SUMMARY census by project (verified / legacy-unverified / drifted, counts only).
- L0: discuss decisions in PLAN.md; VERIFICATION.md per-criterion command + exit code;
  dogfood recall query recorded.

---

## Wave 3 — Phase 93, two parallel units (lag metrics | brief header + SLO alert)

**Purpose:** ROADMAP 93 criteria 1–4. Freshness as product on existing surfaces only.
Closes R2 (alert storms) via alert-once. Depends on Wave 2 (provenance + generated-at readings).

**Units + files owned (parallel-safe: disjoint filesets, shared SLO numbers from one discuss):**
- **93-A Lag metrics.** Files: `docs/observability.md`, `packages/mcp-server/src/corpus/telemetry.ts`,
  `packages/mcp-server/src/docs-lag-timer.ts`. Gauges `substrate.docs.provenance_lag_seconds`
  + `substrate.docs.drift_open` (`dataset` attr only) on `GET /metrics`; `null` until a
  stamped row / first check run exists (never a breach).
- **93-B Brief header + SLO alert.** Files: `packages/mcp-server/src/slo.ts`,
  `packages/mcp-server/src/slo-notify.ts`, `infra/vps/substrate-alert@.service`,
  `packages/mcp-server/src/brief.ts` (header/`(stale)` rendering only),
  `packages/mcp-server/src/brief-profile.ts`, `packages/mcp-server/src/planning/steering.ts`.
  Plus **93-U4 proof + L0**: `packages/mcp-server/src/docs-freshness.test.ts` + L0 folder files.
  N5-A4 fallback until discuss answers: SLOs = p95 ingest < 5 min / brief staleness < 15 min;
  drift breach = `> 0 for > 3 polls`; alert once per breach window, quiet period silent;
  withhold = `[prov …]` tag only, line still serves (fail-open read).

**Done-gate (exact verify commands):**
- `bun test packages/mcp-server/src/docs-freshness.test.ts` — exit 0; fixture change ingest time
  matches stopwatch within PLAN tolerance.
- `curl -s $HOST/metrics | grep -E 'provenance_lag_seconds|drift_open'` — gauges present with `dataset` attr.
- `curl -s $HOST/slo | jq .` — corpus/provenance row `unconfigured` pre-stamp, judged post-stamp; `null` never a breach.
- Alert proof: sustained-breach fixture → exactly one Linear issue per breach window
  (timestamps-as-counts in VERIFICATION.md); forced-backlog exactly once; quiet period silent.
- Backlog brief shows staleness header (`X-Substrate-Brief-Provenance: stale`, `X-Substrate-Brief-Drift: <count>`).
- L0 satisfied (discuss SLO numbers recorded, no invented values).

---

## Wave 4 — P3 blinded eval + ADR, Phase 94 (depends: Wave 2 recall path stable)

**Purpose:** ROADMAP 94 criteria 1–4. Evidence decides: demote-to-standby or keep-with-budget.
Closes R8 (non-reproducible evals), R7 (disk pressure), feeds R3/R6 standby proofs.

**Units + files owned (ordered):**
- **94-U2 Blinded runs.** Files: `scripts/corpus-eval.*` (new, ≤3: runner, blinding shim, report),
  `packages/mcp-server/src/planes/lightrag.ts` (read-only config flags for the under-test topology).
  Same corpus + `--seed` → same verdicts within tolerance.
- **94-U3 Decision + topology + L0.** Files: `docs/adr/0008-storage-consolidation.md` (new),
  `docs/ussr-integration.md`, plus L0 folder files. Decision follows the Wave-1
  pre-registered rule mechanically; full numbers table (recall@k, precision, p95, RSS, disk);
  demote = stopped + data retained + restart documented for one full milestone (no delete);
  keep = footprint accepted + budgeted (cap + alert); architecture docs match the running topology.

**Done-gate (exact verify commands):**
- `bun scripts/docs-eval.ts --seed <PLAN-seed> 2>&1 | tee /tmp/eval-run1.log` then rerun same seed —
  verdicts match within PLAN tolerance (R8 reproducibility proof).
- `bun scripts/docs-eval.ts --seed <PLAN-seed> --k 1,5,10` — k=5 gated, k=1/10 reported as context.
- ADR numbers table present; `rg -i 'round.*up|rounded up' docs/adr/0008-storage-consolidation.md` documents
  inconclusive→bounded-rerun, never round-up-to-pass.
- Disk guard: `df -h $DOCKER_DATA_ROOT` before/after published; any run started under the
  2 GiB floor refuses with a named reason instead of measuring.
- Standby bound (if demote): stopped store restarts from retained data within the ADR-published
  bound (R3/R6 proof carried into Wave 5/6).
- L0 satisfied.

---

## Wave 5 — Phase 95, two parallel units (ephemeral lifecycle | limits + duplicate-PG verdict)

**Purpose:** ROADMAP 95 criteria 1–4. Test stack pays cold-start for a clean slate;
every container carries measured limits. Closes R3 (OOM-kill limits), R7 (disk), R6-teardown.
Depends on Wave 4 (topology settled before limits are set).

**Units + files owned (parallel-safe: infra lifecycle vs limits + verdict):**
- **95-U1 Ephemeral stack.** Files: `infra/vps/substrate-mcp.service`,
  `infra/vps/substrate-mcp.service.d/*.conf` (drop-ins only), `scripts/test-entrypoint.*` (new).
  test-pg ×2, test-greptime, test-dragonfly behind explicit up-down owned by test entrypoints
  (start, wait-healthy, teardown incl. volumes, label-filtered; harness never prunes).
  Pre-task **95-U0** folded in here as first step: `packages/mcp-server/src/rehearsal-env.ts`,
  `packages/mcp-server/src/testkit.ts` — duplicate test-PG closed per N4(f):
  canonical = action-owned `SUBSTRATE_TEST_PG_URL`; legacy image-pin cited, no second stack
  started/budgeted; compose profile (if added) sources the same URL contract.
- **95-U2 Limits everywhere + report + L0.** Files: `infra/sandbox/Dockerfile`,
  `infra/vps/substrate.slice`, plus L0 folder files. Memory + CPU limits on every Substrate
  container incl. prod, headroom-inclusive (N5-A5 fallback: limit = peak + max(20%, 128 MB)
  per container, stated; tight only with a recorded OOM-free parallel soak); 7-day peak RSS
  measured by the phase itself.

**Done-gate (exact verify commands):**
- Cold double-run: from a cold host with the stack initially down, full suite green TWICE in a row;
  `docker ps --format '{{.Names}}'` at idle shows prod only (R3/R7 proof).
- `docker inspect` (or slice drop-in) shows memory + CPU limits on every Substrate container incl. prod;
  prod restarts clean under limits with health checks passing (`curl -s $HOST/healthz | jq .`).
- SUMMARY reports reclaimed steady-state RAM/disk + cold-start seconds per run, warm-image AND
  cold-pull (N5-A5 accounting).
- A limit that OOM-kills weekly = gate failure, recorded as such.
- L0 satisfied.

---

## Wave 6 — P5 inventory + HITL-blocked job + drill + sabotage + runbook, Phase 96

**Purpose:** ROADMAP 96 criteria 1–4. The drill is the deliverable. Closes R5 (backup as
secret store) and R6-drill. Depends on Wave 5. HITL-gated by design on U2 only.

**Units + files owned (ordered; U1 ungated, U2 waits for hostname):**
- **96-U1 State inventory (no HITL needed — proceed).** Files:
  `packages/mcp-server/src/blob-store.ts`, `packages/mcp-server/src/blob-store-s3.ts`,
  `docs/runbooks/restore.md` (new). Per-store inventory per N4(g) table; live-session
  authority excluded from the logical archive (native base backup + WAL/PITR by reference);
  quarantine/review text + lease tokens withheld by design; "backups never become a secret store."
- **96-U2 Nightly backup job (HITL: hostname only — destination class/key/retention settled).**
  Files: `infra/vps/substrate-ledger-archive.service`, `infra/vps/substrate-ledger-archive.timer`,
  `infra/vps/substrate-index-archive.service`. Nightly off-box encrypted backup, 7 daily + 4 weekly
  rotation as operator prune (code deletes no archive). NOTHING RUNS until the Owner SSH hostname
  lands in PLAN.md (N5-A6: placeholder-host scaffolding only).
- **96-U3 Restore drill + sabotage + L0.** Files: `packages/mcp-server/src/index-archive.ts`,
  `packages/mcp-server/src/ledger-archive.ts`, plus L0 folder files. Monthly automated drill
  INTO the Wave-5 ephemeral stack only (never prod): restore + fixed known-answer recall smokes
  + ledger continuity + receipt (backup id, duration, smoke results — counts/digests only).

**Done-gate (exact verify commands):**
- `bun test packages/mcp-server/src/index-archive.test.ts packages/mcp-server/src/ledger-archive.test.ts` — exit 0.
- Restore drill on the ephemeral stack: receipt exists (backup id, duration, smoke results,
  ledger continuity); `rg -iE 'BEGIN [A-Z ]*PRIVATE|api[_-]?key|passwd' <archive-dir>/manifest.json` empty
  (R5 secrets-by-reference proof; env names only).
- Sabotage variant: truncated artifact copy → detected + reported, NEVER greened; failure files
  a Linear issue automatically via the dispatcher path (issue count in VERIFICATION.md).
- First drill supervised in-phase; runbook matches the real drill with measured timings;
  nightly job + monthly drill scheduled (`systemctl list-timers | grep substrate`).
- NEVER closes on an unrestored backup. L0 satisfied.

---

## Wave 7 — P6 retention expiry, Phase 97 (depends: Wave 6 — no expiry before backup)

**Purpose:** ROADMAP 97 criteria 1–4. Policy encoded and running; first full cycle reported
in numbers. Settled 30-day gated default governs (7-day text stale until amended).

**Units + files owned (ordered):**
- **97-U1 Policy text.** Files: `docs/memory-governance.md`, `packages/mcp-server/src/memory-expiry-config.*`
  (config + test, 2 files). No fork of the governance doc. Expiry only when the
  abstraction-verified predicate holds (lessons extracted + skill updates written +
  recall-verified attested); otherwise queue to the backlog metric, never expire.
- **97-U2 Expiry engine + holds.** Files: `packages/mcp-server/src/retain-outbox.ts`,
  `packages/mcp-server/src/lease-sweeper.ts`, `packages/mcp-server/src/session-events.ts`.
  Small batches, per-source counts + bytes logged (never content); holds keyed off
  FSM/collector live state (open HITL / open Linear / active loops), never raw age;
  unparseable-date / unknown-class rows never expire; sweep needs `SUBSTRATE_INDEX_SWEEP=apply`
  plus `--apply`.
- **97-U3 State-DB assessment + first cycle + L0.** Files:
  `packages/mcp-server/src/consistency-verify.ts`, plus L0 folder files.
  `~/.hermes/state.db`, Omp history DBs, similars each under policy or explicitly excluded with reason.

**Done-gate (exact verify commands):**
- Accelerated-clock fixtures: `bun test packages/mcp-server/src/memory-expiry-config.test.ts
  packages/mcp-server/src/retain-outbox.test.ts` — exit 0; abstracted→verified→expired proven;
  abstraction-disabled fixture NOT expired and present in the backlog metric;
  held fixture survives its birthday and expires only after the hold clears.
- Steady-state numbers published: bytes/source before-after, backlog trend, first month
  (first full cycle) of expiry logs. Closes only after one full cycle. L0 satisfied.

---

## Wave 8 — P7 ids + recall | brief drift section, then P8 floors + pins + failure proofs

**Purpose:** ROADMAP 98 criteria 1–3 then ROADMAP 99 criteria 1–3 (floors set at the
shipped-system baseline). Closes R1 end-to-end traceability and the R1/R4 failure receipts.

**Units + files owned:**
- **98-A P7 ids + recall (parallel with 98-B).** Files: `packages/mcp-server/src/event.ts`,
  `packages/mcp-server/src/index-store.ts` (nullable correlation-id columns only),
  `packages/mcp-server/src/corpus/ingest.ts`. N5-A2 fallback: opaque string ≤64 chars,
  shape-validated only, never dereferenced/joined; legacy rows NULL + marked; backfill fills
  only ids already present on Linear/Notion links, never fabricated. Any chain/hash diff
  fails the unit.
- **98-B Brief drift section (parallel with 98-A).** Files: `packages/mcp-server/src/brief.ts`
  (always-present section + compact fold), `packages/mcp-server/src/recall-snapshot.ts`
  (correlation-id carry, tolerated absent), `packages/mcp-server/src/service.ts` (pass-through),
  `packages/mcp-server/src/cross-layer-reconcile.ts`, plus `docs/data-planes.md` (recall-in-brief
  drift subsection + runbook queries). N5-A8: fields-only on existing tools
  (`memory_brief`/`memory_recall`/`docs_search` response fields); no new tool without a written
  MCP-review justification in PLAN.md.
- **99-U2/U3 Floors + pins + failure proofs + L0 (after 98-A/B join).** Files:
  `packages/mcp-server/src/mcp.ts`, `packages/mcp-server/src/mcp.brief.test.ts`,
  `packages/mcp-server/src/cache-breaker.test.ts`, CI gate config
  (`package.json` scripts section only), `docs/coverage-floors.md` (new), plus L0 folder files
  (98 + 99). Floors set at the Wave-1 pre-baseline per the Realm template method cited in PLAN.md
  (N5-A9 fallback); every read tool's response schema pinned; schema change = versioned, announced event.

**Done-gate (exact verify commands):**
- Trace queries (documented, existing surfaces only):
  `curl -s '$HOST/metrics' | grep -E 'provenance_lag_seconds|drift_open'` (lag + dataset);
  `curl -s $HOST/slo | jq .` (breach vs `unconfigured` vs `null`);
  `curl -s '$HOST/corpus/anchor?root=<HEX64>' | jq .` (drifted-version anchoring, sidecar checksum as leaf hint);
  `memory_recall` on the owning bank + `recallEnvelopeKey` (`isRecallReplay` vs `isLateRecallSnapshot`).
- `bun test packages/mcp-server/src/mcp.brief.test.ts packages/mcp-server/src/cache-breaker.test.ts` — exit 0 (pins green).
- Coverage gate: baseline report (Wave 1) + `docs/coverage-floors.md` + floors green in CI on the
  gate leg (`bun test` full; floors enforced via `package.json` scripts only).
- Failure receipts in 99-U2 VERIFICATION.md (command + exit code + header capture):
  (1) MCP-down fail-open — brief serves 200 / `complete|degraded`, headers `unknown`,
  drift `not yet checked`, lines untagged (R1 proof);
  (2) kill-during-write fail-closed — no partial state readable, recompute-and-compare shows
  zero kill-attributable `digest-mismatch` (R4 proof).
- Brief proofs: one real lesson traced end-to-end; id-less legacy lesson returned marked legacy;
  seeded drift appears in the next brief and clears after clean reconcile; a real VPS brief shows
  the always-present section (one line when clean/fresh, never silently absent).
- L0 satisfied for 98 and 99 (two dogfood queries, two SUMMARYs with counts only).

---

## Proof-to-risk index (owning wave)

| Proof | Risks | Owning gate |
|---|---|---|
| MCP-down fail-open (brief serves, headers `unknown`, `not yet checked`) | R1 | Wave 8 (99-U2) |
| Kill-during-write fail-closed (no partial state) | R4 → R1 | Wave 8 (99-U2) |
| Sabotage-backup red (truncated copy detected, auto Linear issue) | R5 via R6 path | Wave 6 (96-U3) |
| Double cold-run (suite green twice; prod-only idle) | R3, R7 | Wave 5 (95-U1) |
| Standby restart bound (stopped + retained + rehearsed, one milestone) | R3, R6 | Wave 4 (94-U3) → exercised Wave 6 |
| Alert-once + quiet-period silent (one issue per breach window) | R2 | Wave 3 (93-B) |
| Redact-lock green + planted-offender detector proof | R9 continuous | Every wave (`bun test` lock suite) |
