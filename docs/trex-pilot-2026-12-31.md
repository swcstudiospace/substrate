# TREX pilot — activation record (2026-12-31)

This repository is the SPE-51266 pilot repo for TREX (the Ultrathink
review driver's reproduction stage). This note records the activation
state so the pilot's evidence is readable from the repo itself.

## Pieces in place

- **Repro plan:** `.muse/repro-plan.json` — landed by PR #717
  (merge `423337bf`). `rehearsalRequired: true`, top-level
  `timeoutMs: 1500000`; base steps `bun install --frozen-lockfile` +
  full `bun test`; classes `light` (install + `bun test
  packages/ledger packages/evidence`), `standard` (install + full
  `bun test`), `full` (standard + the Python suites). No `smoke:*`
  steps: they reach live services and violate the hosted-plan rule.
- **Reviewer pin:** PR #726 (merge `555a588e`) moved `REVIEWER_REF`
  in `.github/workflows/muse-review.yml` from
  `aa65293ccc1069cd371b7158a594ee31d0d3ed46` (Amendment-1 driver) to
  `b143c7b36f60b295bd246f1f50b1b6300c04b2ee` — swcstudiospace/ultrathink
  main, the merge of ultrathink PR #739 (TREX Amendment 2: the env
  opt-in rung deleted; enablement is the in-source constant
  `RUNNER_HOST_RUNG_ENABLED`; the runner rung fires only when
  `verifyRunnerProvenance` passes — driver tree pristine with HEAD and
  tree equal to the GitHub-API-resolved default-branch head and tree,
  and the API-resolved PR object same-repo — and the tree is
  re-verified after the stage, failing the review closed on a
  violation).

## The pilot

This PR is the first substrate PR opened after the pin landed, so its
Muse Review run is the pilot run: the first live exercise of the
Amendment-2 TREX path against this repo's plan. The verdict comment's
`**TREX (shadow):**` line is the pilot evidence of record; the full
outcome (pin move, run timings, verdict, diagnosis) is recorded in
the multi-provider programme record (REMAINDERS.md §4.2/§5-C) by the
activation lane.

Activation was authorised by the owner's TREX activation ruling
(2026-12-31: "Activate TREX — pilot after Amendment 2 lands").
