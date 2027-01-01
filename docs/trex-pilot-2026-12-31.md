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

## Materialisation gate — diagnosed and fixed (2026-12-31, later still)

After the provenance fix (ultrathink PR #747) and re-pin (PR #728),
the pilot re-run (PR #730) passed provenance and host creation, then
failed closed at runner worktree materialisation, verbatim:
`runner worktree materialisation failed: fresh worktree is not
pristine at the pinned commit`. The verdict carries no offending
entry; the cause was isolated by local reproduction against this
repository's tree at the PR #730 head (`5cc223c3`), driving the
pinned driver's `createRunnerSandboxHost` directly:

- Clean `$RUNNER_TEMP`: `acquire` succeeds on the full substrate
  tree (4,483 files) — every `verifyPristine` sub-check passes.
- `$RUNNER_TEMP` containing the empty `bunfig.toml` this workflow
  itself creates before invoking the driver: `acquire` fails with
  the exact CI message. Reproduced on a two-file fixture repo as
  well, so the failure is tree-independent.
- The same file one level down (`$RUNNER_TEMP/driver-config/bunfig.toml`):
  `acquire` succeeds.

Mechanism: the runner host uses `$RUNNER_TEMP` as its tempRoot, and
`verifyPristine`'s ancestor-plant check refuses any plant-named file
(`bunfig.toml`, `.bunfig.toml`, `package.json`, `tsconfig.json`,
`node_modules`) sitting directly in tempRoot or in any ancestor of
a materialised worktree — a deliberate fail-closed posture (the
host cannot distinguish the workflow's empty neutralisation file
from a planted one, and Bun config resolution from a worktree under
tempRoot would consult it). The caller workflow and the runner host
were therefore in self-conflict: the reference workflow's own
`--config` neutralisation guaranteed TREX could never materialise
in the caller topology.

Fix (this PR): the workflow writes its empty bunfig to
`$RUNNER_TEMP/driver-config/bunfig.toml` and points `--config` at
it — the neutralisation is byte-for-byte the same empty file, one
directory down, where it is not an ancestor of the worktrees. No
driver code or security semantics changed. The same placement fix
is owed by every other caller workflow carrying the
`$RUNNER_TEMP/bunfig.toml` line before TREX can fire there. The
pin also moves to ultrathink main `1b91f83f` so this PR's first run
is the pilot re-run under a stillness window on the driver repo.

## Second gate - the handle lease (run 2, diagnosed and fixed)

Run 2 (head 93895ab6, driver pin 1b91f83f) held the stillness window:
provenance passed, host creation passed, and **materialisation passed**
- the bunfig placement fix above works. The stage then failed one gate
deeper:

> TREX (shadow): failed sandbox unknown-handle: no live handle for this
> slot and token.

Cause, isolated and reproduced locally against the real runner host and
this tree: the host's default handle lease is 60,000 ms, charged from
acquire entry, and nothing in the TREX path set a longer lease or
heartbeated. Acquire's own setup (source-leaf pinning, materialisation,
pristine verification) plus the first step's re-verification consume
the lease on any real-sized tree; the host reaps the handle mid-plan
and the next step dies. Local reproduction (clean RUNNER_TEMP):

    LEASE: ACQUIRED after 605058ms (lease was 60000ms from acquire entry)
    LEASE: run 1 THREW kind=expired
    LEASE: run 2 THREW kind=unknown-handle: no live handle for this slot and token

Fix: ultrathink PR #755 (merged 2d8c0907) - runRepro now acquires with
a lease sized from the plan's own budget (total declared step budget
plus one longest-step allowance for host setup, capped at 6h) and
heartbeats between steps, on the caller's clock, using only the
existing host seams. Three review rounds; all findings minor, each
fixed or evidenced on the PR; scores recorded as achieved (incumbent
3/5, driver 3.5/5); merged on the recorded basis.

Run 3 re-pins REVIEWER_REF to 2d8c0907. Success remains a `ran`
verdict; anything short of it is recorded, not claimed.

## Third gate - post-run pristine vs plan-step effects (run 3, characterised)

Run 3 (head 0b4c93b2, driver pin 2d8c0907, window held) passed the
lease gate: the stage acquired, materialised, and EXECUTED the plan.
Review score 5/5. The TREX stage then failed at the post-run integrity
check:

> TREX (shadow): failed sandbox transport: runner worktree was
> tampered with during the run; refusing to return its result as the
> verdict.

Isolated locally with an instrumented runner host (scratch only) on
this tree at the pinned commit. A no-op run (/bin/true) passes every
check. The plan's first light step, `bun install --frozen-lockfile`,
trips exactly three of the nine tamper branches:

    TAMPERDBG {"during":true, "tamperFp":true, "pristine":true,
               "config":false, "planted":false, "sourcePlants":false,
               "gitEnv":false, "indexStamp":false, "indexDigest":false}

