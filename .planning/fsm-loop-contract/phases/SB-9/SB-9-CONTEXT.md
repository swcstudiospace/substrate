# SB-9 CONTEXT — Embedding Economics Across Planes · SPE-45232

## The ask (program prompt, SB-9)

Per-plane utilisation, latency, failure and cost accounting across
the SB-2 dual plane — the Mac plane's cost is electricity +
contention with the operator's desktop use, stated, not hidden.
The selection policy tuned from a month of numbers compressed into
this program's measurement window. The budget surface from 4D's D6
generalised to two planes. Done when: the health surface shows
both planes' numbers and the policy cites them. Plus, from the
assignment: the dedicated tailnet breaker question SB-2 deferred
(the router's health state is currently its isolation — decide
from the data whether a dedicated `tei-tailnet` breaker is
warranted, and implement the verdict).

## What the code says today (read this session)

- `embed-router.ts` (SB-2): health-probed selection, local first;
  per-plane state (unknown/up/down + reason) and `planesSnapshot()`
  (configured/state/reason/model/dim/lastLatencyMs). NO counters:
  no utilisation, no failure counts, no latency distribution. Its
  header defers the breaker call to SB-9 verbatim.
- `embed.ts` exposes `planes()` on the embedding service; NOTHING
  consumes it. The health surface (`fabricSources().snapshot()`,
  typed as `FabricHealthView`) shows a single-plane `tei` row from
  the chosen plane's snapshot only.
- D6 (`bridge-budget.ts` + `docs/bridge-budget.md`): the budget
  surface pattern — pure, injected, a rendered panel whose states
  never fabricate numbers. SB-9.3 generalises THAT pattern to the
  two embedding planes.
- Baseline fact (SB-2 discovery): tailnet RTT 263–295 ms; the Mac
  plane is still not-configured in production (the token item,
  carried since SB-2 — SB-10 files it). The local TEI is live on
  this host (127.0.0.1:8080, bge-small-en-v1.5) and shared with
  LightRAG extraction and ingest.
- The fabric breaker registry is a closed plane set; the local
  member rides the shared `tei` gated fetch, the tailnet member
  deliberately does not.

## Locked decisions

1. Telemetry lives in the router (it sees every attempt): per
   plane — attempts, served, failures, failures by reason,
   fall-overs served, and a bounded ring (128) of successful
   embed latencies giving p50/p95. `EmbedPlaneSnapshot` gains a
   `stats` block; single-member behaviour otherwise unchanged.
2. The health surface is `FabricHealthView`: it gains an
   `embedding` block — both planes' snapshots (with stats) plus
   the economics rows (SB-9.3). Read through the embedding
   service's existing `planes()` accessor.
3. The measurement window is two-legged and says which leg is
   which: LIVE numbers from the host's real local TEI (timed
   singles + batches through the repo's own client), and a
   committed harness (kill-proof style) driving scripted planes
   at the measured characteristics (local ~ms, tailnet +285 ms,
   an outage phase) for the policy arithmetic. The tailnet plane's
   live leg stays not-configured (token) — its numbers are the
   SB-2 RTT plus the harness, stated as such.
4. The tuned policy: a spillover rule for bulk batches under
   local contention — batch >= 32 AND local p95 above the tailnet
   RTT bound (250 ms) AND tailnet eligible → tailnet first for
   that call; fall-over rules unchanged; absent the option, SB-2
   behaviour exactly. The policy text cites the window's numbers.
5. The breaker verdict is decided from the window's failure data
   and recorded in the router header + docs; whichever way it
   lands, it is implemented (a breaker, or the isolation state
   pinned by tests + surfaced). No vocabulary change to the
   closed breaker registry without the verdict demanding it.
6. The cost model is declared data (`embed-economics.ts`, D6
   pattern: pure, injected, panel renderer): local = the shared
   VPS TEI container, marginal cost ~0, real cost is contention
   with LightRAG/ingest; tailnet = the operator's Mac mini —
   electricity + contention with the operator's own desktop use,
   a borrowed, scarce resource. Panels never fabricate: a
   not-configured plane renders as not-configured.

## Gray areas resolved

- Percentiles from a 128-sample ring, not a histogram store: the
  surface is operational, not accounting-grade; the ring is
  bounded and per-process, and says so.
- No persistence of telemetry (no migration): per-process
  counters, like the event-bus health counters beside them.
