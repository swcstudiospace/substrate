---
phase: 45-railway
verified: 2026-11-28T23:55:04Z
head: cafc58e6
status: human_needed
score: 3/3 must-haves verified in-repo (live Railway proof operator-gated)
behavior_unverified: 0
overrides_applied: 0
covered_files: [".env.example", ".planning/milestones/v1.5-phases/45-railway/PLAN.md", ".planning/milestones/v1.5-phases/45-railway/SUMMARY.md", "docs/config-reference.md", "docs/data-planes.md", "docs/event-vocabulary.md", "docs/observability.md", "packages/audit/src/policy.ts", "packages/mcp-server/src/admission.ts", "packages/mcp-server/src/config.ts", "packages/mcp-server/src/event-sources.ts", "packages/mcp-server/src/flag-registry.ts", "packages/mcp-server/src/mcp.ts", "packages/mcp-server/src/observe.ts", "packages/mcp-server/src/railway-mcp.test.ts", "packages/mcp-server/src/railway.test.ts", "packages/mcp-server/src/railway.ts", "packages/mcp-server/src/server.ts", "packages/mcp-server/src/service.ts"]
human_verification:
  - test: "Read one live Railway project: run railway_list and railway_monitor with RAILWAY_API_TOKEN and SUBSTRATE_RAILWAY_PROJECT_IDS set on the server"
    expected: "Projects, environments and services return; monitor returns the latest deployment status"
    why_human: "Requires a live Railway token and project id (operator-held). Not run."
  - test: "On that live read, confirm the units of CPU_USAGE, CPU_LIMIT, MEMORY_USAGE_GB and MEMORY_LIMIT_GB (code assumes vCPU and GB) and run railway_scale_suggest"
    expected: "Units match the assumption; suggestion is ok or insufficient-data with a sane value"
    why_human: "Live metric units cannot be proven from fixtures. Not run."
  - test: "Confirm the unit of estimatedValue from estimatedUsage, then set SUBSTRATE_RAILWAY_PRICE_* from the Railway pricing sheet and run railway_cost and /slo"
    expected: "railwayCost shows priced lines and a projected monthly total against the $50 budget, or unpriced when prices are unset"
    why_human: "Price and unit confirmation is operator-gated. Not run."
  - test: "Gated write path (railway_scale, railway_deploy) in a named window with SUBSTRATE_RAILWAY_WRITES=on and an approval reference"
    expected: "Applied write emits railway.<op>.applied; refused write emits railway.<op>.refused and makes no request"
    why_human: "Live writes are operator-gated. Not run; in-repo refusal and single-call paths are covered by tests (see below)."
---

# Phase 45: Railway Resource Orchestrator Verification Report (refresh)

**Phase Goal:** Railway services are managed through MCP tools (list, scale, monitor, deploy) using the forwarders, with a basic scale suggestion and a cost report.
**Verified:** 2026-11-28T23:55:04Z
**Status:** human_needed
**HEAD:** cafc58e6
**Re-verification:** Yes — refresh pass at HEAD cafc58e6. Prior report (2026-11-12, human_needed, VERIFICATION.md) is superseded by this file; no product code was changed in this pass.

Note on the goal text: the ROADMAP goal says "using the forwarders". CONTEXT D45-a and the SUMMARY say control-plane calls go to Railway's public API with a bearer token and never through the Tailscale forwarders. The implementation follows D45-a. The ROADMAP wording is stale; this is recorded, not a gap.

## Goal Achievement

### Observable Truths

Must-haves source: ROADMAP Phase 45 success criteria (3). PLAN.md has no `must_haves` frontmatter, so no further truths were added or removed.

| # | Truth | Status | Evidence |
| --- | ----- | ------ | -------- |
| 1 | MCP tool lists Railway resources | ✓ VERIFIED | `packages/mcp-server/src/mcp.ts` registers `railway_list` → `substrate.railway.listResources()`. `RailwayClient.listResources` issues the project/environment/service query. `railway.test.ts` "list maps projects environments and services" and "list without configured projects reads every project" pass (49-test run below). |
| 2 | Basic scale suggestion | ✓ VERIFIED | `mcp.ts` registers `railway_scale_suggest` (advisory, read-only). `suggestScale` is p95 plus headroom, clamped, insufficient-data under 24 samples. `railway.test.ts` "suggests p95 plus headroom", "suggestion clamps to bounds", "too few samples gives no suggestion", "missing limit gives no suggestion" pass. |
| 3 | Cost report in /slo | ✓ VERIFIED | `server.ts` `const railwayCost = await substrate.railway.costReport().catch(() => null)`; `/slo` 200 payload carries `railwayCost`. `breached` is built only from catalogue, plane and burn results, so it never includes the railway row. `railway-mcp.test.ts` "/slo carries railwayCost and never breaches on it" passes, including the `unavailable` case. |

**Score:** 3/3 truths verified in-repo (0 present-but-behavior-unverified)

### Required Artifacts

All covered_files paths re-confirmed present at HEAD cafc58e6; no product-code edits in this pass. Artifact wiring unchanged from the 2026-11-12 report (six tools in `mcp.ts`, `/slo` `railwayCost` key in `server.ts`, `railway` config field, fail-closed writes / fail-open reads, applied/refused event rows, flag rows, Railway docs sections).

