# Phase 48: TailscaleDB Secure Unified Proxy Layer - Context

Gathered: 2026-11-28
Status: Ready for planning
Classification: owner-gated (c) — in-repo work shipped and verified; live forwarder cutover needs an operator

<domain>
Zero-trust DB access: Greptime, Dragonfly, Timescale/Postgres reached only via Tailscale forwarders. SOTA-04. Prior verification (re-verified, status human_needed): 2/2 roadmap criteria proven in-repo; live forwarder + cutover proof never run (operator-gated).
</domain>

<decisions>
- Accept in-repo implementation as done: `db-endpoints.ts` classifier (loopback/proxy/direct), `SUBSTRATE_DB_ENDPOINT_POLICY` warn-default with enforce refusal, Dragonfly loopback-or-allow-list rule, one `db.endpoint` boot audit event per plane. Rationale: re-verified against current code, no in-repo gaps.
- Keep RBAC + connection pooling deferred (D48-f). Rationale: excluded from acceptance by prior decision; belongs to a later phase.
- Keep per-call trail on existing plane metrics, no per-call audit events (D48-e). Rationale: avoids ledger flood; boot events record path, metrics record each access.
- Leave live cutover (forwarders, ACL, allow-list values, enforce flip) to the operator. Rationale: only a person with tailnet access can validate; no secrets ever enter the repo (D48-g).

### Claude's Discretion
- If the operator is unavailable, close the phase in-repo as-is and keep cutover as tracked debt; do not invent live proof.
- Any classifier change must keep secret-hygiene (no URL/host/credential in output) and fail-open Dragonfly semantics.
</decisions>

<code_context>
- Reusable: `packages/mcp-server/src/db-endpoints.ts` (`classifyEndpoint`, `parseProxyAllow`); policy + Dragonfly rule in `config.ts`; `emitDbEndpoints()` in `service.ts` wired from `index.ts`; `db.endpoint` row in `event-sources.ts` + `docs/event-vocabulary.md`.
- Patterns: warn-then-enforce rollout; secret-free classifier output; fail-open boot audit.
- Integration: `docs/data-planes.md` (Endpoint policy), `docs/railway-tailscale.md`, `docs/config-reference.md`, `.env.example`; consumed by Phase 51 unified fabric.
</code_context>

<specifics>
- Success criteria: (1) all DBs via secure proxy — classifier + enforce refusal; (2) audit events — boot `db.endpoint` notes + per-call metrics.
- Operator step (not this phase's code work): deploy forwarders, set `SUBSTRATE_DB_PROXY_ALLOW`, flip policy to `enforce`, show live `db.endpoint` ledger rows.
</specifics>

<deferred>
- RBAC and connection pooling (D48-f) → later phase.
- Live forwarder/ACL/cutover proof → operator-gated debt (accepted 2026-10-23).
- Full `bun test` / typecheck re-run → main-agent verification, not discuss.
</deferred>
