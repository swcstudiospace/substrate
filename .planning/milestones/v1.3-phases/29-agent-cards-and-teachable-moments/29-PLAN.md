# Phase 29: Agent Cards and teachable moments - Plan

Goal: Re-verify Phase 29 in-repo (cards + teachable anchor coverage) and carry over operator gates G1/G2/G3 as human_needed with no product-code changes.

Mode: refresh

Scope: Only `.planning/milestones/v1.3-phases/29-agent-cards-and-teachable-moments/29-VERIFICATION.md` plus stale path/wording fixes inside `.planning/milestones/v1.3-phases/29-agent-cards-and-teachable-moments/` (e.g. SURFACES 27→42 drift note, `.planning/phases/` → `.planning/milestones/v1.3-phases/` path references). NO product code (no changes under `packages/`, `docs/`).

Steps:

1. Re-run teachable unit suite (read-only check): `bun test packages/mcp-server/src/teachable.test.ts` — expect pass; on failure record gap, do not fix code.
2. Re-run anchor-coverage proof suite (read-only check): `bun test packages/mcp-server/src/teachable-anchor.test.ts` — expect 116 pass per 29-VERIFICATION.md Behavioral Spot-Checks; confirm anchored-hour + tamper-names-hour assertions still hold.
3. Re-run card builder/route suite (read-only check): `bun test packages/mcp-server/src/agent-card.test.ts packages/mcp-server/src/server.test.ts` — expect pass; confirm per-surface route 200, 400 on missing/unknown surface, validator-clean cards.
4. Re-run typecheck + phase locks (read-only checks): `bunx tsc --noEmit` then `bun run check:phase-close` — expect clean tsc and 4 lock files green with EVENT_KINDS unchanged at 12; record actual SURFACES count and note drift vs 27 in VERIFICATION.md only.
5. Confirm operator gates still gated and refresh VERIFICATION.md status (only file write): re-read `packages/mcp-server/src/agent-card.ts:8-16,43,121` UNVERIFIED markers and `docs/agent-cards.md` G1/G2/G3 map without fetching spec, without loopback publish, without devnet writes; set `verification.status: human_needed` with G1/G2/G3 carried over verbatim.

Acceptance: `bun test` suites in Steps 1–3 pass (teachable, teachable-anchor, agent-card, server); `bunx tsc --noEmit` clean; `bun run check:phase-close` pass; `29-VERIFICATION.md` status remains `human_needed` with G1/G2/G3 carried over unchanged.

AI-SPEC verdict: N/A — no new AI integration; phase serves static per-surface cards and hash-only anchor proof over existing memory/governance.

Research note: Re-verification must confirm CARD-01 field set still UNVERIFIED-in-code pending G1, CARD-02 skills mapping (SKILL_NAME_RE, ≤1200 redacted desc, teachable-moment tag, superseded excluded newest-first), and CARD-03/04 anchor coverage via scratch-ledger + fake-RPC only.

Patterns note: No new code; closest analog is Phase 28 scratch-ledger + fake-RPC anchor proof pattern reused by `teachable-anchor.test.ts`.
