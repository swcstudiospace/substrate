# Phase 136 — Memory fabric cross-plane recall (XFD-71…80, SWC-678)

Branch `gsd/v119-p136-memory-recall` → main. Catalogue:
`.planning/issue-programming/cross-resource-fabric-100.md` Phase 136.

## Implemented

| XFD | What landed | Proof command(s) and result |
|---|---|---|
| 72 | Per-plane deadlines in the compose fan-out (`anda/recall-compose.ts`): each plane races only its own `planeDeadlinesMs`; a late plane settles `timed-out` in `planeResults` (never `ok`) with `source_timed_out:<name>`; merged hits keep plane+id provenance entries (`sources[]`). | `bun test packages/mcp-server/src/anda/recall-compose.test.ts` — deadline-injection test (late hindsight plane timed-out, others ok) passes |
| 73 | Anda Space provisioning PLAN only (`anda/space-plan.ts` + `bun run anda:space-plan`): desired `sub-<surface>` + `sub-shared` vs existing; create/exists/refuse diff printed; apply path absent/refused (exit 2). Read-only `SpaceListPort` — no create method exists to call. | `bun test packages/mcp-server/src/anda/space-plan.test.ts` (fake Nexus port); `bun run anda:space-plan --existing=sub-omp,sub-shared` exit 0; `--apply` exit 2 refused |
| 74 | Bank→space registry file (`memory-space-registry.json`, 44 rows) + drift check (`memory-space-registry.ts`, `bun run memory:space-drift`): mismatched/unmapped surfaces, banks, spaces listed; cross-scope default-deny (`canAccessSpace`, `spaceForBank` null when unmapped). | `bun test packages/mcp-server/src/memory-space-registry.test.ts`; `bun run memory:space-drift` → "registry clean: no drift", exit 0 |
| 76 | Greptime promotion gate (`greptime-recall.ts` + `config.ts`): `SUBSTRATE_RECALL_GREPTIME=enforce` refuses boot in `loadConfig` unless a recorded `SUBSTRATE_RECALL_GREPTIME_EVIDENCE=MF7-SOAK-<date>-<sha256>` row is present; the error names the variable. New var registered in `flag-registry.ts`; `bun run config:reference` regenerated `docs/config-reference.md`. Gate + tests only — no live soak run (operator window). | `bun test packages/mcp-server/src/greptime-recall.test.ts packages/mcp-server/src/config.test.ts packages/mcp-server/src/flag-registry.test.ts` passes |
| 77 | Content-hash join dedupe in the compose merge: key is sha256 of normalized text; the same memory in three planes survives as one cited result with all provenances attached (score = max). | compose test "same memory in three planes merges to one cited result" passes |
| 78 | Freshness down-weighting: plane lag (warehouse freshness fact pattern) above the stale threshold multiplies that plane's scores by 0.5 and flags its provenance entries `stale: true` — never silently equal-ranked. Opt-in via `planeLagMs`, so existing rankings are unchanged. | compose test "stale plane is down-weighted and flagged stale" passes |
| 79 | Golden-question eval harness (`golden-recall-eval.ts`, report-only): fixed fixtures in-module, per-plane hit counts vs baseline, a drop is a labeled `regression` finding (never a throw/silent pass); a down live twin leg skips clean (`skippedPlanes`). | `bun test packages/mcp-server/src/golden-recall-eval.test.ts` passes |
| 80 | Provenance export (`recall-provenance-export.ts`): each source carries plane, id, commit/file ref when present, sha256 content hash; bounded by source-count/field-length/byte caps; oversize refused whole, never truncated. | `bun test packages/mcp-server/src/recall-provenance-export.test.ts` passes |

## Parked (recorded, not implemented)

| XFD | State |
|---|---|
| 71 MF16 exact-read | **Spec only:** `MF16-EXACT-READ-SPEC.md` beside this file proposes the minimal one-method `NexusPort.exactRead` slice + an owner decision-record template (approve slice vs waive condition 3). No lane tally fabricated; v1.17 archive stays held pending the owner. |
| 75 LightRAG LLM-mode | **Parked — operator decision.** No change made: LightRAG stays naive-only (`SUBSTRATE_LIGHTRAG_QUERY_MODE` unchanged). Decision (execute graph/hybrid in a bounded window, or re-record naive-only with a review date) belongs to the operator; record the outcome in `docs/data-planes.md` lineage when taken. |
| 76 live soak | Gate + tests implemented; the shadow soak window and evidence row itself are an operator-run live step (no live window run in this PR). The gate's recorded-row registry (`RECORDED_GREPTIME_SOAK_ROWS`) is empty until that row exists, so `enforce` refuses boot on any merely well-formed id. |

## Gates run in this clone

- `bunx tsc --noEmit` — clean (0 errors).
- Focused suites: recall-compose, space-plan, memory-space-registry,
  golden-recall-eval, recall-provenance-export, greptime-recall (+service),
  config, flag-registry, memory-recall(-budget), tandem-recall, anda/wiring,
  canary-golden×3, service-tandem-scope, scripts/config-reference — all pass.
- `bun test scripts/code-ratchet.test.ts` — 59 pass (no new casts/any).
- `bunx biome check` on every touched TS file — clean.
- `bun run check:phase-close` — pass (240 tests); it checks event/surface
  vocabulary only and does **not** require ROADMAP/STATE lines, so no append
  was made to shared STATE history (drill-down docs carry this phase).

## Principles applied (and the choice each changed)

- **Name the data shape first** — `RecallPlaneProvenance` / `RecallPlaneResult`
  were defined before the merge was touched, so deadline, dedupe, stale and
  provenance all read/write one shape.
- **Smallest change / reuse existing seams** — deadlines, hash-join and stale
  weighting landed inside the existing compose merge (fixed source order kept)
  instead of a new merge module; the gate mirrors the MF7 pattern in
  `greptime-recall.ts` + `config.ts` rather than a new config system.
- **Deletion before addition / no apply path** — XFD-73's port is read-only by
  construction; refusing `--apply` is the feature, not a missing part.
- **Prove against the real artifact** — CLI commands were run (`anda:space-plan`,
  `memory:space-drift`), not just unit-tested; the registry file is generated
  from the same `SURFACES` derivation the drift check compares against.
- **Never silently degrade** — late planes read `timed-out`, stale hits read
  `stale`, oversize exports refuse whole, golden regressions are labeled
  findings. Each failure mode is visible in the output shape.
