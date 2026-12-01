# Phase 98 CONTEXT — Trace ids and drift in every brief

Worktree `/root/src/worktrees/as-v111-p98`, branch `gsd/v1-11-98-traceids`, stacked on 97 (deps installed).

## Inherits (verified, not assumed)

- Brief: `packages/mcp-server/src/brief.ts` (536 lines; Phase 93 freshness headers `generated-at`/`graph-as-of`/`ingest-lag-ms` + human line), `brief-profile.ts`, `brief-sessions.ts`.
- `/brief` carries ETag + `X-Substrate-Brief` + Cache-Control, 304 on match (brief-fast-path tests).
- `correlation_id` exists for graph_bind (swarm runs) — a per-BIND id, NOT a per-brief trace. No per-brief trace id exists.
- Drift surfaces: `substrate drift` (coord_drift_scan, exit codes in guards.ts), corpus reconcile drift, consistency exit codes. None are IN the brief.
- LightRAG: query path exists (Phase 94 standby context); input bounds/inspectability not established.

## Scope (program binding)

1. Every brief carries a trace id — minted per response, in header (`X-Substrate-Trace`) + body, INCLUDING past trace ids (chain: client echoes last-seen id, server records linkage).
2. Drift visible immediately: the brief itself shows current drift state (live snapshot, fail-open) — not a breadcrumb list of past drift events.
3. LightRAG inputs stay bounded and inspectable: cap enforced + what-was-sent logged/exposed.

## Non-goals

Changing ETag/caching semantics; new storage backends; prod restores; touching archive runners.
