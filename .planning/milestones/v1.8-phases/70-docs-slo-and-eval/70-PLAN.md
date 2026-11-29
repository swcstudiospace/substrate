# Phase 70: Docs SLO and eval - Plan

**Goal:** Re-verify the four code-level truths at current HEAD across the LightRAG-orchestration tree and carry the two live-only human items.

**Mode:** refresh

**Scope:** Only `.planning/milestones/v1.8-phases/70-docs-slo-and-eval/70-VERIFICATION.md` plus stale path/wording fixes in `.planning/milestones/v1.8-phases/70-docs-slo-and-eval/`; NO product code.

## Steps

1. **Re-verify criteria 1/2/4 (carried):** Run `bun test scripts/docs-eval.test.ts scripts/docs-golden.test.ts` (expect 83 pass, 0 fail per prior record) and `bun test scripts/docs-lint.test.ts` for relative-link + level-1-title guards; cite exact pass counts, do not fix code on failure — record as regression.
2. **Re-check criterion 3 wiring (thresholds → fabric_status → canary → staged timer):** Read-only inspection at current HEAD: `packages/corpus/src/slo.ts` (`SLO_DEFAULTS`, `sloBreaches`), `packages/mcp-server/src/fabric/status.ts:79-88`, `scripts/docs-eval.ts` (`parseArgs`, `canaryIo`, `readSloReadings`, `runCanary` exit codes), `infra/vps/substrate-docs-canary.service` (ExecStart `--live --emit --fixtures`, `SUBSTRATE_CORPUS=on`) + `.timer` (04:41 UTC staged); run `rg -n "measureGoldenRecall|readSloReadings|runCanary|CANARY_GOLDEN_MAX_QUERIES" scripts/ packages/corpus/src/` to confirm the live backend references (`measureGoldenRecall`, `readSloReadings`, `runCanary`).
3. **Re-verify criterion 5 golden case at the canary cap:** Run `rg -n "CANARY_GOLDEN_MAX_QUERIES|LIVE_MAX_QUERIES" scripts/docs-eval.ts scripts/docs-golden.ts scripts/docs-golden.test.ts` to confirm the golden test builds with the 200 canary cap (`measureGoldenRecall` asks at `CANARY_GOLDEN_MAX_QUERIES=200`); confirm `collectLocalDocuments` covers `docs/runbooks/corpus-ingest.md`, `corpus-sync.md`, `docs-rag-operations.md` with expected key `swcstudiospace/agent-substrate:<runbook>`.
4. **Confirm live-only items + runbook drift (text-only):** Keep human-gated: (a) first live ingest + rank check `SUBSTRATE_TOKEN=<bearer> bun scripts/docs-eval.ts --live <URL>` (rank ≤5 per runbook question), (b) host canary `systemctl start substrate-docs-canary.service` with omp token scope (W3 route-scope); check runbook drift notes against current main — re-rank flag (`SUBSTRATE_DOCS_RERANK`), `substrate corpus reconcile` existence via `rg -n "reconcile" packages/cli/src/`, sync-unit staging — fix text only if still wrong.

## Acceptance

- Named gates `bun test scripts/docs-eval.test.ts scripts/docs-golden.test.ts` and `bun test scripts/docs-lint.test.ts` pass at execute time (cite counts); any failure recorded as regression, not waived.
- `70-VERIFICATION.md` rewritten with honest `status: human_needed` while the live ingest rank check and host canary run remain unobserved; `SLO_DEFAULTS` (86400s / 0.6 / 0.2 docs/s), canary cap 200, staged (never installed) timer re-confirmed or drift noted.
- No product code touched; refresh stays read-only (no servers, timers, or installs started).

## AI-SPEC verdict

N/A — no new AI integration in this phase; do not create AI-SPEC.md.

## Research note

Re-verification must confirm the staleness delta since ffacc938 (`ea2c802b`, `c7099ef0` RAGFlow removal / LightRAG orchestration, `ab1fc338`, `9a50d240`): SLO series, `docs-eval` live path, and canary entry still reference the live backend, and whether the self-supervised baseline (`scripts/docs-eval.baseline.json`, 1.0) needs regeneration or only a note.

## Patterns note

Closest analog is the 2026-11-19 read-only re-verification at ffacc938 (criteria 3/5 re-verified by inspection, 1/2/4 carried, W-cap/W1 closed by a7cab351, W3 route-scope carried).
