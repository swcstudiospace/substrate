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

## Pilot outcome (first run, recorded 2026-12-31)

- **Vehicle:** this PR (#727), Muse Review run `52888205325`
  (job 02:41:42Z → 02:43:24Z). Reviewer: the Amendment-2 driver
  itself (`b143c7b3`, read by the driver from its own checkout).
  Score 4/5, round 1; the one finding (F-1, on this file) is
  addressed by this section.
- **TREX verdict (verbatim from the verdict comment):**
  `**TREX (shadow):** skipped realm-transport-missing:
  runner-host provenance unverified (the executing driver tree HEAD
  does not match the default-branch head resolved from the GitHub
  API).`
- **What that means:** the plan loaded and passed the driver's
  rehearsal validation, the runner rung was reached (in-source
  enablement + hosted context), and Amendment 2's provenance
  verification then failed the stage closed at its first check. The
  verifier resolves the default-branch head of `REPO` — in this
  caller workflow `swcstudiospace/agent-substrate` — and requires
  the executing driver tree's HEAD to equal it; the driver tree is
  the pinned `swcstudiospace/ultrathink` checkout (`b143c7b3`), so
  the comparison cannot pass in the ADR-0021 caller topology, where
  the reviewed repo and the driver repo are different repositories.
  No repro step executed; enforcement stayed advisory (shadow), and
  the review itself completed normally. The same verdict appeared on
  the pin PR (#726) minutes earlier.
- **Next step:** a driver-side fix in swcstudiospace/ultrathink
  (resolve the driver tree's own repository for the head/tree
  comparison; keep `REPO` for the same-repo PR check), then re-pin
  and re-run this pilot. The full record lives in the multi-provider
  programme record (REMAINDERS.md §4.2/§5-C).
