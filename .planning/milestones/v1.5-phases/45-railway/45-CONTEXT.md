# Phase 45: Railway Resource Orchestrator - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

In-repo work is done and verified 3/3 (VERIFICATION.md, `human_needed`). This pass performs no rebuild: it refreshes the stale report path and records the four operator-gated live proofs (list/monitor, units, prices, gated writes). Budget ceiling $50/month confirmed.
</domain>

<decisions>
## Implementation Decisions

### Live-proof only, no code change
- Run the four VERIFICATION.md human checks live with operator token/project/approval; do not modify shipped code — in-repo behavior already passes (49 tests).

### Locked prior decisions (D45-a–D45-o)
- Control plane goes to Railway public GraphQL API with bearer token, never via Tailscale forwarders; ROADMAP "forwarders" wording is stale — rationale: forwarders carry data-plane traffic only.
- Reads need no approval; `railway_scale_suggest` stays advisory and never applies — rationale: verified read-only registration in mcp.ts.
- Writes stay fail-closed (`SUBSTRATE_RAILWAY_WRITES=on` + operator + approval ref); bounds checked before gate — rationale: tested refusal/applied event paths.
- Cost report multiplies measured usage by operator prices, `unpriced` when unset, budget default 50 USD, 15-min cache, report-only `/slo` key never in `breached` — rationale: keeps /slo up when Railway is down.
- Scale suggestion stays p95 + headroom clamped to bounds, insufficient-data under 24 samples — rationale: matches tested `suggestScale`.

### Claude's Discretion
- Doc touch-ups only (stale ROADMAP wording, path `phases/45-railway/` → `v1.5-phases/45-railway/`); no logic, threshold, or API-shape changes without owner approval.
</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `packages/mcp-server/src/railway.ts` — `RailwayClient` (list/monitor/suggest/cost/scale/deploy), `suggestScale`, `buildCostReport`
- `packages/mcp-server/src/mcp.ts` — six tools `railway_list/monitor/scale_suggest/cost/scale/deploy`
- `packages/mcp-server/src/railway.test.ts`, `railway-mcp.test.ts` — 49 passing in-repo proofs

### Established Patterns
- Write gate: bounds check → `writesEnabled` + operator + approval ref; reads fail-open, writes fail-closed (`policy.ts`, `admission.ts`)

### Integration Points
- `POST https://backboard.railway.app/graphql/v2` bearer `RAILWAY_API_TOKEN`; `/slo` `railwayCost` key (`server.ts:1157,1208`); `EVENT_SOURCES` applied/refused rows
</code_context>

<specifics>
## Specific Ideas

- Operator holds `RAILWAY_API_TOKEN`, `SUBSTRATE_RAILWAY_PROJECT_IDS`, `SUBSTRATE_RAILWAY_PRICE_*`, and per-call approval refs; first live read must confirm vCPU/GB and `estimatedValue` units before pricing.
</specifics>

<deferred>
## Deferred Ideas

- Replica scaling (`numReplicas`/`multiRegionConfig` shape unconfirmed) — needs owner decision + live read; not this pass.
- `ServiceInstanceLimit` scalar shape — unused by design (D45-e).
- Phase 51 fabric consumes this phase as-is; no contract change here.
</deferred>

---
*Phase: 45-railway-resource-orchestrator*
*Context gathered: 2026-11-28*
