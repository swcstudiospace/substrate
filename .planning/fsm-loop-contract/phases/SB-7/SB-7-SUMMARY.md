# SB-7 SUMMARY — The Cross-Project Graph Corpus · SPE-45227

**Status: SHIPPED** — branch `fsm/sb-7-graph-corpus`; the PR number,
merge commit and CI record are in the program RUNLOG's SB-7 entry.
Greptile skipped, recorded on the PR.

## What shipped

The corpus is a read model over the index namespace every project's
graphs already live in (`graph_index` + `graph_nodes` + `graph_edges`,
ADR 0004) — no new store, no migration, no new event kinds, actions
or surfaces. What was missing was never the namespace; it was a
surface that treats the index *as* a corpus.

- **SB-7.1 (SPE-45270)** — `packages/mcp-server/src/loop-corpus.ts`:
  the shapes (`CorpusGraphSummary`, `CorpusMatch`,
  `CorpusHistoryRecord`, `CorpusRollupInput` in `loop-board.ts`), the
  pure levelling + signature + similarity functions, the
  `CorpusDriver` interface with `PostgresCorpusDriver` (bulk
  index/nodes/edges reads grouped per graph) and
  `InMemoryCorpusDriver`, and the `LoopCorpus` facade.
  `IndexStore.corpus()` accessor. MCP tool `corpus_graphs` (optional
  project filter; every row names its project; counts by project in
  the answer).
- **SB-7.2 (SPE-45272)** — `LoopCorpus.similar` (exact first, then
  distance, then graph id; each match with `project`, `outcome`,
  `match`, `width_distance`, `same_project`; unknown graph → the
  named not-found answer) and `LoopCorpus.history` (records in
  UT-2's `GraphHistoryRecord` shape + the provenance block naming
  the two gaps). MCP tools `corpus_similar` + `corpus_history`.
- **SB-7.3 (SPE-45274)** — `boardCorpusRollups` in `loop-board.ts`
  (query id `corpus-rollups` on `BoardQueryId`; per-project rows +
  a totals item), the `corpus_rollups` MCP tool computing per-graph
  inputs through the loop query path (`scanRollupInputs`: projection
  + frontier + health over the stored view; scan cap 200 with
  `cap_reached`, `refused` and `skipped` counters in the answer),
  and the corpus section (§7) in `docs/projection-contract.md`.

All four tools are registered in the three places (RUNLOG lesson
16): mcp.ts, admission.ts (class `read`), packages/audit policy
(fail-open) — asserted by a registration-guard test.

## The semantics are UT-2's, verbatim

Waves level from the stored edges by the frontier adapter's
convention (`blocks` flips; every other non-`loopback` kind reads
as `depends`; `loopback` never levels; longest chain by bounded
relaxation, so a depends cycle converges). The signature is the
wave widths comma-joined; distance is the summed absolute per-wave
width difference; a different wave count is a different structure,
never a far one; `exact` = 0, `near` ≤ 2 (`MAX_TEMPLATE_DISTANCE`).

## The served match (the done-when)

The live-Postgres suite (`loop-corpus.pg.test.ts`, throwaway
container) registers two repos' graphs through `registerGraph` and
`corpus_similar` serves the twin as an **exact cross-project
match**: `sb7-corpus-twin-a` (project `sb7-proj-a`, signature
`1,2,1`) → match `sb7-corpus-twin-b`, project `sb7-proj-b`,
`width_distance` 0, `same_project: false`; the near graph
(`1,2,3`) at distance 2; the stranger (`2,2`) absent. The citation
is filed as a comment on SPE-45161 (UT-2) naming the served match
and `corpus_history` as the production source behind UT-2's
`HistorySource` seam.

## Disposition of the inherited uncommitted work

This session inherited the phase mid-flight from a predecessor that
ended silently: `loop-corpus.ts` (new), the board rollup, the four
tool registrations and the `IndexStore.corpus()` accessor were
present but **did not compile** (10 tsc errors) and carried no
tests. Verified piece by piece against the SB-7 plan and kept:
the levelling/signature/similarity core, both drivers, the facade,
the board rollup arithmetic and all registrations were sound.
Fixed at the root, never by weakening a gate:

- `loop-board.ts`: a stray semicolon split the `BoardQueryId`
  union (`| "conformance-failures"; | "corpus-rollups";`).
- `loop-corpus.ts`: the `loopback` comparison widened to `string`
  (the stored kind is the closed `EdgeKind` union; the frontier
  read model knows loopback rows, and the guard must hold over the
  text column); the driver filter accepts an explicit `undefined`
  (exactOptionalPropertyTypes, RUNLOG lesson 9);
  `rollupInputFor` takes the project from the caller — the
  projected `LoopGraph` carries no repo, the stored view does;
  `scanRollupInputs` receives the read model through a
  `graphFor` transport callback (the `LoopGraphDeps` shape has no
  index read model; the pattern matches `history`'s transitions
  callback).
- `mcp.ts`: the handlers reach the index through
  `substrate.index` with the sibling tools' not-configured guard,
  not a nonexistent `deps` binding.

Written fresh in this session: `loop-corpus.test.ts` (21 tests),
`loop-corpus.pg.test.ts` (3 tests), the `boardCorpusRollups`
additions to `loop-board.test.ts` (4 tests), and the
`docs/projection-contract.md` §7 corpus section.

## What was NOT done

- **No live `HistorySource` wiring in the ultrathink repo** — the
  corpus serves the records; wiring UT-2's production caller is
  that program's follow-up, named on SPE-45161.
- **No production rows seeded** — the pg proof runs against a
  throwaway container; production index rows are never seeded by
  a test (CONTEXT decision 8).
- No corpus write path, no embedding-based similarity, no
  per-graph duration distributions (CONTEXT gray areas, deferred
  by default).
- Nothing run against production; no operator tools involved in
  this phase.
