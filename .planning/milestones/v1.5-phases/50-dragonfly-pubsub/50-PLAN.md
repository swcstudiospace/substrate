# Phase 50: Dragonfly Pub/Sub for Real-time Events - Plan

Goal: Re-verify shipped wake-up-hint behavior in-repo; live Dragonfly proof stays operator-gated human_needed.

Mode: refresh

Scope: Only `.planning/milestones/v1.5-phases/50-dragonfly-pubsub/50-VERIFICATION.md` plus stale path/wording fixes inside `.planning/milestones/v1.5-phases/50-dragonfly-pubsub/`; NO product code.

Steps:
1. Re-run bus unit tests: `cd packages/mcp-server && bun test src/event-bus.test.ts` — expect 20 pass, 0 fail (publish fields, backoff, oversize, malformed, stop, off-gives-null).
2. Re-run emit wiring tests: `bun test packages/mcp-server/src/service.test.ts -t "event bus"` — expect pass (exactly-one-hint, publish-failure-safe, bus-off, env values).
3. Re-run stream wake tests: `bun test packages/mcp-server/src/server.test.ts -t "stream"` — expect pass (hint wakes idle stream, wake-during-read, release-on-close, bus-off polls).
4. Re-run cache conformance lock: `bun test packages/mcp-server/src/cache-conformance.test.ts` — expect 5 pass, 0 fail; confirms no pub/sub in `cache.ts`.
5. Re-run typecheck: `bunx tsc --noEmit` — expect exit 0.
6. Re-run config reference check: `bun run config:reference -- --check` — expect "up to date".
7. Refresh `50-VERIFICATION.md` only: update Verified timestamp, score, and truth table; keep status `human_needed` with human step (live Dragonfly subscription + wake-up latency timing) carried over unchanged.

Acceptance: Steps 1–6 green (event-bus.test.ts, service.test.ts event-bus filter, server.test.ts stream filter, cache-conformance.test.ts, `bunx tsc --noEmit`, config-reference check); `50-VERIFICATION.md` status is `human_needed` with live-proof human step carried over.

AI-SPEC verdict: N/A — no new AI integration; phase preserves shipped pub/sub hint plumbing only.

Research note: Re-verification must confirm six-field hint contract (`v,id,kind,surface,graph_id,ts`, no payload/text), publish-after-ledger-write fire-and-forget, hint-wakes-idle-reader with unsubscribe-on-close, 1s→30s backoff, 1024-byte drop, off-by-default fail-open settings, and docs wording match.

Patterns note: No new code; closest analog is prior `50-VERIFICATION.md` fake-client bus tests and long-idle stream wake tests.
