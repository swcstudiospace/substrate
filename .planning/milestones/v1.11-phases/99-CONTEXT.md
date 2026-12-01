# Phase 99 CONTEXT — Coverage baseline for the fabric

Worktree `/root/src/worktrees/as-v111-p99`, branch `gsd/v1-11-99-coverage`, stacked on 98 (deps installed). LAST v1.11 phase.

## Inherits (verified, not assumed)

- `packages/mcp-server/src/fabric/` (phase 51 SOTA-07): gather/status/compliance/optimize + tests; `FABRIC_RESOURCES` (8 rows: dragonfly, timescaledb-index, greptime, lightrag, hindsight, tei, tailscale-proxy, corpus); `FabricStatus { checkedAt, resources[], counts }`; no URLs/hosts/ports/tokens/error text in the fabric (redacted by type design).
- Phase 94: `substrate-prod-lightrag` stopped (standby, fail-open); expect the baseline to record lightrag accordingly.
- Phase 96: nightly backup staged disabled; drill evidence exists.
- Repo pattern: `scripts/*.ts` are first-class runners (`bun scripts/...`); no CLI registration needed for the check.

## Baseline schema (orchestrator-fixed contract; both units build against it)

`docs/fabric-coverage-baseline.json`:
```json
{
  "version": 1,
  "capturedAt": "<ISO>",
  "capturedBy": "phase-99-wave-1",
  "resources": [{ "resource": "<name>", "endpointClass": "<class>", "state": "<ok|degraded|unavailable|unconfigured>", "source": "<fixed phrase>" }],
  "counts": { "ok": 0, "degraded": 0, "unavailable": 0, "unconfigured": 0 },
  "notes": ["executor-written observations, e.g. standby states, no secrets"]
}
```
Detail blobs (TEI/corpus) are NOT pinned (they change run to run); rows pin resource/state/source only. Counts stored for readability, recomputed by the checker.

## Scope

- Capture the live baseline (read-only against planes) + compare mechanism (current vs baseline, exit 1 + rows on regression).
- Non-goals: CLI registration (follow-up), changing fabric builders, new storage, prod restores.
