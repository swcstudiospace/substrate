# Phase 64: Embedding fabric - Plan

Goal: Re-prove shipped TEI embed/cache/fabric/neardup without new code, carrying human_needed forward unless live proofs and the criterion-3 row-shape call close.

Mode: owner-validation

Scope: Only `.planning/milestones/v1.8-phases/64-embedding-fabric/64-VERIFICATION.md` plus stale path/wording fixes inside `.planning/milestones/v1.8-phases/64-embedding-fabric/` (e.g. eighth→ninth resource, tei seventh per `FABRIC_RESOURCES`); NO product code unless owner rejects the state-folded row, which spawns a follow-up gap-closure and is out of scope here.

Steps:
1. Re-confirm fake-TEI/fake-store rehearsal evidence (read-only): run `cd packages/mcp-server && bun test src/planes/tei.test.ts src/embed.test.ts src/cache-emb.test.ts src/fabric/status.test.ts src/fabric/compliance.test.ts src/corpus/neardup.test.ts`; expect all pass with no new failures; record actual counts.
2. Re-verify criteria 1, 2, 4 wiring (read-only, no edits): check `planes/tei.ts` batching to `/info` limit, 429/5xx retry with backoff + Retry-After, breaker, timeout-not-retried, closed `TEI_REASONS` with sticky model-mismatch refusal; `embed.ts` one-door MGET/miss-batch/TTL-write with dead-cache-is-miss; `cache.ts` `emb: 604800`, `sha256(model+"\n"+text)` key, `{dim,b64}` validation; `similarity.ts` `nearDuplicates(+Yielding)`, `POST /corpus/neardup` advisory-only (≤1000 excerpts × 4000 chars), CLI `plan --neardup` no-drop header.
3. Re-verify criterion-3 PARTIAL (read-only): confirm `fabric/types.ts` `FABRIC_RESOURCES` has nine entries with `tei` seventh, `status.ts` `teiRow` returns model/modelSource/dimension/latencyMs/state/endpointClass with breaker/health folded into `state` (open→unavailable, half-open→degraded) and no explicit breaker field; confirm `compliance.ts` `tei-endpoint-private` FAIL on direct / PASS on loopback-or-allowed-proxy / NOT_APPLICABLE when unset; do not add a field.
4. Attempt live proofs only in an operator-approved window (operator-gated, else record skipped, never simulate): Live-1 `TEI_URL` via private forwarder → tei row ok with live model/dimension, `/info` `model_id` + `max_client_batch_size`, `/embed` body accepted, 429 Retry-After honoured; Live-2 `SUBSTRATE_EMBED_CACHE=on` → `emb` sha256 keys each with TTL, second identical call is a hit; Live-3 `substrate corpus plan --neardup` on real docs → advisory pairs under no-drop header with identical writes.
5. Settle criterion-3 row-shape call and rewrite `64-VERIFICATION.md` (sole write): ask owner to accept state-folded breaker/health or require an explicit `breaker` field on `FabricTeiDetail` + test (latter becomes a follow-up gap-closure, not done here); then update frontmatter `status` honestly (`human_needed` carry-over while any live proof or the row-shape call remains open), SC1–SC4 table, spot-checks, and human-verification block.

Acceptance: Named `bun test` files from step 1 pass with no new failures; no `tsc` regression claimed (no product code touched); `64-VERIFICATION.md` rewritten with honest `status: human_needed` carry-over while any of Live-1/Live-2/Live-3 or the criterion-3 decision remains operator/owner-gated, else `verified` only with live evidence attached.

AI-SPEC verdict: N/A — no new AI integration; phase verifies the shipped TEI/cache/neardup plumbing and defers live + row-shape decisions to operator/owner.

Research note: Re-verification must confirm shipped wiring is unchanged (TEI client/cache/fabric row/neardup advisory), fake-TEI/fake-store tests still pass, and whether live TEI/cache/real-docs proofs plus the criterion-3 breaker-field call have closed since the 2026-11-18 verification at `357d6b15`.

Patterns note: No new code; closest analog is the fake-server/fake-store rehearsal verification pattern (named `bun test` files + static wiring checks + operator-gated live proofs deferred).
