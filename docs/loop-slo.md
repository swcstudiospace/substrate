# Loop SLOs — measured benchmark

`bun scripts/loop-bench.ts` measures the hot GSPL loop operations over
deterministic fixture graphs and a fixture transition stream, and gates
them against the thresholds below. The script's `THRESHOLDS` are the gate;
this document is the record of the same numbers.

## Run

```
bun scripts/loop-bench.ts                        # chain+diamond x 100/10k nodes, human rows
bun scripts/loop-bench.ts --json                 # { rows, breaches, ok } for tooling
bun scripts/loop-bench.ts --size 10000 --topo chain
bun scripts/loop-bench.ts --topo diamond         # one graph shape, both sizes
```

Exit 0 means every gated row is under its ceiling; exit 1 means a breach
(the breached op is named); exit 2 means the bench was not measured (bad
arguments or a measurement failure). The script never writes a file.

`--size <n>` runs one node count; `--topo <chain|diamond>` runs one graph
shape. Both narrow the default matrix (chain+diamond × 100/10k), never the
thresholds.

## SLO table

| Op | Fixture | Threshold | Gated |
| --- | --- | ---: | --- |
| `frontier` | chain/diamond, 10,000 nodes | p95 < 100 ms | yes |
| `transition-ingest` | fixture transition stream (chunked, incremental) | p95 < 50 ms per chunk step | yes, any size |
| `aggregate-clock` | fixture transition stream, whole stream per call | — | no (reported only) |

One row is printed per op per fixture as `{ op, n, p50Ms, p95Ms }` (plus
`topo`): `frontier` is `frontier(graph, nowMs)` from
`packages/graph/src/frontier.ts`, `transition-ingest` is the incremental
upsert (`projectLoopTransitions` fed the stream in chunks on top of the
so-far delta), and `aggregate-clock` is `aggregateClock` from
`loop-clock.ts`.

The frontier ceiling is gated at 10,000 nodes only: the claim the bench
guards is "the frontier stays under 100 ms at 10k nodes", so a hot
100-node row is printed for the trend and never fails the gate. The
ingest ceiling is per chunk step (~100 steps over the stream, 10 steps at
n=100), at any size, so the bench catches a projection that slows as the
delta grows.

## How each number is measured

- **Fixtures** — chain (node i depends on i-1) and diamond (node i
  depends on i-1 and i-2), 100 and 10,000 nodes, built deterministically:
  fixed base timestamp, zero-padded ids, every third node terminal. No
  clock, no RNG, no I/O, so two runs build identical graphs.
- **Samples** — `frontier` and `aggregate-clock` re-run 21 times over the
  full fixture; `transition-ingest` runs the chunked pass once, sampling
  per chunk (~100 samples at 10k). Timings come from
  `performance.now()` readings around each run (a counter/timer pair, no
  sleeping, no retries).
- **Percentiles** — nearest-rank (`percentileNearestRank` from
  `loop-clock.ts`): the same method the clock aggregates report, so the
  bench's p95 and the production aggregates agree on what p95 means.

## Rule

A breached row is a regression in the named op, not a threshold to move.
The fix is measured work on that op (or a recorded decision to change the
threshold, in the same change that updates `THRESHOLDS` and this table).
Raising a ceiling in a passing change to make the bench green is not
allowed.

The bench is measured, not asserted in `bun test`: no test reads wall
time. The verdict logic is tested with an injected clock (each sample is
a fixed injected value, over and under every ceiling), and the fixtures
and the real `frontier` buckets are tested deterministically. A slow
machine can fail a live run; that is a measurement to investigate (names
the op and the fixture), not a test to loosen.
