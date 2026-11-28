# Phase 115 plan — F13 recall eval harness

Scope: judge-based recall scoring, regression suite, and per-plane coverage
matrix for recall quality over F6 `memory_recall`
(`packages/mcp-server/src/memory-recall.ts`) and F2 graph expansion.
Deterministic rules-based judge only (no LLM dependency for the gate);
fake-first, fake-only for green — live spot-checks recorded as evidence,
never required. Tracer-first: graded set + judge lands before the runner.

## Task 1 — Graded query set + deterministic rules judge (tracer)

- New pure `packages/mcp-server/src/recall-eval.ts`: `GradedQuery`
  (`{ query, expectedDocs: string[], expectedEntities: string[], plane }`),
  `scoreRecallGrade(hits, grade, k)` (recall@k over expected docs/entities),
  `scoreProvenance(hits, grade)` (fraction of hits carrying
  verifiable provenance: bank id / doc key / graph node ref), combined
  `scoreGrade` (`{ recallAtK, provenanceHit, pass }` with a fixed
  pass threshold constant). Pure, no I/O, no network.
- New fixture `packages/mcp-server/fixtures/recall-eval/golden.json`:
  ~20–30 graded queries spanning memory / docs / skills planes, each with
  expected doc keys and entity/node ids drawn from the existing fake-banks
  shape used by `memory-recall.test.ts` (D26-03/D26-05 fakes), so the whole
  set answers offline.
- Test: `packages/mcp-server/src/recall-eval.test.ts` — judge math on
  hand-built hit lists (full hit, partial hit, provenance missing,
  empty), fixture schema validity (every graded query has ≥1 expectation,
  planes named), threshold boundary.

Acceptance: tracer scores a fake hit list end to end; judge is pure and
deterministic (same hits → same scores, no clock/random/LLM).

## Task 2 — Harness runner + baselines + coverage matrix

- New `scripts/recall-eval.ts` (offline only): loads `golden.json`,
  answers each query through `recallAcrossBanks`-equivalent over the fake
  banks server (same fakes as `memory-recall.test.ts`; never a live
  server), scores with Task 1 judge, prints per-grade rows plus aggregate
  recall@k / MRR / provenance-hit and a per-plane coverage matrix
  (plane × queries / recall@k / provenance-hit). Flags: default human
  table, `--json` one object, `--write-baseline` records
  `scripts/recall-eval.baseline.json`. Regression rule: recall@k drop
  > 0.02 or MRR drop > 0.03 vs baseline fails (exit 1); a rise prints a
  hint to re-baseline. Modeled on `scripts/docs-eval.ts` + committed
  `docs-eval.baseline.json` conventions.
- Test: `scripts/recall-eval.test.ts` — runs the harness against the fake
  banks, asserts matrix shape (every plane present), asserts the
  regression rule fires on a deliberately degraded fake run and passes on
  the committed baseline.

Acceptance: `bun scripts/recall-eval.ts` green offline; matrix shows all
planes; degraded fakes fail the gate.

## Task 3 — Gate wiring + run tracking + SUMMARY spec

- Wire the gate: `scripts/verify.ts` invokes the recall-eval check
  (or a dedicated `eval:recall` package.json script called from verify —
  implementer's choice, one place only), so regressions fail the gate
  without a new CI step. `--live` spot-check mode (asks a running
  server, recorded as evidence only, exit never gates green) stays out
  unless trivial — deterministic offline gate is the requirement.
- Tracking: each run appends `{ date, recallAtK, mrr, provenanceHit,
  perPlane }` to `scripts/recall-eval.history.jsonl` (created by
  `--write-baseline`/normal runs, committed); drift visible as scared
  history across milestones.
- SUMMARY spec (what the phase SUMMARY must contain): per-plane coverage
  matrix table (plane × queries / recall@k / MRR / provenance-hit),
  baseline comparison (delta vs `recall-eval.baseline.json`), gate result
  (pass/fail + failing grades if any), and drift note (history depth,
  direction of movement). Feeds milestone audit evidence for F6/F2.

Acceptance: a recall regression fails `bun run verify` (or the single
wired command); SUMMARY carries the matrix, deltas, and drift note.

## Verification

`bun test` on the new/touched files, `tsc --noEmit`, `biome lint` on
touched files. Fake-only: no live server, no LLM calls. No commit.
