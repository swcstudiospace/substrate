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

## Re-run — provenance fix, re-pin, second gate (2026-12-31, later)

- **Driver fix landed:** swcstudiospace/ultrathink PR #747 (merge
  `19d61698`) — the provenance verifier now resolves the driver
  tree's own repository (from its origin remote, read raw so
  `insteadOf` rewrites cannot steer it, anchored to the same
  owner/org as the reviewed repo) for the head/tree comparison,
  keeping `REPO` for the same-repo PR check. Four review rounds;
  findings fixed in code or dispositioned with evidence on the PR;
  score recorded as achieved 2/5 (round 4), no 5/5 claimed.
- **Re-pin landed:** PR #728 (merge `aa7cdf46`) moved `REVIEWER_REF`
  to `19d61698`. Its review ran under the incoming pin: **genuine
  5/5, round 1, 0 findings**, and its TREX stage advanced past
  provenance verification for the first time in the caller topology
  — then failed closed at the next gate, verbatim: `failed sandbox
  transport: host interpreter is writable by an untrusted principal,
  refusing to create host`.
- **What that gate is:** at host creation the driver refuses an
  interpreter the job's own uid can write (file or containing dir,
  owner bit included — the F-1 posture in
  `src/ship/trex/runner-host.ts`). The driver here runs under
  setup-bun's user-local binary (`~/.bun/bin/bun`, owned and
  owner-writable by the runner uid), so the refusal is the check
  working as designed against this workflow's environment, not a
  verifier defect.
- **This PR's remedy:** the workflow installs a root-owned Bun
  before any PR code executes and invokes the driver by that
  absolute path. Round 2 first copied the user-local binary;
  review F-1 replaced that with a download from the official
  oven-sh/bun release verified against the release's published
  sums, and round 3 pins the archive's SHA-256 in the workflow
  itself and installs into a dedicated root-owned directory
  (`/usr/local/lib/muse-review/bun`) — with the binary installed
  in `/usr/local/bin` the interpreter check still refused, and the
  step now logs `stat`/`id` diagnostics so the writability
  evidence is in the job record. A real file, not a symlink — the
  verifier resolves the interpreter's realpath. No check is
  weakened: the driver still runs as the runner uid; only the
  binary's writability changes.
- **This PR is the pilot re-run.** Round 1 of its review recorded
  an incumbent 5/5 with a driver score of 4.5/5 and one minor
  finding outstanding (F-1: the root-owned copy was taken from the
  runner-writable user-local install with no integrity check) —
  fixed in round 2: the workflow now downloads Bun from the
  official oven-sh/bun release and verifies it against the
  release's published SHA-256 sums before the root-owned install.
  Round 1's TREX line also repeated the original provenance
  failure verbatim, for a new reason: by the time it ran,
  ultrathink main had advanced past `19d61698` (PR #748 and
  successors), and the verifier — as specced — requires the driver
  tree HEAD to equal the driver repo's *current* default-branch
  head. The pin in this PR therefore moves to the current driver
  head at push time; TREX can only fire while that head stands.
- **Re-run outcome (four review runs, 2026-12-31):** provenance
  verification passed in three of the four runs — every run whose
  pin was still the driver head at verification time — proving the
  #747 fix live in the caller topology. With the pin fresh and the
  root-owned Bun in a dedicated directory, host creation also
  passed (the `/usr/local/bin` install in round 2 was still
  refused; the dedicated directory was not), and the stage
  advanced to runner worktree materialisation, failing closed
  there: `fresh worktree is not pristine at the pinned commit`.
  The fourth run's provenance check failed because ultrathink
  main merged PR #750 roughly a minute into the run — the
  pin-freshness race, measured. A `ran` verdict was not achieved;
  the narrowed remainder (the worktree-materialisation pristine
  failure, cause not yet isolated) is recorded in the
  multi-provider programme record (REMAINDERS.md §4.2/§4.3).
