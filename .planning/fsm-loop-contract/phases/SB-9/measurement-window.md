# SB-9 measurement window — the numbers the policy cites

Recorded 2026-12-07 on the VPS host, during the SB-9 phase. Two
legs, labelled: LIVE (the host's real local TEI, read-only timing)
and HARNESS (scripted planes at measured characteristics, the
committed `embed-window.test.ts`). The tailnet plane's live leg
does not exist yet: the plane is not-configured in production
(the Mac token item, carried since SB-2; SB-10 files it), so its
numbers are the SB-2 discovery RTT plus the harness — stated,
not hidden.

## LIVE — local plane (127.0.0.1:8080, BAAI/bge-small-en-v1.5)

Through the repo's own client (`createTeiClient`), after a
warm-up batch; the container is shared with LightRAG extraction
and ingest on a host whose CPUs are shared:

| call shape | n | p50 | p95 | mean | per-text |
| --- | --- | --- | --- | --- | --- |
| single text | 24 | 31.4 ms | 76.8 ms | 36.8 ms | 36.8 ms |
| batch ×8 | 6 | 186.8 ms | 291.1 ms | 202.2 ms | 25.3 ms |
| batch ×32 | 6 | 712.9 ms | 879.0 ms | 743.9 ms | 23.3 ms |

Readings:

- Per-text compute is ~23–37 ms and roughly constant: batch
  latency grows linearly with batch size on this host. A bulk
  batch occupies the local plane for ~0.7–0.9 s per 32 texts,
  and interactive singles queue behind that occupancy.
- An unloaded single's p95 is 76.8 ms — far below the tailnet
  round trip. For interactive traffic, local-first is not close.

## Tailnet leg (SB-2 discovery + harness)

- Tailnet RTT measured 263–295 ms (SB-2, 2026-12-06): a fixed
  ~285 ms per REQUEST before any compute.
- The Mac's per-text compute is UNMEASURED (the token gate). The
  policy therefore never claims the tailnet plane is faster
  end-to-end; it claims only what the numbers prove: the RTT
  penalty is bounded and per-request (~285 ms once), while local
  bulk occupancy is ~23 ms × N and lands on a shared plane.

## What the policy does with these numbers (SB-9.2)

- Interactive (small) calls: local first, always — 77 ms p95 vs
  a 285 ms floor is not a tuning question.
- Bulk batches (≥ 32 texts) spill to the tailnet plane first
  ONLY when the local plane is measurably contended — its
  interactive-class p95 over the router's ring above 150 ms
  (~2× the window's unloaded 76.8 ms) — and the tailnet plane is
  eligible. The spill's worst case is bounded (+~285 ms on a
  ~713 ms job, ~40%, if Mac compute merely matches this host);
  its purpose is keeping the shared local plane responsive for
  interactive and LightRAG traffic, not a proven speed win.
- No interactive samples yet → no spill (local-first default).

## The breaker question, from the window's failure shape

In the harness's outage phases the router's own health state
bounds a dead plane's cost tightly: the first plane-level failure
removes it from rotation — stricter than a threshold breaker's
trip point — and while any plane stays eligible a down plane is
attempted zero times (the window suite pins this for the tailnet
plane: after a dual outage, ten local serves inside its down
window attempt it not once). Attempts resume only under the
all-down probe rule (a request is itself a probe) or after the
30 s TTL — the same discipline on both planes. No failure mode
in the window needs rate-based tripping, and a registry breaker
would duplicate the state machine inside a closed vocabulary.
**Verdict: a dedicated `tei-tailnet` breaker is NOT warranted.**
The router's health state remains the tailnet plane's isolation;
SB-9 surfaces it (state, reason, stats) on the health surface
and pins the isolation in tests.
