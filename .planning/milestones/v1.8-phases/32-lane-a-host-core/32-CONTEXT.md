# Phase 32: Lane A host core - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Code is shipped and code-level criteria are green (3/3 truths, re-verified 2026-11-19 under the owner's build_proxy decision). What remains is exclusively operator-gated live proof: a real VM-backed node run (L1), a production unit restart with one resume continuation (L2), gated manifest/operator items (L3/L4), and host relay confirmation (P1). Nothing further is plannable as code work; the next step is an owner-approved live window, not another implementation plan.
**Depends on:** Phase 31, Phase 23 (Linear/Notion clients). **Repos:** agent-substrate (`packages/host`).
</domain>

<decisions>
## Auto-accepted recommendations

- **Run the L1 live node run first (isolated graph, throwaway repo, Phase 16 harness):** proves lease-hold, heartbeats, commit/push/PR and PR-field sync end to end — the only unproven truth.
- **Run the L2 production restart second (single continuation pass):** proves exactly one `resume:1` continuation and no replay on third boot.
- **Fix the W2 latent record defect before treating resume as closed:** catch after `store.save` must mark the record failed/released (or call `releaseOnce`), plus a test throwing on the second `ensureModelRoute`.
- **Refresh the two stale comments (`main.ts:7-8`, `substrate-host.service:33-35`):** they still describe the pre-proxy key-copy behavior.
- **Keep the build_proxy posture (headerless VM entry → host proxy on 127.0.0.1:7413):** D32-08 bearer-in-VM is superseded; no override recorded.

### Claude's Discretion
- Whether W2/W3 fixes ride the live window or land as a prior tiny PR; exact L1/L2 window sequencing with the operator.
- Whether the seeded entry should be gated on `route.s === "mcp"` to match session `mcpServers` (noted capability question, unchanged this pass).

### Owner-gated items (human only — NOT auto-accepted)
- **L1 live run, L2 restart, L3/L4 manifest/quota calls, P1 relay check:** each spends quota/capacity or touches the live host; docs/runbooks/lane-a-host.md gates all behind operator approval. No agent may run or waive them.
</decisions>

<code_context>
## Reusable Assets
- `packages/host/src/tasks.ts` — `openTask`, `startPrompt` (heartbeat tick), `releaseOnce`, `resumeInterrupted`, `complete`.
- `packages/host/src/substrate-proxy.ts` — host MCP proxy (127.0.0.1:7413, bearer attached host-side); wired in `main.ts`.
- `packages/host/src/seed.ts` + `options.ts` — headerless substrate entry, five-key session env, loopback 7413 exemption on a:loopback.
- `packages/host/src/hostfns.ts`, `sync.ts`, `substrate.ts` — host-side commit/push/PR/sync, unchanged by the proxy diff.
- `docs/runbooks/lane-a-host.md` — L1-L4 gated sequences; `scripts/host-smoke.ts` (38/38, not re-run last pass).
</code_context>

<specifics>
- Truth 1 carries a WARNING (W2 latent record defect, reachable only on a:hostfn_proxy, not live a:loopback). Truth 3 verified under build_proxy.
- Re-verification ran `bun test src/seed.test.ts src/options.test.ts src/substrate-proxy.test.ts`: 48 pass, 0 fail. Truth 2 carried forward (resume path untouched except shared `ensureModelRoute`).
- Proxy consequence (owner-acknowledged): with no host bearer the proxy is off and VM substrate calls are refused; 7413 exempt on a:loopback only.
</specifics>

<deferred>
- Live L1/L2/L3-L4/P1 proofs deferred to an operator-approved window; not implementable autonomously. No code gaps remain.
</deferred>