In a plain clone the same steps leave `git status`, `git diff` and the
index byte-identical - no tracked content changes at all. What changes
is the filesystem around the tracked content: install creates
node_modules/ inside the worktree. The host's post-run model requires
the worktree to remain the pinned tree exactly - verifyPristine does a
full-tree walk that rejects any extra entry, and the fingerprint set
is ctime-based, polled during the run. That model was built for the
review loop, where the executed payload is untrusted and any tree
change invalidates the verdict. The repro stage instead runs the
repo's own trusted plan steps, whose purpose is to change filesystem
state (install, build, test). Under the current semantics no plan with
an install or build step can produce a `ran` verdict on a real tree.

This is a design question for the TREX owners, recorded here rather
than patched around: how should the repro stage reconcile plan-step
side-effects with verdict integrity (re-baselining expected step
effects, verifying tracked content instead of the whole tree, running
steps in a disposable copy, or another shape)? The caller-side fixes
from gates 1 and 2 stand on their own and are landed by this PR; the
goal_023ef75a691d caveat does NOT discharge - success remains a `ran`
verdict, which now waits on the owners' ruling on this gate.

## Fourth gate — gate 3 ruled and fixed; run 4 (2027-01-01)

- **Owner ruling (2027-01-01 11:39 AEDT):** "Verify tracked content
  only — install/build side-effects are expected step effects." The
  design question run 3 left open is answered: the repro stage
  verifies tracked content; untracked step effects are not tampering.
  The ruling was confirmed unchanged at 12:28 AEDT, after the fix
  PR's review put the detection-loss challenge to the owner directly
  through the wave question on that PR.
- **Driver fix landed:** swcstudiospace/ultrathink PR #756 (merge
  `ebfca923`) — `verifyPristine` gained a tracked-content mode used
  for the post-run judgement on every run and for the entry gate of
  a handle that has completed a judged run (`completedJudgedRun`);
  in-workdir ancestor directories left the per-run tamper
  fingerprint set. Tracked entries are still verified exactly
  (index records/flags re-derived against the pinned tree, per-entry
  blob/mode/symlink checks, `.git`/HEAD/config validation, gitlink
  emptiness), and tracked tampering — write, delete, directory or
  symlink replacement, gitlink content — still rejects, pinned by
  tests. Review: incumbent 3/5 recorded as achieved; F-3 fixed in
  code and closed; F-1/F-2/F-4/F-5 and re-raises F-6–F-9
  dispositioned as ruled behaviour (F-7's mechanism disproven by
  code) on the PR; merged on the recorded basis — the two Bun legs
  are baseline-red on main (Bun latest: 3 tsc errors in untouched
  files; Bun 1.2.x: 23 failing tests byte-identical to main's own
  CI run 52922210951, none in the trex surface).
- **This PR is the pilot re-run (run 4).** It re-pins REVIEWER_REF
  `2d8c0907` → `ebfca923`. Success remains a `ran` verdict; anything
  short of it is recorded, not claimed.

## Run 4 outcome (2027-01-01, later)

- **Vehicle:** PR #737 (merge `ba3e342a`), Muse Review run
  `53070002009`. Reviewer: the gate-3 driver itself (`ebfca923`).
  Incumbent score 5/5, round 1; one minor finding (F-1, the ruled
  semantics restated by the ai-security stage) dispositioned as
  ruled behaviour on the PR.
- **TREX verdict (verbatim):** `failed sandbox transport: runner
  worktree was tampered with during the run; refusing to return
  its result as the verdict.` A `ran` verdict was not achieved;
  the goal_023ef75a691d caveat does NOT discharge.
- **What moved underneath the identical verdict:** isolated locally
  with an instrumented runner host (scratch only) on this tree at
  the PR #737 head (`42f3baf8`), driving the merged driver through
  the plan's light steps on one handle. The install step threw the
  same transport error with this post-run judgement map:
  `{"during":true, "tamperFp":true, "pristine":false,
  "config":false, "planted":false, "sourcePlants":false,
  "gitEnv":false, "indexStamp":false, "indexDigest":false}`.
  Run 3's map had `pristine:true` — the gate-3 fix closes that
  branch: the post-run tracked-content `verifyPristine` accepts
  the worktree with the install's untracked step effects present.
- **The remaining refusal is the ctime fingerprint half
  (`during`/`tamperFp`).** The changed-fingerprint paths at
  judgement contained no tracked working-tree file and nothing
  inside the workdir. They group as: (i) the host's own
  trusted-home directory — the poll's first trip; the run's
  tooling writes into its HOME during install; (ii) the source's
  git admin files the host itself maintains (`.git/config`,
  `.git/info/attributes`, `.git/info`, the worktree's
  `config.worktree`); (iii) absent-path plant probes
  (`node_modules`/`bunfig.toml`/`.bunfig.toml`/`package.json`/
  `tsconfig.json`) in ancestor directories of the workdir and the
  source; (iv) the git executables' paths — the reproduction ran
  on a shared machine, and that group is not attributed to the
  run.
- **Narrowed remainder:** the fingerprint set's non-content paths
  still move for reasons other than tracked-content changes, so a
  plan step that writes through its HOME (any real install) still
  cannot earn a `ran` verdict. A distinct, smaller question than
  gate 3 — the fingerprint set's non-content paths, not tracked vs
  untracked content — recorded here for the TREX owners rather
  than patched around. The caveat stays live in this form.
