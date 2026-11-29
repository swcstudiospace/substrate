# Phase 69: Doc Proofs - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Which documents the corpus held, and when, is proved from the Solana devnet
anchor the ledger already writes hourly. RFC 6962 `corpusRoot` over sorted
`(repo, path, sha256)` leaves via `@substrate/ledger`; each changing sync
emits one `docs.corpus.root` note; `substrate corpus prove/verify` checks
inclusion offline and names the anchored hour/tx when chain evidence exists;
`docs_search` replies carry short `corpus_root`. No new event kind, no new
memo format, no transaction sent by this phase.
</domain>

<decisions>
- Build the root with the ledger's `merkleRootHex`/`merkleProofHex` over sorted leaves; identical manifests give identical roots (deterministic, tested).
- Emit one `note` per owed manifest change via `CorpusRootKeeper` (0 ms schedule, no coalescing window); empty manifests emit nothing by explicit design.
- Reuse `verifyMerkleProofAgainstCommitment` plus chain-evidence classification; no anchor row means `unanchored`, not an error.
- Keep the anchor job, funded key, and timer operator-gated; code never touches live devnet without them.
- Carry `corpus_root`/`corpus_count` on every `docs_search` reply through an awaited `withCorpusRoot` (cold replies wait for the root read).

### Claude's Discretion
- Fix the two stale "at most one per five seconds" doc lines to match the windowless emitter; leave criterion wording on empty manifests to the owner decision.
</decisions>

<code_context>
- Reusable: `packages/mcp-server/src/corpus/root.ts` (root, keeper, emission), `service.ts:6298/6797` (`withCorpusRoot`), `corpus/service.ts` + `reflect-service.ts` (`writeStarted`/`writeSettled`), `packages/cli/src/corpus/proof.ts` (prove/verify), `event-sources.ts:1447` (`docs.corpus.root` row).
- Patterns: keeper with `owed` counter + `emitOnce`; RFC 6962 leaves `(repo, path, sha256)`; reserved-action gating for the proof route.
- Integration: Phase 63 manifest (leaf source); hourly anchor covers the root event; `docs-search.ts` reply fields.
</code_context>

<specifics>
- 3/4 criteria VERIFIED (35 tests pass: root/proof/keeper, cold+warm `docs_search`); criterion 3 offline path present with CLI tamper tests, anchored branch `unanchored`-until-live.
- Human-gated: live devnet anchored proof (funded key + timer) and owner call on W2 (zero-row sync emit vs wording fix).
- Shipped in PR #181 (2026-10-29); re-verified 2026-11-19 after closing criteria 2 and 4 gaps.
</specifics>

<deferred>
- Live anchor enablement and anchored-hour proof run (operator); W2 product wording (owner); no code gaps, no new scope.
</deferred>
