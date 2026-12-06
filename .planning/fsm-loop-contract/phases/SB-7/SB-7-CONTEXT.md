# SB-7 CONTEXT — The Cross-Project Graph Corpus · SPE-45227

## Locked decisions (discuss step, from UPLIFT.xml + repo/sibling evidence)

1. **The namespace already exists; this phase builds its read model.**
   Every project's graphs already live in one index namespace —
   `graph_index` + `graph_nodes` + `graph_edges` + `graph_steps`
   (ADR 0004's coordination index). SB-7 adds no store and no
   migration: it adds the corpus read model over those tables
   (`loop-corpus.ts`, registry-pattern driver + facade,
   `IndexStore.corpus()`), the similarity/history/rollup surfaces,
   and the board rollup. What was missing was never the namespace —
   it was a surface that treats the index *as* a corpus: project
   named on every answer, structure computed, matches served.
2. **Project is the graph's repo, named on every row and answer.**
   `graph_index.repo` is the project scope the index already
   carries. A graph with no repo reads project `unattributed` —
   never guessed, never silently merged into another project's
   counts. List surfaces accept a project filter and honour it
   exactly; similarity is cross-project *by design* and says so per
   match (`same_project: false`), which is the feature, not a leak.
3. **Waves are levelled from the stored edges, by the frontier
   adapter's convention.** `toFrontierGraph` (loop-graph-query.ts)
   is the authority on stored edge meaning: a `blocks` edge flips,
   every other non-`loopback` kind reads as `depends` (`from` waits
   on `to`). A node's wave is its longest dependency chain: 0 with
   no dependencies, else 1 + the max wave of its dependencies.
   `loopback` edges never level (they are cycles by design). The
   levelling is a bounded relaxation (at most node-count passes), so
   a depends cycle converges to the longest acyclic reading instead
   of looping.
4. **Signature and similarity are UT-2's, verbatim.** The wave
   signature is the widths comma-joined (`"1,3,2"` —
   `waveSignature` in claude-ultrathink's `src/think/history.ts`);
   distance is the summed absolute per-wave width difference; a
   different wave count is a different structure, not a far one;
   `exact` = distance 0, `near` = distance ≤ 2
   (`MAX_TEMPLATE_DISTANCE`). The corpus deliberately does not
   invent a second similarity semantics: UT-2's compiler is the
   consumer, and a match must mean the same thing on both sides of
   the seam.
5. **History records are served in the consumer's shape.** The
   `corpus_history` surface returns records field-for-field in
   UT-2's `GraphHistoryRecord` shape (`graphId`, `repo`, `project`,
   `outcome`, `waves`, `nodeKinds`, `durationsHours`) so a
   `HistorySource` implementation on the ultrathink side is a
   transport, not a translation. Two honest gaps, named in the
   answer's provenance block rather than filled: **node kinds are
   not recorded in the index** (UT-2's kinds are its think taxonomy;
   `nodeKinds` serves `{}` with `node_kinds_recorded: false`), and
   **durations exist only where envelope transitions were
   recorded** (per node: last − first `wall_ts`, in hours; nodes
   without two recorded transitions have no entry). Outcome is the
   graph's index `status`, named as recorded; which outcomes teach
   (UT-2 learns from shipped graphs only) is the consumer's rule,
   not the corpus's.
6. **Rollups are a board query (SB-7.3).** `boardCorpusRollups`
   (query id `corpus-rollups`) in `loop-board.ts`, pure over
   per-graph inputs ({project, frontier ready/blocked/terminal,
   health state counts}) rolled up per project with a totals row.
   The `corpus_rollups` MCP tool computes the inputs through the
   existing loop deps (projection + frontier + health, the
   `graph_frontier` path) over a bounded scan (default cap 200
   graphs, `cap_reached` reported) — a rollup over a capped window
   says so, never presents itself as complete.
7. **Four read tools, registered in all three places up front**
   (RUNLOG lesson 16): `corpus_graphs`, `corpus_similar`,
   `corpus_history`, `corpus_rollups` — mcp.ts registration,
   admission.ts class `read`, audit policy fail-open, each with the
   SB-1/SB-3/SB-4/SB-5 comment pattern. No new event kinds, actions
   or surfaces; no REST route (the MCP-only convention).
8. **Done-when, honestly scoped.** "One real cross-project template
   match is served and cited by the consuming project's plan." The
   serving proof is the live-Postgres suite: two repos' graphs in a
   throwaway index, one a structural twin of the other,
   `corpus_similar` serving the twin as an exact cross-project
   match with its source project named. The citation lands where
   the consuming project keeps its record: a comment on SPE-45161
   (UT-2's issue) naming the served match and `corpus_history` as
   the production source behind UT-2's `HistorySource` seam, plus
   the match recorded in SB-7-SUMMARY. Production index rows are
   never seeded by a test; wiring a live `HistorySource` in the
   ultrathink repo is that program's follow-up, named on its issue.

## Gray areas deferred by default

- No corpus write path: registrations already arrive through
  `graph_register` and the feeds; the corpus is a read model.
- No embedding-based similarity: structural match is the contract
  UT-2 consumes; semantic similarity over LightRAG/Hindsight is a
  different feature with a different consumer, not smuggled in.
- No per-graph duration distributions (p50/p90): UT-2 computes
  distributions from the records it is served; the corpus serves
  the observations.

## Done when (from the program prompt)

One real cross-project template match is served and cited by the
consuming project's plan — per decision 8: served by the pg-proven
surface with the source project named, and cited on SPE-45161 and
in SB-7-SUMMARY.