### Key Link Verification

PLAN.md has no `must_haves.key_links`; wiring was checked by grep in the prior report and is unchanged (no product-code diff in this pass).

### Data-Flow Trace (Level 4)

Not run as a separate level. The rendered values (`railwayCost`, the listed resources, the scale suggestion) come from the Railway client, which reads the GraphQL endpoint. The client is covered by the fake-fetch tests above, so data flow is proven against fixtures only, not against Railway.

### Behavioral Spot-Checks

| Behavior | Command | Result | Status |
| -------- | ------- | ------ | ------ |
| Railway client, pure functions, MCP tools, /slo row | `bun test packages/mcp-server/src/railway.test.ts packages/mcp-server/src/railway-mcp.test.ts` | 49 pass, 0 fail, 183 expect() calls, 2 files | ✓ PASS |
| Registry/vocabulary/policy gates | `bun test packages/mcp-server/src/event-sources.test.ts packages/mcp-server/src/flag-registry.test.ts packages/mcp-server/src/admission.test.ts packages/audit/src/policy.test.ts` | 285 pass, 0 fail, 2269 expect() calls, 4 files | ✓ PASS |
| Typecheck | `bunx tsc --noEmit` | clean, exit 0 | ✓ PASS |
| Phase-close gate | `bun run check:phase-close` | 234 pass, 5 fail (all 5 pre-existing secret-scan checks: Greptime endpoint, substrate-token value, lightrag credential, Hindsight credential, TEI key scans; unrelated to Phase 45 railway surface; recorded as non-blocking) | ⚠ NON-BLOCKING FAIL |
| Live Railway read (a) | none | not run (needs token and project id) | ? SKIP |
| Live units + scale_suggest (b) | none | not run (operator-gated) | ? SKIP |
| Live prices + cost + /slo vs $50 (c) | none | not run (operator-gated) | ? SKIP |
| Live gated writes (d) | none | not run (operator-gated) | ? SKIP |

### Probe Execution

No probes declared or implied by PLAN/SUMMARY (`scripts/*/tests/probe-*.sh` not referenced). Not applicable.

### Requirements Coverage

| Requirement | Source Plan | Description | Status | Evidence |
| ----------- | ----------- | ----------- | ------ | -------- |
| SOTA-01 | 45-01 | Railway Resource Orchestrator (acceptance: list, scale suggestion, cost in /slo) | ✓ SATISFIED in repo; live proof open | Truths 1-3 above. REQUIREMENTS.md records "Complete in repo; live proof operator-gated". |

No orphaned requirements: REQUIREMENTS.md maps only SOTA-01 to phase 45.

### Anti-Patterns Found

No `TBD`, `FIXME` or `XXX` in any covered file. Nothing blocking.

### Human Verification Required

1. **Live read of one Railway project.** Set `RAILWAY_API_TOKEN` and `SUBSTRATE_RAILWAY_PROJECT_IDS` on the server, then run `railway_list` and `railway_monitor`. Expected: resources and the latest deployment return. Not run.
2. **Metric units and `estimatedValue` unit.** Confirm vCPU and GB on the live read, then run `railway_scale_suggest`. Not run.
3. **Prices and cost report.** Set `SUBSTRATE_RAILWAY_PRICE_*` only from the Railway pricing sheet; run `railway_cost` and `/slo`. Not run.
4. **Gated writes.** `railway_scale` and `railway_deploy` in a named window with `SUBSTRATE_RAILWAY_WRITES=on` and an approval reference. Not run; in-repo gate behavior is tested.

### Gaps Summary

No gaps. All three ROADMAP success criteria are met in the repository and proven against a fake Railway endpoint. Status is `human_needed` because the live Railway proof (reads, metric units, prices, gated writes) is operator-gated and was not run.

Not in this phase: replica scaling (D45-k, owner decision). Not a gap for SOTA-01 because the criteria do not require it.

Scope notes, not gaps (re-confirmed by grep at HEAD cafc58e6):
- The ROADMAP goal says "using the forwarders". D45-a moved control-plane calls to Railway's public API. The ROADMAP wording is stale.
- `railway.ts` contains a `RailwayResourceOrchestrator` class (line ~122) and `resolveLightragHostingState` (line ~51) that the Phase 45 PLAN does not describe. Owner should confirm they belong here.
- Env-name count: 14 `SUBSTRATE_RAILWAY_*` names in `.env.example` (budget + 4 prices + project ids + 7 scale-bounds/window + writes flag) plus generic `SUBSTRATE_RAILWAY_`/`SUBSTRATE_RAILWAY_PRICE_` prefixes matched in `railway.ts`; carried forward as a wording note, not a gap.

Checks not run: `config:reference --check`, the full `bun test` suite, and any live-DB check. Postgres was not used. `tsc --noEmit` and `check:phase-close` were run and are recorded above (union gate items remain the orchestrator's call).

---

_Refreshed: 2026-11-28T23:55:04Z at HEAD cafc58e6_
_Verifier: execute-27 (GSD refresh pass, no product-code changes)_
