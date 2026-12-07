# SB-9 VERIFICATION — Embedding Economics Across Planes · SPE-45232

## Gates

- `bunx tsc --noEmit` (inside `bun run verify`) — exit 0. (The
  phase's type errors were all in its own new tests — unnarrowed
  `.plane` reads on the result union, one unused destructure —
  plus the fabric gather fake, which gained the new view field.)
- Biome lint (inside verify) — 0 warnings.
- `bun run check:phase-close` — exit 0: EVENT_KINDS unchanged at
  12, SURFACES 43 (no new tool, kind or surface: the economics
  ride the existing fabric view).
- Full `bun run verify` — **exit 0**: test suite **14,375 pass,
  325 skip, 0 fail** (SB-6 baseline 14,363 / 325 / 0; net-new is
  SB-9's 12 tests). Python suites + repo locks + the code ratchet
  green (no new `as unknown as`).

## Targeted suites

- `embed-router.test.ts` — the SB-2 suite plus SB-9's block:
  stats accounting (attempts/served/failures-by-reason, the
  fall-over count, ring percentiles and the interactive p95
  against a fake clock advanced inside the scripts), the
  request-level refusal counted without falling over, and the
  spillover rules (spills under contention; stays local when
  calm; small batches never spill; no samples → no spill; no
  policy → SB-2 behaviour).
- `embed-window.test.ts` — **4/4**: the harness leg of the
  measurement window (healthy local-first with the model's single
  matching the live p50 anchor; the contention spill at exactly
  the declared bounded cost; a complete outage fall-over with
  coherent accounting — attempts = served + failures per plane;
  the isolation pin: ten local serves inside the tailnet plane's
  down window attempt it zero times).
- `embed-economics.test.ts` — **3/3**: the cost model states the
  Mac's price and marks it scarce; served-share math across
  planes with the null-before-any-serve rule; the panel's
  not-configured line carries no fabricated numbers.
- `embed-kill-proof.test.ts` + `embed.test.ts` — green unchanged
  in behaviour (the kill-proof's snapshot reads still pass with
  the stats block added).
- `fabric/gather.test.ts` + `fabric-mcp.test.ts` — green; the
  gather fake gained the `embedding` field the view now requires.

## The live leg (not a suite)

Timed through the repo's own client against the production local
TEI on this host (read-only: `/info` + embeds): single ×24 p50
31.4 ms / p95 76.8 ms; batch ×8 p50 186.8 ms; batch ×32 p50
712.9 ms — the numbers recorded in `measurement-window.md` and
cited by the policy text in `embed-router.ts` and
`docs/embedding-fabric.md`.
