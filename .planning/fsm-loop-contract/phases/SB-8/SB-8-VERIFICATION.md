# SB-8 VERIFICATION — Uniform Replay · SPE-45229

## Gates

- `bunx tsc --noEmit` (inside `bun run verify`) — exit 0.
- Biome lint (inside verify) — 0 warnings.
- `bun run check:phase-close` — exit 0: EVENT_KINDS unchanged at
  12, SURFACES 43 (baseline plus reviewed additions); the audit
  policy lock file green with `graph_replay` in FAIL_OPEN_TOOLS.
- Full `bun run verify` — **exit 0**: test suite **14,352 pass,
  322 skip, 0 fail** (SB-7 baseline 14,337 pass / 322 skip / 0
  fail; net-new is exactly the 15 uniform-replay tests). Python
  suites + repo locks green.
- Two environmental notes, neither a code defect: (1) the first
  verify attempt in the recovery session died at the typecheck
  step because `bunx` is not on this host's PATH (RUNLOG lesson 2)
  — relaunched with the `/tmp/sb8-bin/bunx` shim, typecheck green
  (28.0s). (2) The verify run rewrote `docs/backup-drill-timings.md`
  (the drill's own bookkeeping); reverted before commit, per the
  plan's close-out rule.

## Targeted suites

- `loop-replay-uniform.test.ts` — **15/15 pass** (89 expect()
  calls): the envelope stream (clean match with frontier equality;
  gap → prefix fold + named state/frontier diffs; duplicate seq
  first-wins vs the projector's latest-wins, named; inferred
  provenance carried; refused row counted, never folded, verdict
  partial; untransitioned node keeps its stored state on both
  sides); the F1 streams (own seq space vs ledger-latest; gap →
  named diff; seq/ledger order disagreement named, not hidden;
  refused row under its table while an unknown table still
  replays); markers / other rows / the empty graph (markers
  counted, never folded, bound the overall verdict to partial;
  other rows counted; no rows at all is partial, never an empty
  success); the SB-8.3 end-to-end sibling-shaped graph (verdict
  `matches`, replayed frontier = recorded frontier set-for-set);
  the three-place registration guard for `graph_replay`.
- The suite as inherited from the predecessor ran 11 pass / 4
  fail; all four failures shared one root cause (the extractor's
  refusal counter charging F1/marker rows to the envelope stream),
  fixed in the module — see SB-8-SUMMARY "The one root-cause fix".
  No test was changed to make the suite pass.
