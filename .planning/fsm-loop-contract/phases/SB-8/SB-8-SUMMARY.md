# SB-8 SUMMARY — Uniform Replay · SPE-45229

**Status: SHIPPED** — branch `fsm/sb-8-uniform-replay`; the PR number,
merge commit and CI record are in the program RUNLOG's SB-8 entry.
Greptile skipped, recorded on the PR.

## Recovery note

The predecessor session ended mid-phase with the implementation
uncommitted on the phase branch (the module, the test suite, the
three registrations, the phase folder). This session verified the
tree piece by piece against SB-8-PLAN/CONTEXT and kept it, with one
root-cause fix (below). The suite as inherited ran 11 pass / 4 fail.

## What shipped

- **SB-8.1 (SPE-45276)** — `packages/mcp-server/src/loop-replay-uniform.ts`:
  the stream classification over a graph's raw ledger rows (envelope,
  one F1 stream per contract table, tee markers, other rows), the
  uniform fold (every stream through the one `replayGraph`; the
  envelope fold seeded over the stored frame), and the
  `graph_replay` MCP read tool registered in all three places
  (mcp.ts, admission.ts class `read`, audit policy fail-open —
  RUNLOG lesson 16, asserted by a registration-guard test).
- **SB-8.2 (SPE-45277)** — the replayed-vs-recorded comparison: the
  recorded side is the production computation (`projectWithDrift` +
  frontier over the same events, drift section included); per-class
  (ready/blocked/terminal) frontier set diffs plus `diffReplay`
  state diffs; F1 streams diffed against ledger-order latest
  (`truth: "ledger-latest"`); the verdict vocabulary
  `matches` / `differs` / `partial` — gaps and markers bound a fold
  to `partial` even when the applied prefix agrees.
- **SB-8.3 (SPE-45279)** — the end-to-end proof in
  `loop-replay-uniform.test.ts`: a sibling-shaped graph (substrate
  envelope stream as the ultrathink feed emits it + an F1
  `swarm.lifecycle` stream copied as data from
  `build_transition_event`'s output shape) driven through the
  module's tool-core function: overall verdict `matches`, replayed
  frontier equal to the recorded frontier set-for-set (terminal
  `[n1, n2]` on both sides), the F1 stream in agreement. Docs: §8
  of `docs/projection-contract.md` (the streams, the stored frame,
  the two truths, the verdict vocabulary, the marker honesty).

No migration, no new event kinds/actions/surfaces (SURFACES 43,
EVENT_KINDS 12, phase-close green).

## The one root-cause fix

The inherited suite failed 4 tests with a single cause: the
envelope stream's refusal counter read the extractor's raw
`skipped`, and `transitionEventsFromLedger` counts **every
action-less payload it refuses** — F1 rows and tee markers are
action-less without being refused envelope rows. The envelope
stream was charged for other streams' rows (an F1-only graph grew
a non-null envelope; a marker bounded the *envelope* verdict to
partial). Fix: the extractor now runs over the envelope-shaped
rows only (`isEnvelopeShaped` — the module's own fingerprint,
already used for classification). A parseable envelope event
always satisfies the fingerprint (the schema requires graph_id /
node_id / seq), so no events are lost and `skipped` means exactly
"envelope candidates refused". Suite: 15/15 after the fix.

## NOT done (stands)

- Nothing run against production: `graph_replay` ships as a tool;
  a live production replay is the operator's to run (the SB-1/SB-3/
  SB-4 precedent, CONTEXT decision 8).
- No cross-graph replay, no replay of non-transition history, no
  repair of diverged projections (CONTEXT gray areas — replay
  reports divergence; it never writes).
