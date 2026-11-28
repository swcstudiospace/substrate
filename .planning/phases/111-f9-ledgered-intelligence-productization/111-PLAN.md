# Phase 111: F9 ledgered intelligence productization — Plan

**Context:** 111-CONTEXT.md (F9). Productizes the F7 manual promotion proof (evidence in 106-SUMMARY) into a first-class promotion flow with verify-on-read everywhere. Devnet-only; mainnet out of scope permanently.
**Strategy:** Tracer-first — Task 1 lands the promote → receipt → recall-badge vertical slice end-to-end; Tasks 2–3 harden it (secrets rejection, outage queue + replay).

## Task 1 — Promotion slice: explicit promote → devnet receipt → recall badges

**Files:**
- NEW `packages/mcp-server/src/memory-promote.ts` — `promoteMemory({ contentHash, priorVersion, rationale, sessionIdentity })`: fail-closed without devnet authority (refused `SOLANA_RPC_URL` / missing keypair config exits before spend, `anchor-run.ts` guard precedent); content-hash idempotency (duplicate returns existing receipt, no new tx); secrets validation rejects before any spend; records receipt `{ txId, timestamp, verificationStatus }` linked to the episodic record (Phase 84 pattern).
- EDIT `packages/mcp-server/src/memory-recall.ts` — verify-on-read: live receipt-status check per recalled item; badge `verified | untrusted (reason) | pending`; failed/unverified never renders as trusted.
- NEW `packages/mcp-server/src/memory-promote.test.ts` — fake-only (stub anchor/RPC ports, no `anchor-run.ts` process, no network): promote happy path records receipt fields; duplicate hash returns same receipt with zero anchor calls; missing devnet authority fails closed with no spend; recall maps verified/failed/pending receipts to correct badges.

**Done when:** one fake promote → receipt → recall round-trip shows the right badge, and a duplicate promote spends nothing.

## Task 2 — Secrets-never-promote + verify-on-read hardening

**Files:**
- EDIT `packages/mcp-server/src/memory-promote.ts` (from Task 1) — promotion-path secret validation: rejects key/token/secret-shaped content with a named reason; redaction on write path preserved (established pattern).
- EDIT `packages/mcp-server/src/memory-verify.ts` — live verification helper shared by recall (single authority for receipt status checks; `memory-recall.ts` calls it, no second implementation).
- EDIT `packages/mcp-server/src/memory-promote.test.ts` — add: secret content rejected pre-spend (anchor stub uncalled); unverified/failed receipts surface `untrusted` + reason; no silent-trust case (every badge branch asserted).

**Done when:** secrets cannot reach the anchor stub, and every recall badge branch (verified / untrusted+reason / pending) is pinned by a fake test.

## Task 3 — Outage queue: bounded retries + dead-letter + replay

**Files:**
- EDIT `packages/mcp-server/src/memory-promote.ts` — outage path: anchor failure enqueues to a pending queue (bounded retries, then dead-letter; reuse Phase 76 `event-dead-letter` store pattern); replay on recovery promotes queued items in order, preserving idempotency (already-queued hash still dedupes).
- EDIT `packages/mcp-server/src/memory-outage-status.ts` — expose pending/dead-letter counts and per-item state so recall's `pending` badge has a source of truth.
- EDIT `packages/mcp-server/src/memory-promote.test.ts` — add: outage enqueues instead of trusting; replay after recovery anchors in order; retry budget exhausted → dead-letter, never silent trust.

**Done when:** a simulated outage leaves items `pending` (never trusted), and replay drains the queue in order with dedup intact.

## Verification harness (fake-only, no gates/formatters here)

- `bun test packages/mcp-server/src/memory-promote.test.ts` — the ONLY required harness. All anchor/RPC/devnet boundaries stubbed; no live `anchor-run.ts`, no network, no keypair.
- Out of scope for this phase: live devnet proof (recorded evidence follows the established pattern post-merge, not in this plan's harness); `tsc` / lint / gates run by the main agent at merge time, not by implementers.

## SUMMARY spec (111-SUMMARY.md)

Must record: promote request/response shape (content hash, prior version link, rationale, session identity); receipt shape (tx id, timestamp, verification status); dedup rule (same hash → same receipt, zero spend); badge mapping table (verified / untrusted+reason / pending) and where recall renders it; secrets-rejection rule; outage semantics (bounded retries → dead-letter → ordered replay); fake-harness command + result; explicit non-goal restated (mainnet out of scope, devnet-only).
