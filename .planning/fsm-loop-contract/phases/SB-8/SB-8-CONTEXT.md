# SB-8 CONTEXT — Uniform Replay · SPE-45229

## Locked decisions (discuss step, from UPLIFT.xml + repo/sibling evidence)

1. **The fold already exists; this phase makes it uniform and
   served.** `loop-replay.ts` folds a graph's envelope transitions
   (`replayGraph`: seq order, first-wins on duplicate seq, stop at
   the contiguous prefix, gaps named) and diffs the result against
   truth (`diffReplay`). What it has never folded is an F1 contract
   event, and nothing serves replay as a surface: the canary and
   scorecard scripts consume the fold locally, over data they
   gather themselves. SB-8 adds the uniform stream classification
   over a graph's ledger rows, the replayed-vs-recorded frontier
   comparison, and one read tool — `graph_replay` — beside the
   graph queries. No new fold semantics.
2. **One fold, every stream.** A graph's ledger rows classify into
   streams exactly as SB-5's trace classifies them: substrate
   envelope transitions (extracted by `transitionEventsFromLedger`,
   the recorded side's own extraction), F1 contract events
   (`kind: "transition"` with a string `table`) grouped per table,
   tee markers (a `loop.transition` the Swarm tee evidenced without
   its F1 fields — counted, named, never folded), and everything
   else (counted). Every stream folds through the same
   `replayGraph`; the two seq spaces (envelope, `f1:<table>`) are
   never merged into one numbering (SB-5's rule).
3. **The replay starts from the stored frame.** The stored graph
   (the index's nodes/edges/states) is the registration frame; the
   stream is the history folded over it. A node the stream never
   transitions keeps its stored state on both sides, so the diff
   isolates exactly the stream's fidelity — a node whose state the
   ledger cannot account for past a gap is named by the diff, and
   an event-less node is not a false diff. (This mirrors
   `projectLoopTransitions`, whose prior is the stored graph.)
4. **The recorded side is the production computation.** Recorded
   states and frontier come from `projectWithDrift` +
   `toFrontierGraph` + `frontier` over the same events — the exact
   path `graph_frontier` serves — including its drift section,
   which rides along in the answer. The replayed frontier is the
   same `frontier` over the replayed graph. Comparison is per
   class (ready / blocked / terminal node-id sets) plus the
   per-node state diff (`diffReplay`).
5. **F1 streams diff against the ledger's own latest.** No
   independent projection exists for a sibling table — its
   recorded state is the last F1 event per entity in ledger
   order. An F1 stream's diff therefore compares the seq-ordered
   fold against ledger-order latest states: agreement means the
   stream is internally consistent; a gap or a seq/ledger order
   disagreement is named. This is stated in the answer's shape
   (`truth: "ledger-latest"`), never dressed as a projection
   comparison.
6. **Verdict vocabulary.** Per stream and overall:
   `matches` (fold complete, no gaps, no diffs), `differs`
   (diffs named), `partial` (gaps or unreplayable markers bound
   the fold; what was applied is still reported). A graph with no
   replayable rows at all reads `partial` with the reason — never
   an empty success.
7. **One read tool, registered in all three places** (RUNLOG
   lesson 16): `graph_replay` — mcp.ts registration, admission.ts
   class `read`, audit policy fail-open. No new event kinds,
   actions or surfaces; no REST route.
8. **Done-when, honestly scoped.** "One real sibling graph
   replays end-to-end and its replayed frontier matches its
   recorded one." The proof is the end-to-end suite over
   byte-shaped sibling streams (the envelope as the ultrathink
   feed emits it; the F1 event copied as data from Swarm's
   `build_transition_event`, SB-5's fixture discipline) driven
   through the real fold, projection and frontier code: the
   replayed frontier equals the recorded frontier, set for set.
   Nothing is run against production (the operator-surface
   precedent of SB-1/SB-3/SB-4); a live production replay is the
   operator's to run once the tool ships.

## Gray areas deferred by default

- No replay of non-transition history (notes, HTIL, steering):
  replay is a state-machine surface; other kinds are counted as
  other rows, not folded.
- No cross-graph replay (a run's child graphs replay by their own
  graph ids — SW-4's nesting names them; a rollup replay is a
  different feature).
- No repair: replay reports divergence; it never writes a
  corrected projection.

## Done when (from the program prompt)

One real sibling graph replays end-to-end and its replayed
frontier matches its recorded one — per decision 8: proven over
the byte-shaped sibling streams through the production fold and
frontier code, with the gap and marker cases named in the same
suite.
