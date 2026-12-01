# Phase 99 PLAN — Coverage baseline for the fabric

Context: 99-CONTEXT.md (schema fixed there). Worktree `/root/src/worktrees/as-v111-p99` (stacked on 98). Edit only; skip ALL gates/formatters/tests (orchestrator verifies). Do not commit. No merges. No live token handling; redact everything (the fabric types already exclude secrets — keep it that way).

File ownership (exclusive):
- U1 owns `docs/fabric-coverage-baseline.json` (new) — NOTHING else writable (read-only everywhere else).
- U2 owns `scripts/fabric-coverage-check.ts` + co-located test ONLY — reads the baseline path, never writes it.

## Wave 1 (2 parallel units)

### U1 — capture the live baseline

- Use the existing builders (`gatherFabricFacts` + `buildFabricStatus` via `substrate.fabricSources()` or the MCP `fabric_status` path — read-only) against the LIVE planes; write the result into the exact schema in CONTEXT (version 1, ISO timestamp, 8 resource rows, counts, notes).
- Notes: record standby/exceptional states honestly (e.g. LightRAG standby per phase 94; backup staged-disabled per 96) as fixed phrases, no secrets, no error text.
- Acceptance: JSON validates against the schema (all 8 resources present, states from the enum, counts sum to 8 and match rows); no existing files touched; no writes besides the one JSON file.

### U2 — baseline compare check

- New `scripts/fabric-coverage-check.ts` (runnable via `bun scripts/...`): read the baseline JSON, capture current status via the same builders, diff per resource (state change, newly unconfigured/unavailable, count deltas); print changed rows; exit 0 clean / 1 on any regression. Co-located test with fixture baseline+current pairs (no live planes in test).
- Acceptance: fixtures prove clean→0, state-regression→1 with named rows, missing-baseline→usage error (not crash); script never writes; zero edits to existing files.

## Wave 2 (orchestrator integration)

Run the check live once (baseline vs now — expect clean or explain deltas), union verify, commit, closeout, then milestone closeout (v1.11 done → audit per autonomous workflow).
