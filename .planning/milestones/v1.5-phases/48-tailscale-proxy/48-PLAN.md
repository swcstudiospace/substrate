# Phase 48: TailscaleDB Secure Unified Proxy Layer - Plan

Goal: Re-verify the in-repo secure proxy layer (classifier + enforce policy + boot audit) and carry over the operator-gated live cutover as human_needed.

Mode: refresh

Scope: Only `.planning/milestones/v1.5-phases/48-tailscale-proxy/VERIFICATION.md` plus stale path/wording fixes inside `.planning/milestones/v1.5-phases/48-tailscale-proxy/`; NO product code changes.

Steps:
1. Re-confirm endpoint classifier wiring: read `packages/mcp-server/src/db-endpoints.ts` (`classifyEndpoint`, `parseProxyAllow`) and confirm `packages/mcp-server/src/config.ts` imports both; run `bun test src/db-endpoints.test.ts src/config.test.ts src/event-sources.test.ts src/flag-registry.test.ts` in `packages/mcp-server`.
2. Re-confirm enforce refusal and Dragonfly rule: grep `SUBSTRATE_DB_ENDPOINT_POLICY` and `parseRedisUrl` in `packages/mcp-server/src/config.ts`; run the config tests from Step 1 (no separate run needed beyond Step 1 evidence).
3. Re-confirm boot audit wiring: read `emitDbEndpoints` in `packages/mcp-server/src/service.ts` and its call in `packages/mcp-server/src/index.ts`, plus the `db.endpoint` row in `packages/mcp-server/src/event-sources.ts` vs `docs/event-vocabulary.md`; run `bun test src/service.test.ts -t "emits one greptime note"` plus the other four named db-endpoint boot tests in `packages/mcp-server`.
4. Re-confirm docs and generated reference: check `docs/data-planes.md` Endpoint policy section, `docs/railway-tailscale.md` allow-list paragraph, `.env.example` policy lines; run `bun run config:reference -- --check` in `packages/mcp-server`.
5. Re-confirm repo locks and types: run `bunx tsc --noEmit` and `bun run check:phase-close` from repo root; do not run live forwarder, ACL, or live ledger checks (operator-gated).
6. Rewrite `VERIFICATION.md`: refresh Observable Truths evidence line numbers, re-run score (6/6 truths in-repo expected), keep `status: human_needed` with the two operator-gated human_verification entries (live forwarder cutover + live ledger proof), record full-suite/tsc/lock results or not-run status honestly.

Acceptance: Targeted `bun test` files (`db-endpoints.test.ts`, `config.test.ts`, `event-sources.test.ts`, `flag-registry.test.ts`, named `service.test.ts` boot-emit tests) pass; `bunx tsc --noEmit` exit 0; `bun run config:reference -- --check` exit 0; `bun run check:phase-close` green (or honestly reported not-run); `verification.status` stays `human_needed` with the two operator-gated cutover checks carried over.

AI-SPEC verdict: N/A — no new AI integration in this phase; do not create AI-SPEC.md.

Research note: Re-verification must confirm classifier/policy/Dragonfly-rule/boot-audit code and docs are unchanged and green in-repo, and that no live forwarder or live ledger proof has since appeared in-repo (operator debt stays open).

Patterns note: No new code; closest analog is the existing warn-then-enforce rollout with secret-free classifier output and fail-open boot audit.
