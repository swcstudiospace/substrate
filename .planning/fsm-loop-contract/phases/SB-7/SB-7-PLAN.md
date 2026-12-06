# SB-7 PLAN — The Cross-Project Graph Corpus · SPE-45227

Branch: `fsm/sb-7-graph-corpus` off `fsm/loop-contract-program`.
Discipline: poteto-mode execution; merge only on full `bun run
verify` exit 0 + green CI; Greptile skipped (recorded on the PR);
no migration, no new event kinds/actions/surfaces.

## Wave 1 — SB-7.1 corpus read model over the index (SPE-45270)

- [ ] `packages/mcp-server/src/loop-corpus.ts`: the shapes
      (`CorpusGraphSummary`, `CorpusMatch`, `CorpusHistoryRecord`,
      `CorpusRollupInput`), the pure levelling + signature +
      similarity functions (decisions 3–4), the `CorpusDriver`
      interface with `PostgresCorpusDriver` (bulk index/nodes/edges
      reads grouped per graph) and `InMemoryCorpusDriver` (over
      `GraphView[]`), and the `LoopCorpus` facade (`graphs`,
      `similar`, `history`).
- [ ] `IndexStore.corpus()` accessor (registry pattern).
- [ ] MCP tool `corpus_graphs` (optional `project` filter; every
      row names its project; counts by project in the answer).
- [ ] Unit suite `loop-corpus.test.ts`: levelling (chains,
      diamonds, blocks-flip, loopback exclusion, depends cycle
      convergence), signature, distance rules (different wave count
      never matches; distance 2 near; 3 no match), project filter +
      `unattributed` naming, history-record shape with the two
      provenance gaps named, mcp.ts registration guard for all four
      SB-7 tools (wired in waves 2–3, asserted here once all land —
      keep the guard in the final wave's test update).
- [ ] Live-Postgres suite `loop-corpus.pg.test.ts`: throwaway
      container (shared-scratch invariant), two repos' graphs
      upserted through `upsertGraph`; the twin/near/stranger
      fixture (wave 2's proof lives here too).

## Wave 2 — SB-7.2 similarity + template-match serving (SPE-45272)

- [ ] `LoopCorpus.similar(graphId)`: the graph's signature +
      matches (exact first, then distance, then graph id), each
      with `project`, `outcome`, `match`, `width_distance`,
      `same_project`. Unknown graph → the named not-found answer.
- [ ] `LoopCorpus.history(project?)`: records in UT-2's
      `GraphHistoryRecord` shape + the provenance block (decision
      5); durations from the driver's transition read (envelope
      transitions per graph — first/last `wall_ts` per node).
- [ ] MCP tools `corpus_similar` + `corpus_history` (admission
      `read` ×2, audit fail-open ×2 — all three registrations).
- [ ] pg proof: the cross-project twin served as an exact match
      with the source project named; the near graph at distance 2;
      the stranger absent. Citation comment on SPE-45161 + the
      match recorded in SB-7-SUMMARY at close-out.

## Wave 3 — SB-7.3 cross-project rollups for the board (SPE-45274)

- [ ] `loop-board.ts`: `boardCorpusRollups(inputs)` — query id
      `corpus-rollups` added to `BoardQueryId`; per-project rows
      (graphs, frontier ready/blocked/terminal totals, nodes by
      state) + a totals item; the query id stamped per the board
      contract.
- [ ] MCP tool `corpus_rollups`: per-graph inputs computed through
      the loop deps (projection + frontier + health over the stored
      view), scan cap 200 with `cap_reached` in the answer;
      admission + audit registrations.
- [ ] Board suite additions in `loop-board.test.ts` (rollup
      arithmetic, project separation, totals) + a wiring test for
      the rollup tool's cap honesty.
- [ ] Docs: a corpus section in `docs/projection-contract.md`
      (the read model, project naming, the UT-2-aligned similarity
      semantics, the history-record shape + its two named gaps,
      the rollup cap).

## Close-out

- [ ] `bun run check:phase-close` exit 0 (EVENT_KINDS 12,
      SURFACES 43); full `bun run verify` exit 0 (baseline 14,312
      pass / 0 fail at SB-5); revert the backup-drill timings file
      if the run rewrote it.
- [ ] Commit, push, PR (Greptile skipped recorded), CI green,
      merge; Linear subs → Done as waves land, parent SPE-45227 →
      Done at merge + receipt comment; Notion mirrors updated +
      verified; citation comment on SPE-45161 (UT-2).
- [ ] `SB-7-SUMMARY.md` + `SB-7-VERIFICATION.md` in this folder
      (the served match quoted; what was NOT done stated); RUNLOG
      entry + phase-table row; program branch fast-forwarded;
      phase branch deleted.
