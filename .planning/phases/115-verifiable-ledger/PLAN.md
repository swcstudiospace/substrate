# Phase 115 PLAN — v1.17 Verifiable ledger

- **Contract:** `.planning/phases/115-verifiable-ledger/CONTEXT.md` (MF17, MF18, MF21; MF19 is a later lane)
- **Source:** `local://V117-CATALOG.md` §"Phase 115", §"Non-negotiable rules", §"Verification and gates"
- **Branch:** `gsd/v117-p115-verifiable-ledger`, based on `origin/main` `70d060f3`
- **Predecessors:** phase 112 (`fabric_outbox_consumer_kit`, step 65). This phase's step is 66.

## Work items

| Item | Module | Flag | Served surface |
| --- | --- | --- | --- |
| MF21 receipts writer and store | `memory-receipts.ts`, `memory-receipts-store.ts` | `SUBSTRATE_MEMORY_RECEIPTS` | written from the memory write gate; no new tool |
| MF21 verifier | `memory-receipt-verify.ts` | `SUBSTRATE_MEMORY_RECEIPTS` | new read-only tool `memory_receipt_verify` |
| MF17 anchor proof | `anchor-provenance.ts` | `SUBSTRATE_RECALL_ANCHOR_PROOF` | `provenance.anchor` on recall hits |
| MF18 devnet submitter | `anda/ledger-submit.ts`, `packages/ledger/src/solana.ts` | `SUBSTRATE_ANDA_LEDGER_SUBMIT` | none; internal submitter |

## Deviations (recorded; not gaps)

1. **MF20 (`as_of`) moved out of this phase to its own PR**, on branch `gsd/v117-p115-as-of`.
2. **MF21 verifier.** A new tool, `memory_receipt_verify`, read-only. `memory_verify` is unchanged.
3. **MF18 memo.** The memo is `anda:v1:<digest>`, the decision memo. It is not anchor-shaped, because an anchor-shaped memo would claim a Merkle root.
4. **Unresolved receipts.** `receipt_id` denial answers `not_found` for every caller when the receipt is unresolved, because no grant input exists for it. Documented residual.
5. **Step renumbering.** The memory receipts table was step 65 before the rebase onto phase 112. It is step 66 now. Its references (module headers, the store test's lookup by name, the migration-health opt-in assertion) moved with it. Phase 112's references to 65 are unchanged.

## Verification

- Targeted tests only, per lane brief: `index-store.migrate-contract`, `migration-health`, `memory-receipts`, `memory-receipts-store`, `memory-receipt-verify`, `memory-recall`, `anchor-provenance`, `memory-forget`, `mcp`, `admission`, `config`, `flag-registry`, `rollback-compat`, `store-lock`, `anda/ledger-submit`; plus `scripts/config-reference.test.ts`, `packages/audit/src/policy.test.ts`, `packages/ledger/src/solana.test.ts`.
- Postgres-gated tests run only when `SUBSTRATE_TEST_PG_URL` is set and are skipped otherwise.
- The integrator runs the full suite, `tsc`, `biome`, and the digest fixture check once at join.
- Rollback: step 66 is additive and inert after a rollback to `9231f43`; see `docs/runbooks/rollback-compat.md`.
