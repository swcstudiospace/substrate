# SB-7 VERIFICATION — The Cross-Project Graph Corpus · SPE-45227

## Gates

- `bunx tsc --noEmit` — exit 0 (the inherited tree started at 10
  errors; all fixed at the root, see SB-7-SUMMARY "Disposition").
- Biome check on every touched file — clean, no fixes applied.
- `bun run check:phase-close` — exit 0: EVENT_KINDS unchanged at
  12, SURFACES 43 (baseline plus reviewed additions).
- Full `bun run verify` — **exit 0**: test suite
  **14,337 pass, 322 skip, 0 fail** (SB-5 baseline
  14,312 pass / 317 skip / 0 fail; the net-new pass count is the
  21 corpus unit + 4 board rollup tests; the corpus pg suite skips
  without `SUBSTRATE_TEST_PG_URL` in the verify environment and is
  proven separately below).
- First verify run: 14,336 pass / 322 skip / **1 fail** — the
  backup-drill cycle test (`scripts/local-backup-drill.test.ts`)
  failing with a Postgres `auth_failed`. Root cause proven, and it
  was this session's own environment, not the code: the drill owns
  port **55434** for its throwaway cluster (password
  `drill-fake-pw`), and this session's `sb7-pgtest` container was
  still bound to 127.0.0.1:55434 with a different password — the
  drill's readiness probe hit the container and its auth failed.
  With the container removed, the drill file passes 3/3 in
  isolation and the re-run verify is green. (Predecessor pg
  containers used 55433; 55434 is the drill's — recorded in the
  RUNLOG for successors.)

## Targeted suites

- `loop-corpus.test.ts` — 21/21 pass: levelling (chain, diamond,
  blocks-flip vs requires contrast, gated_by, loopback exclusion,
  depends-cycle deterministic convergence, unknown/self edges),
  signature + distance rules (different wave count → null),
  project filter + `unattributed` naming, scan-cap honesty,
  similar (exact twin cross-project, near at distance 2, far at
  distance 3 excluded, stranger excluded, unknown graph → null),
  history (record shape, durations from recorded transitions only,
  provenance gaps named), the rollup scan (inputs through the loop
  query path; refused/skipped counted; cap reported), and the
  three-place registration guard for all four tools.
- `loop-board.test.ts` — 28/28 pass, including the 4 new
  `boardCorpusRollups` tests: per-project separation with a totals
  row, query-id/inputs stamping, the limit bounding project rows
  while the totals row always rides along, and the empty corpus.
- `loop-corpus.pg.test.ts` — 3/3 pass against a throwaway
  `timescale/timescaledb:latest-pg16` container (127.0.0.1:55434,
  db `sb7test`, removed after the run): two repos' graphs
  registered through `registerGraph`; `corpus_similar` serves
  `sb7-corpus-twin-b` as an exact cross-project match for
  `sb7-corpus-twin-a` (project named, `same_project: false`), the
  near graph at distance 2, the stranger never; `corpus_history`
  serves proj-b's records in UT-2's shape with
  `node_kinds_recorded: false`.

## Done-when

"One real cross-project template match is served and cited by the
consuming project's plan" — served by the pg-proven surface above
with the source project named, and cited on SPE-45161 (UT-2) and
in SB-7-SUMMARY, per CONTEXT decision 8.
