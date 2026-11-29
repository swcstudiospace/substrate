# Phase 51: Enterprise Unified Resource Fabric - Plan

Goal: Refresh 51-VERIFICATION.md against current HEAD and close still 2/2 with no new gaps.

Mode: refresh

Scope: Only `.planning/milestones/v1.8-phases/51-enterprise-unified-resource-fabric/51-VERIFICATION.md` plus stale path/wording fixes in `.planning/milestones/v1.8-phases/51-enterprise-unified-resource-fabric/`; NO product code.

Steps:
1. Re-verify MCP registration at HEAD (read-only): read `packages/mcp-server/src/mcp.ts` around `fabricRead()`, `FABRIC_TOOLS`, and `fabric_status` / `fabric_optimize` / `fabric_compliance` handlers confirming `readOnlyHint: true`; update line refs only if moved.
2. Re-verify builders and wiring (read-only): read `packages/mcp-server/src/fabric/types.ts`, `packages/mcp-server/src/fabric/gather.ts`, `packages/mcp-server/src/fabric/status.ts`, `packages/mcp-server/src/fabric/optimize.ts`, `packages/mcp-server/src/fabric/compliance.ts` plus `packages/mcp-server/src/service.ts` (`fabricSources()`, `sharedHealthProbes`, `writeUnread` gating), `packages/mcp-server/src/admission.ts` (read class), `packages/audit/src/policy.ts` (fail-open), `packages/mcp-server/src/observe.ts` (labels); confirm no behavior drift.
3. Re-verify test-title evidence (read-only, no execution): read titles in `packages/mcp-server/src/fabric-mcp.test.ts` and `packages/mcp-server/src/fabric/*.test.ts` covering read-only listing, admission-as-read, audit fail-open, and compliance endpoint/policy/TEI/redaction/unconfigured-is-NOT_APPLICABLE cases; skip live tool runs (needs `RAILWAY_API_TOKEN` + data-plane URLs).
4. Rewrite `.planning/milestones/v1.8-phases/51-enterprise-unified-resource-fabric/51-VERIFICATION.md` at current HEAD: keep ROADMAP 2-criteria contract (`dashboards` out per D51-f), cite archived v1.5 `PLAN.md`/`SUMMARY.md` in `covered_files` if the phase dir is still absent, set `status: passed`, `score: 2/2`, no new gaps.

Acceptance: Static registration + builder/wiring reads match prior record (line-ref updates only); named test files `fabric-mcp.test.ts` and `fabric/*.test.ts` titles present with no live runs; refreshed `51-VERIFICATION.md` records `status: passed`, `score: 2/2`, zero gaps.

AI-SPEC verdict: N/A — this phase re-verifies an existing resource-fabric MCP surface with no new AI integration.

Research note: Re-verification must confirm HEAD commit, `mcp.ts` registration lines, `fabricSources()`/probe wiring, and archived v1.5 `VERIFICATION.md` (2026-10-28, PR #108) still support the 2/2 verdict.

Patterns note: No new code; closest analog is the prior passed record `.planning/milestones/v1.8-phases/51-enterprise-unified-resource-fabric/51-VERIFICATION.md` (2026-11-18, 2/2 at 357d6b15) refreshed in place.
