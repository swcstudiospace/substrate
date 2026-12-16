# Phase 115 CONTEXT — v1.17 Verifiable ledger (receipts, as_of, anchor proof, devnet submitter)

- **Status:** Code lane committed on the rebased branch; the integrator verifies once at join.
- **Milestone:** v1.17 — Memory fabric intelligence. This phase delivers **MF17, MF18, MF20 and MF21**. MF19 (divergence detector) is a later lane.
- **Branch:** `gsd/v117-p115-verifiable-ledger`, rebased onto `origin/main` `70d060f3` (phase 112 merged).
- **Worktree:** `/root/src/worktrees/as-v117-p115`
- **Source of truth:** `local://V117-CATALOG.md` §"Phase 115"
- **Plan:** `.planning/phases/115-verifiable-ledger/PLAN.md`

## Goal

Make recall and memory writes verifiable against the ledger, with every new behavior behind a flag that defaults off. With all four flags off, output and SQL are byte-identical to today.

1. **MF21, memory receipts.** One row per accepted memory write in `memory_receipts` (migration step 66), keyed by `(bank, dedupe_key)`. The writer inserts with `on conflict do nothing`, so a repeated write records one receipt. The store is fail-closed: a receipt failure is answered denied with receipt.failed, never silently accepted. A new read-only tool, `memory_receipt_verify`, checks one receipt against its ledger write, its bank and a recomputed digest. The existing `memory_verify` is unchanged.
2. **MF20, `as_of` recall.** `memory_recall` with `as_of` answers from the receipt log as of an instant.
3. **MF17, anchor proof.** Each recall hit carries `provenance.anchor` from the existing anchors rows: a verified inclusion proof, `pending`, or `failed` when the hour's stored leaves do not reproduce the anchored root.
4. **MF18, devnet submitter.** The Anda ledger submitter sends the decision memo to devnet behind its own flag.

## Flags (all default off)

| Flag | Kind | Gates |
| --- | --- | --- |
| `SUBSTRATE_RECALL_ANCHOR_PROOF` | on/off | MF17 provenance on recall hits |
| `SUBSTRATE_RECALL_AS_OF` | on/off | MF20 `as_of` on `memory_recall` |
| `SUBSTRATE_MEMORY_RECEIPTS` | on/off | MF21 table creation (step 66, opt-in `memory-receipts`), receipt writes, `memory_receipt_verify` |
| `SUBSTRATE_ANDA_LEDGER_SUBMIT` | on/off | MF18 devnet submitter |

## Recorded deviations

These are decisions, not gaps. PLAN.md lists the files each one touches.

- **(a) MF20 `as_of` scope.** `as_of` cuts the `memory_receipts` log by receipt seq and verifies every receipt recorded at or before the instant against its ledger record. `seq`/`as_of_seq`/`chain_head` count only caller-visible receipts, gaplessly, so private volume and hashes leak nothing. It does NOT walk each session's chain, because receipts carry no session column. Forgotten entries are excluded at every instant. A superseded entry whose successor is invisible to the caller is hidden. An unknown successor refuses with `supersession-unknown`.
- **(b) MF21 verifier.** The verifier is a new read-only tool, `memory_receipt_verify`. The existing `memory_verify` is unchanged.
- **(c) MF18 memo.** The memo is the decision memo `anda:v1:<digest>`. It is not anchor-shaped, because an anchor-shaped memo would claim a Merkle root that the decision memo does not have.
- **(d) Unresolved receipts.** For `receipt_id` denial, an unresolved receipt answers `not_found` for every caller, because no grant input exists for it. This is a documented residual.
- **(e) MF19 is not here.** The divergence detector is a separate lane after this rebase.

## Migration

- Step 65 is phase 112's `fabric_outbox_consumer_kit`, unchanged.
- Step 66 is `memory_receipts` (opt-in `memory-receipts`). It was step 65 on the pre-rebase checkpoint and was renumbered when phase 112 took 65.
- The digest fixture `packages/mcp-server/src/index-store.migrations.digests.json` gained key `66` only. Key `65` matches `origin/main`.
