# Realm loop template — substrate-side adoption

**Adoption statement.** This document is the substrate-side adoption of the
Realm Phase 6 verification template, generalized for loop surfaces. It records
the method once, so any new loop surface (event ingestion, replay, recall,
frontier, …) can adopt it by capturing its own baseline and running the
checker — without re-deriving the rules.

**Evidence that no Realm template exists in-repo.** A repository search for
`realm.*template`, `template.*realm`, and `Realm Phase 6` returns no matches,
and there is no `docs/realm-loop-template.md` or `scripts/loop-realm-check.ts`
before this change (verified by `ls docs/ scripts/` and repo-wide grep; the
closest prior art is the GSPL Phase 8 coverage pair
`docs/loop-coverage-baseline.json` + `scripts/loop-coverage-check.ts`). This
is therefore new, substrate-side adoption — not a port of an existing surface
and not a rename of the loop checker.

## The method

1. **Measure a baseline.** Run the surface's tests with coverage
   (`bun test --coverage <surface test files>`) and capture, per module,
   function and line percentages plus the uncovered line ranges, into a
   baseline JSON of the shape below.
2. **Set floors at the baseline.** Each module's floor equals its measured
   value at capture time. The floor is the contract: a module is compliant
   when its coverage is at or above its floor.
3. **Ratchet only upward.** A floor may be raised when a unit measurably
   improves that module's coverage; it is never lowered silently. Lowering a
   floor requires a named reason recorded alongside the baseline (the
   baseline `note` field), so coverage debt cannot be hidden by rewriting
   the contract.
4. **Mutate the silent-wrong-answer logic.** Coverage proves code ran, not
   that it ran correctly. For logic that can fail quietly (state machines,
   frontier partitioning, proof gates), hand-apply surgical mutants and
   confirm the existing tests kill them — see
   `docs/loop-mutation-report.md` for the worked example (4/4 mutants
   killed). A mutant that survives is a test gap, not a mutation-tool
   problem.
5. **File canary receipts.** After steps 1–4 pass, run the surface's
   end-to-end fixture canary and keep the receipt: one JSON object per run,
   green or red, naming the failing leg. For the GSPL loop this is
   `scripts/gspl-canary.ts` and `docs/gspl-canary.md`. The receipt is the
   evidence that the assembled pipeline — not just the tested units —
   behaves.

## The checker

`scripts/loop-realm-check.ts` implements steps 2–3 generically: given a
module list in a baseline JSON, it verifies each module is at/above its
floor.

```
bun scripts/loop-realm-check.ts [--baseline <path>] [--json]
```

- `--baseline` defaults to `docs/loop-coverage-baseline.json` (the loop
  surface's captured baseline).
- Exit **0** — every module at/above its floor; prints `clean: N realm modules`.
- Exit **1** — at least one module below its floor; the report (or `--json`
  `breaches`) names each module with its floor and actual values.
- Exit **2** — usage or measurement failure: no/invalid baseline, or a
  floor module with no row in the coverage output. An unmeasured module
  never silently passes.

The checker never writes: its baseline is a read-only input, and the
coverage run is read-only. Parser and floor comparison come from
`scripts/loop-coverage-check.ts`, so the two checkers cannot disagree on
what a floor means.

## Baseline shape

Same as `docs/loop-coverage-baseline.json`:

```json
{
	"version": 1,
	"testFiles": ["<test files to measure>"],
	"modules": { "<module>": { "funcs": 100, "lines": 100, "uncovered": [] } },
	"floors": { "<module>": { "funcs": 100, "lines": 100 } }
}
```

`floors` keys must exist in `modules`; percentages are numbers in
`[0, 100]`. Raising a floor is a one-number edit to `floors` (and
`modules`, to keep the capture honest) with the reason in the baseline
`note`.

## Adopting on a new surface

1. Add the surface's test files to a new baseline JSON (or a new section of
   an existing one) and capture the measured `modules`.
2. Copy the measured values into `floors`.
3. Run the checker; it must exit 0.
4. Apply mutants to the surface's silent-wrong-answer logic; record the
   outcome beside the baseline.
5. Wire the surface's canary receipt; file every run's receipt.

Floors are per surface from then on: each surface ratchets independently,
and a regression names its module instead of failing a wall of output.
