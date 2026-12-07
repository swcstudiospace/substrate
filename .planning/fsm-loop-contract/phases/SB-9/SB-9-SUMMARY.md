# SB-9 SUMMARY — Embedding Economics Across Planes · SPE-45232

**Status: SHIPPED** — branch `fsm/sb-9-embedding-economics`; the
PR number, merge commit and CI record are in the program RUNLOG's
SB-9 entry. Greptile skipped, recorded on the PR.

## What shipped

- **SB-9.1 (SPE-45281)** — per-plane telemetry: the router now
  keeps, per plane and per process, attempts / served / failures
  by reason / fall-overs served, plus a bounded 128-sample latency
  ring giving p50/p95 and the interactive-class p95
  (`EmbedPlaneSnapshot.stats`). The health surface shows both
  planes: `FabricHealthView` gained `embedding: { planes,
  economics }`, wired in `fabricSources().snapshot()` through the
  embedding service's previously unconsumed `planes()` accessor.
- **The measurement window** (`measurement-window.md` in this
  folder): a LIVE leg against the host's real local TEI through
  the repo's own client (single p50 31.4 ms / p95 76.8 ms;
  per-text ~23–37 ms roughly constant; a 32-batch occupies the
  plane ~0.71 s at p50) and a committed harness leg
  (`embed-window.test.ts`) at the measured characteristics. The
  tailnet plane's live leg stays not-configured (the token item);
  its numbers are SB-2's 263–295 ms RTT plus the harness, stated
  as such everywhere they are cited.
- **SB-9.2 (SPE-45283)** — the tuned selection policy: a spillover
  rule in the router (bulk batch ≥ 32 texts + local interactive
  p95 above 150 ms, ~2× the window's unloaded 76.8 ms + tailnet
  eligible → tailnet first for that call), wired at
  `EMBED_SPILLOVER_DEFAULTS` in the dual-plane service wiring.
  The policy text in the router header cites the window's
  numbers, including what they do NOT prove (the Mac's per-text
  compute is unmeasured; the spill is a contention decision with
  a bounded worst case, not a claimed speed win). Absent the
  option, SB-2's policy stands exactly.
- **The breaker verdict — NOT warranted, implemented as such:**
  the router's health state remains the tailnet plane's
  isolation. The first plane-level failure already removes the
  plane (stricter than a threshold trip), and while any plane
  stays eligible a down plane is attempted zero times — pinned by
  the window suite's isolation test. The verdict + its evidence
  are recorded in the router header and the docs; no registry
  vocabulary was touched.
- **SB-9.3 (SPE-45284)** — `embed-economics.ts`: the D6 budget
  pattern generalised to two planes — the declared cost model
  (local: shared VPS TEI, marginal ~0, real cost contention;
  tailnet: the operator's Mac mini — electricity + desktop
  contention, marked scarce), economics rows (served share from
  the counters), and a panel renderer that never fabricates
  (not-configured renders as not configured; no serves yet
  renders the share as an em dash). Docs:
  `docs/embedding-fabric.md` § "Embedding economics (SB-9)".

## One accounting lesson worth the record

"Fall-overs served" counts a serve after an in-request failure.
In a full outage only the FIRST call falls over that way; after
it, the router routes around the down plane directly (its
attempts stop), which is the health state working — the window
suite now asserts exactly that shape (falloversServed 1, served
10, down-plane attempts 1) instead of the naive 10.

## NOT done (stands)

- No live tailnet measurement: the plane is not-configured in
  production (both `SUBSTRATE_TEI_TAILNET_URL` and
  `SUBSTRATE_TEI_TAILNET_API_KEY` in `/etc/substrate/tei-local.env`
  are the operator's to set — SB-10 files the item; SB-2's live
  kill-proof rides the same gate). The spillover rule is armed in
  the wiring but has no second plane to spill to until then.
- Telemetry is per-process and unpersisted by design (CONTEXT
  decision 6): a restart zeroes the counters, like the event-bus
  health counters beside them.
- Nothing was deployed; the service wiring changes ride the next
  operator deployment.
