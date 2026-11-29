# Phase 64: Embedding fabric - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Goal: substrate embeds text via the owner's TEI, cheaply and safely, and finds near-duplicate documents. Shipped in PRs #179 (client/cache/fabric row) + #183 (neardup); re-verified 2026-11-18 at 357d6b15: 3/4 SCs green, no BLOCKER, behavior_unverified 0. Criterion 3 is PARTIAL — the tei row folds breaker/health into `state` (open→unavailable, half-open→degraded) instead of explicit fields — and the live TEI/cache/real-docs proofs never ran (operator-gated).
Out of scope: re-embedding LightRAG's index, changing LightRAG's binding, acting on the neardup signal (advisory-only), new redis commands, egress beyond the TEI endpoint.
</domain>

<decisions>
- Ship-no-code: accept code plus fake-TEI/fake-store test evidence as-is; remaining work is live proof plus one row-shape call. (Rationale: all artifacts present and wired; no missing behavior.)
- Run the live checks in an operator window: TEI_URL via private forwarder with fabric-row read-back; EMBED_CACHE=on with emb key/TTL/hit inspection; plan --neardup on real docs. (Rationale: the live portions are the only unverified behavior.)
- Settle criterion 3: accept state-folded breaker/health or add an explicit breaker field to FabricTeiDetail with a test. (Rationale: unblocks the sole PARTIAL; owner-only product call.)
- Read "eighth resource" as nine (tei seventh per FABRIC_RESOURCES) and the one-digest key as satisfying "model and sha256". (Rationale: verified corrections already recorded; stricter-or-equal.)
### Claude's Discretion
- Keep optional-learn-then-hold pins, sticky model-mismatch refusal, advisory-only neardup, and fail-closed egress unchanged.
- Copy the live model/dimension from the fabric row into the pin flags after first contact; keep URL/model/dimension/batch limit out of the repo.
</decisions>

<code_context>
- `planes/tei.ts` — createTeiClient (embed/info/health/probe/snapshot), closed TEI_REASONS, batching to /info limit, 429/5xx retry with backoff + Retry-After, breaker, timeout-not-retried.
- `embed.ts` — EmbeddingService, the one embed door; MGET, miss-batch embed, TTL writes; dead cache is a miss. `cache.ts` emb class (604800 s), sha256(model+"\n"+text) key, {dim,b64} validation.
- `fabric/{types,status,gather,compliance,fixtures}` — tei row (model, modelSource, dimension, latencyMs, state, endpointClass); tei-endpoint-private check; `AUX_PLANES=["tei"]`.
- `corpus/similarity.ts` nearDuplicates(+Yielding); `mcp-server/src/corpus/neardup.ts` POST /corpus/neardup (advisory, ≤1000 excerpts x 4000 chars); CLI `plan --neardup`.
- `config.ts` teiFromEnv; flag-registry TEI_*/EMBED_*; store-lock TEI isolation; `docs/embedding-fabric.md` "Turning it on".
</code_context>

<specifics>
- Live-1: TEI_URL via forwarder → tei row ok with live model/dimension; /info model_id + max_client_batch_size; /embed body accepted; 429 Retry-After honoured.
- Live-2: EMBED_CACHE=on → emb sha256 keys each with TTL; second identical call is a hit. Live-3: plan --neardup prints advisory pairs under the no-drop header with identical writes.
</specifics>

<deferred>
- All live TEI/cache/real-docs execution (needs forwarder, live Dragonfly, real documents, operator window).
- Criterion-3 row-shape product decision (accept state mapping or add breaker field + test).
</deferred>
