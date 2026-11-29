# Phase 69: Doc Proofs - Plan

Goal: Re-verify deterministic corpus Merkle root, per-change root events, offline prove/verify, and cold docs_search root carry, carrying human_needed for the live devnet anchored branch and W2 owner call.

Mode: refresh

Scope: Only `.planning/milestones/v1.8-phases/69-doc-proofs/69-VERIFICATION.md` plus stale path/wording fixes in `.planning/milestones/v1.8-phases/69-doc-proofs/`; NO product code (`packages/corpus/`, `packages/mcp-server/`, `packages/cli/`, `docs/` untouched).

Steps:
1. Re-run root/proof/keeper plus cold+warm docs_search suite (read-only): `bun test packages/mcp-server/src/corpus/root.test.ts packages/mcp-server/src/corpus/proofs.test.ts --timeout 60000` — expect 35 pass / 0 fail; record exact counts in VERIFICATION.md.
2. Run previously-skipped offline CLI tamper/unanchored suite (read-only): `bun test packages/cli/src/corpus/proof.test.ts --timeout 60000` — expect tamper leaf/path/sibling rejections and `unanchored` (not error) with no anchor row; record counts, never require a funded key.
3. Re-run leaf vector suite (read-only): `bun test packages/corpus/src/leaf.test.ts --timeout 60000` — expect all pinned vectors pass (`corpusLeafHex`, `CORPUS_EMPTY_ROOT`, `shortRoot`).
4. Confirm windowless emitter + reserved wiring without touching code (read-only greps): `grep -rn ROOT_EMIT_MIN_INTERVAL_MS packages/mcp-server/src || true` must print nothing; `grep -n docs.corpus.root packages/mcp-server/src/event-sources.ts packages/mcp-server/src/reserved-actions.ts` must show the row and reserved action; note W1 stale "five seconds" doc lines in `docs/corpus-proofs.md:60` and `docs/data-planes.md:357` as warnings only.
5. Confirm cold-reply path in code without mutating (read-only read): read `packages/mcp-server/src/service.ts` `withCorpusRoot` await site (~6797) and `searchDocs` await site (~6298) plus `docs-search.ts` `corpus_root`/`corpus_count` fields; record line numbers in VERIFICATION.md.
6. Refresh `69-VERIFICATION.md` only: update verified date, steps 1-5 outputs, keep score 3/4 with criterion 3 anchored branch `human_needed` (operator: funded devnet key + timer + `substrate corpus prove/verify --online`), carry W2 empty-manifest owner decision and W1 doc-drift warnings; never claim a live anchored hour.

Acceptance: Step 1: 35 pass / 0 fail in `root.test.ts` + `proofs.test.ts`; steps 2-3 green with counts recorded; step 4 greps as specified; `69-VERIFICATION.md` status `human_needed` (criteria 1, 2, 4 VERIFIED; criterion 3 offline present, anchored branch human_needed; W1/W2 carried); zero product-code diffs.

AI-SPEC verdict: N/A — Phase 69 proves corpus membership from ledger anchors with no new AI integration; do not create AI-SPEC.md.

Research note: Re-verification must confirm sorted `(repo, path, sha256)` RFC 6962 root determinism via `@substrate/ledger`, one `docs.corpus.root` note per owed manifest change with 0 ms schedule (empty manifests emit nothing by design), offline tamper rejection, cold `docs_search` awaiting `CorpusRootKeeper.current()`, and that no step sends a devnet transaction.

Patterns note: No new code; closest analog is checkpoint anchor classification reuse (`verifyEventRef`, `unanchored` vs `unverified`) and keeper `owed` + `emitOnce` single-flight pattern.
