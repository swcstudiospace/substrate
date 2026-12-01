# Phase 92 PLAN — Wave 1 (U1+U2+U3-core parallel) then Wave 2 (wiring + census)

Context: 92-CONTEXT.md. Worktree `/root/src/worktrees/as-v111-p92` (from main). Edit only; skip ALL gates/formatters/tests for final verdict (orchestrator verifies). Do not commit. No merges.

## Wave 1 — three file-disjoint units

### U1 — header parse (SPE-41248..41254 lineage; n1.6 baseline)

- Extend ONLY: `packages/mcp-server/src/corpus/ingest.ts` + its co-located test. Do NOT touch index-store.ts, recall files, docs-ingest.ts.
- Change: parse projection header fields (runtimeId, transition seq, content checksum, generated-at, correlation id) at ingest; missing header → `legacy-unverified` (never reject); malformed/future-dated → drifted/legacy with reason codes (EMPTY_AND_ERROR states); bounded retry, logged.
- Verify: `bun test` on touched suites, all passing.

### U2 — provenance store (index side)

- Extend ONLY: `packages/mcp-server/src/index-store.ts` + its co-located test (`index-store.test.ts` or the most topical suite — discover by name, read-only first). Do NOT touch ingest.ts, recall files, service.ts.
- Change: per-file-node provenance sidecar (checksum, seq, generated-at, ingested-at, class verified/legacy/drifted); row mapping carries the class so recall surfaces it inline with no second lookup. Shape follows N3-DESIGNS §b.
- Verify: `bun test` on touched suites, all passing.

### U3-core — pure drift verdicts (no wiring)

- Create ONLY: `packages/mcp-server/src/corpus/drift.ts` (justified: pure recompute-and-compare kernel with no existing home) + co-located `drift.test.ts`. Do NOT modify any existing file.
- Change: `checkDrift(stored, observed)`-style pure functions: checksum mismatch or seq regression → finding `{ids, field, expectedPrefix, actualPrefix}` (redaction: prefixes only); inputs for legacy (no header → no finding, class stays legacy). No ingest wiring, no brief wiring (Wave 2).
- Verify: `bun test` on the new suite, all passing.

## Wave 2 — integration + census (after Wave 1 lands)

- Wire drift check into ingest.ts (U1+U3 owner — single unit to avoid same-file conflict); backfill runner over live .planning corpus + per-project census (counts only); full verification: fixture suite (verified/legacy/hand-edited/seq-regressed), recall class surfacing, drifted-relationship queries, one hand-edited fixture caught end-to-end.
- Proofs: tsc clean; targeted suites green; census counts published.

## Shared non-goals

No MCP tool changes, no brief writer changes (Phase 93/98 own those), no production runs, no new files beyond drift.ts (+test) unless justified in output (path + why inline was impossible). No commits. No lint/format runs.
