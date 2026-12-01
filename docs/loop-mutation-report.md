# Loop mutation report

GSPL Phase 8 unit U1. Four surgical mutants were applied by hand to the
transition-event (`packages/mcp-server/src/loop-event.ts`) and frontier
(`packages/graph/src/frontier.ts`) logic, run against the existing loop tests,
and reverted before commit. This report is the record; the code is unmutated.

Result: **4/4 killed.** Every mutant was caught by at least one existing test.
`git status` over `packages/` is clean after the runs; the two source files
were verified green again after revert (35 pass / 0 fail).

## M1 — inverted terminal check

- Mutation: `frontier.ts` `partition()`: `if (isTerminalState(node.state))` →
  `if (!isTerminalState(node.state))`, so finished nodes were pushed to
  `terminal` when they were *not* finished and live nodes were never
  classified.
- Killed by (all in `packages/graph/src/frontier.test.ts`):
  - `frontier > diamond: ready is exactly the nodes whose dependencies are terminal`
  - `frontier > chain: a blocked node reports its blocker state and age; a root with no dependencies is ready`
  - `frontier > terminal matching ignores case and surrounding whitespace`
  - `frontier > an edge to a node the graph does not carry never blocks`
  - `graphHealth > buckets sum to the node count and loop-backs stay separate`
- Outcome: 5 failed / 2 passed. Killed.

## M2 — gap-skip removed (unknown-edge guard deleted)

- Mutation: `frontier.ts` `partition()`: deleted the `if (!byId.has(edge.from)
  || !byId.has(edge.to)) continue;` skip, so a dependency edge naming a node
  the graph does not carry was treated as a real blocker instead of being
  ignored.
- Killed by:
  - `frontier > an edge to a node the graph does not carry never blocks`
    (`packages/graph/src/frontier.test.ts`)
- Outcome: 1 failed / 6 passed. Killed by exactly the test that pins the
  unknown-edge rule.

## M3 — off-by-one seq (`min(0)` → `min(-1)`)

- Mutation: `loop-event.ts` `LoopTransitionSchema`: `seq: z.number().int().min(0)`
  → `min(-1)`, so a negative sequence number was accepted instead of refused.
- Killed by:
  - `parseLoopTransition other refusals > a negative seq is refused`
    (`packages/mcp-server/src/loop-event.test.ts`)
- Outcome: 1 failed / 27 passed. Killed by exactly the boundary test.

## M4 — alt-deny (action gate inverted)

- Mutation: `loop-event.ts` `parseLoopTransition()`: the envelope check
  `rec["action"] !== LOOP_TRANSITION_ACTION` (refuse any *other* action) →
  `===`, so the *matching* action was refused and foreign actions were
  accepted.
- Killed by:
  - `parseLoopTransition other refusals > a different action names another event and is refused`
  - `parseLoopTransition other refusals > the matching action parses and is stripped from the event`
    (both in `packages/mcp-server/src/loop-event.test.ts`)
- Outcome: 2 failed / 26 passed. Killed by both sides of the gate.

## Notes

- Mutants were applied with a one-line edit each, the relevant test file run
  (`bun test <file>`), failures recorded verbatim, then `git checkout --` to
  revert. No mutant text remains in the tree.
- No surviving mutant was found in this pair of units; the transition-event
  v1/v2 subtleties covered by `docs/fabric-coverage-baseline.json` (a
  different coverage type) are unaffected.
- Not mutated here: `loop-graph-query.ts`, `loop-graph.ts`, `loop-hotstate.ts`,
  `loop-anchor-verify.ts`, `loop-truth.ts` — the sub-100% line rows in
  `docs/loop-coverage-baseline.json`. A follow-up unit can mutate those once
  their uncovered lines are covered (mutating uncovered code cannot be killed
  by definition).
