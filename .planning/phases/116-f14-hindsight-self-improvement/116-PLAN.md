# Phase 116 plan — F14 Hindsight self-improvement automation

Tracer: one `supports` edge re-scored down after a new `contradicts` edge lands on the same claim, both sides kept with lineage, decayed edge still readable, bounded traversal degrading to direct recall on an empty graph — all against `HindsightFake`, no live Hindsight.

## Task 1 — Re-score job core (interval logic, durable cursor, bounded run)

Files:
- NEW `packages/mcp-server/src/hindsight-rescore.ts`: pure `rescoreEdges(edges, evidence, opts)` + `RescoreCursor { lastEdgeId: string | null }`. Per run: take at most `maxEdgesPerRun` edges after cursor (stable id order), recompute confidence from supporting vs contradicting evidence, apply `decayFactor` (multiplicative, `< 1`) to edges a newer `contradicts` edge disproves. Idempotent: same inputs → same outputs, cursor advance only on success; re-running from the same cursor replays the same slice. Never deletes: disproven edges stay with lowered score + `meta.rescored { reason, at, supersededBy }` lineage. No timers installed here (operator-gated host units own scheduling; this module exposes `runOnce` for the unit to call).
- NEW `packages/mcp-server/src/hindsight-rescore.test.ts` (fake-only, `HindsightFake` from `packages/mcp-server/src/hindsight-fake.ts` where recall evidence is needed): ordering/cap, cursor resume, idempotency (run twice → identical), decay math, audit-immutability (input array unfrozen-copy; original edges untouched, new edge objects returned).

Knobs (append-only block, `packages/mcp-server/src/config.ts` + `flag-registry.ts`): `SUBSTRATE_RESCORE_MAX_EDGES_PER_RUN=100` (1..1000, 0 = dry-run/no writes), `SUBSTRATE_RESCORE_DECAY_FACTOR=0.5` (0..1 exclusive of 0; validated, out-of-range → default + boot warning).

Done when: 20-edge fixture, cap 5 → 4 runs drain the cursor; decayed edge keeps id, lower score, lineage in meta; rerun is byte-identical.

## Task 2 — Contradiction lineage + bounded traversal with empty-graph fallback

Files:
- `packages/mcp-server/src/graph-model/types.ts`: document (comment-only + `meta` convention, no shape break) the contradiction record: a `contradicts` edge carries `provenance` (who asserted) + `meta.contradiction { confidence, basis, supersedes?: edgeId }`; the disproven `supports` edge keeps its own provenance and gains `meta.rescored`. Both sides queryable; nothing removed.
- `packages/mcp-server/src/graph-model/query.ts`: harden `subgraph(graph, root, depth, edgeKinds)`: explicit `MAX_TRAVERSAL_DEPTH=8` default cap (caller `depth` clamped, `Infinity` → cap), visited-set already present via `reach` — extend the same guarantee to the depth walk; unknown root → empty subgraph (already), and export `isEmptyGraph(graph)` helper.
- `packages/mcp-server/src/recall-snapshot.ts` (or wherever F6 recall consumes the graph — keep to one call site): empty graph → direct recall path (no expansion, no block, recall proceeds on surface banks only); add branch coverage in existing fake tests.
- Tests: extend `packages/mcp-server/src/graph-model/graph-model.test.ts` (or new `graph-model/traverse.test.ts` if the file is crowded — prefer new file): cycle terminates, depth clamp respected, contradictory pair both present with lineage after Task-1 rescore, empty graph → direct recall fallback.

Done when: cyclic fixture terminates; `depth: Infinity` returns ≤ cap hops; empty-graph recall returns bank hits with no expansion attempt.

## Task 3 — Wire rescore output into recall ordering + SUMMARY spec

Files:
- F6 recall ordering (same call site as Task 2, one-line weight change): sort expansion candidates by rescored confidence (decayed edges sink, never vanish). No new plane calls.
- Docs: `docs/memory-governance.md` short subsection (contradictions kept, decay multiplicative, audit immutable, traversal bounded, empty-graph fallback). No other docs.
- `116-SUMMARY.md` (written by executor at phase end, specified here): must record (a) rescore slice trace (edges in, scores out, cursor before/after), (b) contradiction fixture (both edge ids + lineage), (c) traversal bounds proof (depth cap, cycle termination, empty-graph fallback), (d) fake-only test list + command, (e) deferred timer install note (operator-gated, not installed by this phase).

Tests (all fake-only, written not run here): Task-1 file + Task-2 file + one recall-ordering case (decayed edge ranks below fresh support for the same claim).

## Out of scope

Timer/unit installation (operator-gated host units pattern — this phase ships `runOnce`, not a running timer). Live Hindsight calls. Deletion of any edge/node/document. Changes to `planes/hindsight.ts` API shapes.

## Rollback

`git revert` the phase range; or `SUBSTRATE_RESCORE_MAX_EDGES_PER_RUN=0` (rescore dry-runs, no score writes) without a code change. Traversal cap and recall fallback are behaviour-preserving for readers.

## Verification (orchestrator, fake-only)

`bun test packages/mcp-server/src/hindsight-rescore.test.ts packages/mcp-server/src/graph-model/` ; `bunx tsc --noEmit`. No live proof in this phase (live Hindsight evidence recorded at a later cutover gate, not here).
