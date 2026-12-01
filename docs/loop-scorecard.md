# Loop role-assignment scorecard — live measurement

The qualitative scorecard (per-store roles per ADR 0004, what each store
actually did in GSPL) lives in `docs/gspl-final-report.md` § "Role-assignment
scorecard". This document is the live companion: `bun scripts/loop-scorecard.ts`
re-derives the numbers from the tree on every run instead of quoting them.

## Run

```
bun scripts/loop-scorecard.ts          # human table, exit 0
bun scripts/loop-scorecard.ts --json   # { rows, findings } for tooling
bun scripts/loop-scorecard.ts --baseline <path>
```

Exit 0 means the scorecard was measured (zero-work findings included);
exit 2 means it was not (bad baseline, an unknown flag, or a baseline
module with no store in the role map). The script never writes a file.

## Scorecard

| Store | Loop modules | Role |
| --- | --- | --- |
| Hindsight | `loop-graph.ts`, `loop-graph-query.ts`, `frontier.ts` | derived memory graph |
| LightRAG | `loop-recall.ts`, `loop-writeback.ts` | derived docs graph |
| Timescale | `loop-clock.ts` | plain-Postgres coordination index |
| Greptime | `loop-firehose.ts` | authoritative append-only ledger |
| Dragonfly | `loop-hotstate.ts`, `loop-truth.ts` | cache only |
| Solana | `loop-notary.ts`, `loop-anchor-verify.ts`, `loop-anchor-economics.ts` | memo evidence only |
| shared | `loop-event.ts` (+ its single ingest), `loop-board.ts`, `loop-replay.ts`, `loop-admission.ts`, `loop-stuck.ts`, `gspl-canary.ts` | loop work no single store owns |

The role map itself is `LOOP_MODULES` in `scripts/loop-scorecard.ts`; every
module named in the coverage baseline floors must appear in it, or the
script exits 2 naming the module.

## How each number is measured

- **tests** — counted from the test files: line-anchored `test(`/`it(`
  declarations in each module's `*.test.ts`, summed per store. No test
  counts are stored anywhere else; change a test file and the number moves.
- **coverage floors** — read from `docs/loop-coverage-baseline.json` at run
  time (minimum `funcs`/`lines` across the store's floored modules). The
  baseline stays the single home of the floors; this script never copies them.
- **measuredNote** — one sentence per row stating both, so every printed
  number traces to a file on disk.

## Rule

A role that measures **0 tests is a finding, not a deletion**: the row stays
in the table, the finding line names the store, the number `0`, and its
modules, and the exit code stays 0 so the finding is reviewed rather than
hidden behind a red gate. The fix for a zero-work role is measured work in
its test file (or a role-map change reviewed like any other change) — never
deleting the role to make the report look clean. Historical numbers from
`docs/gspl-final-report.md` are cited there, never re-typed here.
