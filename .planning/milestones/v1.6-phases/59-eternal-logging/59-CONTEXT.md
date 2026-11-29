# Phase 59: Eternal logging, checkpoint and rollback on devnet - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Phase goal: every checkpoint and rollback is a ledger event provably inside an hourly root anchored on Solana devnet, verifiable without trusting the substrate; devnet resets and signer changes are detected and recoverable. Roots only, devnet only.
Prior verification (2026-11-18, independent re-verification at HEAD `357d6b15`) status is `human_needed`: 6/6 criteria verified in the repository by file, symbol and targeted test (99 ledger + 106 mcp-server pass, offline fakes, no transaction sent). v1.8 audit (2026-11-22) acknowledged `human_needed`. No FAILED artifact, stub, or broken link in repo code.
Out of scope: custom Solana programs, per-checkpoint memos (memo v1 stays; checkpoints anchor through the hourly root), event content on chain, any send outside operator-run steps.
</domain>

<decisions>
- Re-verify repo-code truths only (Merkle proofs all sizes/indices + tamper-fail; five-status checkpoint verdict; devnet URL guard at load and construction; signer windows + rotation event; reset classification + dry-run re-anchor; send only under `--execute`) against current HEAD; do not re-run live devnet steps.
- Route all three human items (funded-key anchor cycle + checkpoint_verify round trip; live genesis-hash check vs `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`; re-anchor executor against a real cluster) to explicit OWNER gates; the planner must stop, never execute them.
- Keep memo-v1-stays as decided (D55-2); note memo v2 (phase 73, `83779a1d`) now covers graph-owned hours — informational, not a criterion failure.
- Auto-accept: targeted `bun test` runs only, no full suite, no network calls, no transactions.

### Claude's Discretion
- If HEAD drift touched `packages/ledger/src/{merkle-proof,devnet-reset,signer-set,rpc}.ts` or `packages/mcp-server/src/{checkpoint-verify,anchor-verify-deps,reanchor*,config}.ts`, re-run the two targeted suites and record counts; otherwise cite the 2026-11-18 evidence.
- If no live anchor has ever been sent, status stays `human_needed` even at 6/6; record any owner waiver explicitly rather than flipping to passed.
</decisions>

<code_context>
Reusable assets: `packages/ledger/src/merkle-proof.ts` (`merkleAuditPath`, verify, RFC 6962/9162), `devnet-reset.ts` (`classifyChainEvidence`: ok/reset-suspected/chain-unreachable/signature-missing, last three read as unverified never mismatch), `signer-set.ts` (`parseSignerSet`, `acceptsSigner` by block time, `anchor.signer.rotate`), `rpc.ts` (`assertDevnetRpcUrl` at :32, called at `createRpc` :144 and `config.ts readSolana` :906 into `solana.problem`); `packages/mcp-server/src/checkpoint-verify.ts` (`CHECKPOINT_VERIFY_STATUSES`, tool at `mcp.ts:975`), `anchor-verify-deps.ts` (ports, signer set, pointer rule), `reanchor.ts` (dry-run default, `executeReanchor` send only under `--execute`), `reanchor-run.ts` (operator leaf entry).
Patterns: devnet is evidence not storage; verifier follows the `anchors` row signature; refused URLs answer fixed text, detail stays in boot warnings; runbooks mark every live step operator-run.
Integration points: hourly anchor job (phase 41, sends memo txs — not phase 59 code); `SUBSTRATE_ANCHOR_SIGNER_SET` bootstrap env; `docs/runbooks/{anchor-chain-outage,anchor-signer-rotation,devnet-reset-and-reanchor}.md`; ADR 0006 memo-only anchoring.
</code_context>

<specifics>
Success = six repo-code truths re-verified at HEAD plus three owner gates restated with exact test/expected/why-human from 59-VERIFICATION.md; status stays `human_needed` until the owner runs the live devnet round trip. No funding, no timer install, no send, no network write.
</specifics>

<deferred>
- Funded-key anchor cycle + checkpoint_verify live round trip (memo equals stored root + count).
- Live genesis-hash confirmation before any send; reset-observed re-anchor execute path.
- `anchors` table replace-or-ignore behaviour (UNVERIFIED); re-anchor mode decision for the job.
- Phase 73 memo-v2 interplay for graph-owned hours (not a Phase 59 criterion).
</deferred>
