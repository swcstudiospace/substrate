---
phase: 59-eternal-logging
verified: 2026-11-28T23:58:00Z
head: cafc58e6
status: human_needed
score: 6/6 roadmap success criteria verified in the repository (offline, targeted tests green); live devnet proof not run (operator-gated)
behavior_unverified: 0
overrides_applied: 0
covered_files: ["packages/ledger/src/devnet-reset.ts", "packages/ledger/src/merkle-proof.ts", "packages/ledger/src/rpc.ts", "packages/ledger/src/signer-set.ts", "packages/mcp-server/src/anchor-verify-deps.ts", "packages/mcp-server/src/checkpoint-verify.ts", "packages/mcp-server/src/config.ts", "packages/mcp-server/src/reanchor-plan.ts", "packages/mcp-server/src/reanchor-run.ts", "packages/mcp-server/src/reanchor.ts"]
covered_digest: "v3:sha256:7323aa6c6550661f96f4f33fda16a55544a0eb43752c6f3fd9f53c37492e2794"
human_verification:
  - test: "Run the operator-gated devnet round trip: fund the anchor key, run one anchor cycle, then call checkpoint_verify on a checkpoint in that hour"
    expected: "The verdict is anchored, with the devnet transaction's memo equal to the stored root and event count"
    why_human: "Needs a funded devnet key and a live cluster; nothing in this record sent a transaction"
  - test: "Confirm the live devnet genesis hash still equals DEVNET_GENESIS_HASH (EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG) before any anchor send"
    expected: "getGenesisHash returns the constant; a different value is classified reset-suspected, not tampering"
    why_human: "Live network read; the constant was last checked read-only on 2026-10-26"
  - test: "If a devnet reset is ever observed, follow docs/runbooks/devnet-reset-and-reanchor.md: dry-run the plan, then run reanchor-run.ts --execute by hand"
    expected: "Dry run prints the plan with no send; --execute records one anchor.reanchor note per hour and leaves no duplicate anchors row"
    why_human: "The executor has never run against any cluster; the replace-or-ignore behaviour of the anchors table is UNVERIFIED"
audit_acknowledged:
  milestone: v1.8
  at: 2026-11-22
  status: human_needed
---

# Phase 59: Eternal logging, verifiable checkpoint and rollback events on Solana devnet — Verification

**Phase Goal:** Every checkpoint and rollback is a ledger event that is provably inside an hourly root anchored on Solana devnet, verifiable without trusting the substrate; devnet resets and signer changes are detected and recoverable. Roots only, devnet only.
**Verified:** 2026-11-28T23:58:00Z
**HEAD:** cafc58e6
**Status:** human_needed
**Re-verification:** Yes. Prior `59-VERIFICATION.md` (2026-11-18, independent re-verification at HEAD `357d6b15`, `human_needed`, 6/6 code-verified) is superseded by this refresh. Its `human_needed` status stands — no live anchor has ever been sent and no owner waiver was recorded; the three operator-gated items below are carried over unchanged.

**Scope note:** No product code was changed by this verification (PLAN mode: refresh). No live devnet step was run: no funding, no timer install, no send, no network write.

## Method

- Drift check: `git log --oneline --since="2026-11-18" -- <10 watched paths>` returned two commits touching watched files (`46177544` touches `config.ts` + `reanchor-run.ts`; `ea2c802b`/merge lineage touches `config.ts`), so both targeted suites were re-run fresh at HEAD per the PLAN's conditional rule. No full suite, no network calls, no transactions.
- Checked send call sites (`sendMemo|sendTransaction|connection.send`) across `packages/ledger/src`, `checkpoint-verify.ts`, `anchor-verify-deps.ts`, `reanchor-plan.ts` — no matches; the only send path remains `sendMemo` inside `executeReanchor` (`reanchor.ts:719` def, `:874` call), gated on `--execute` (`reanchor-run.ts:85` dry-run unless `--execute`, `:89` requires `--confirm-genesis`).
- Memo-v2 note: `git log --oneline -1 83779a1d` confirms phase 73 memo v2 ("feat(ledger): ledger tamper evidence via memo v2 and per-session heads (phase 73) (#201)") exists. Informational only: it covers graph-owned hours; memo v1 stays per D55-2. Not a criterion failure.

## Drift check (since 2026-11-18 verification at HEAD 357d6b15)

| Commit | Date | Watched files touched |
|--------|------|----------------------|
| `46177544` fix(merge): align steering behaviors and drift contracts post-reconcile | 2026-11-20 | `packages/mcp-server/src/config.ts`, `packages/mcp-server/src/reanchor-run.ts` |
| `ea2c802b` GSD autonomous rerun: gap closures (merge lineage via `3fdd3e2d`) | 2026-11-20 | `packages/mcp-server/src/config.ts` (via merge) |

No watched ledger files (`merkle-proof.ts`, `devnet-reset.ts`, `signer-set.ts`, `rpc.ts`) drifted. The drifted files (`config.ts`, `reanchor-run.ts`) are exactly covered by the re-run mcp-server suite (`config-anchor-signer-set.test.ts`, `reanchor-run.test.ts`), which passes 106/106 at HEAD. The 2026-11-18 evidence (99 ledger + 106 mcp-server) is therefore refreshed, not merely cited.

## Success Criteria

| # | Criterion | Status | Evidence |
|---|-----------|--------|----------|
| 1 | Merkle inclusion proof verifies against the hourly root for every tree size and index; tampering fails | ✓ VERIFIED | `packages/ledger/src/merkle-proof.ts` (`merkleAuditPath`, verify); `merkle-proof.test.ts:30` "every index of every size 1..40 verifies against merkleRootHex…" and `:84` "verification fails for a flipped leaf, a flipped path element, a wrong index, a different root". Passed in the 2026-11-28 targeted run (part of 99/0). |
| 2 | Checkpoint verification resolves a checkpoint to hour root, proof, `anchors` row and devnet tx; reports exactly one of anchored, pending, unanchored, unverified, mismatch | ✓ VERIFIED (offline, fakes) | `CHECKPOINT_VERIFY_STATUSES = ["anchored","pending","unanchored","unverified","mismatch"]` at `packages/mcp-server/src/checkpoint-verify.ts:47`; exposed as the `checkpoint_verify` tool (`mcp.ts:975`, `observe.ts:650`). Ports wired in `anchor-verify-deps.ts`. `checkpoint-verify.test.ts` `describe("anchored: a proof for every tree size 1..17 at every index")` passes (2026-11-28, part of 106/0). |
| 3 | A mainnet/testnet devnet RPC URL is refused at config load and at RPC construction, beside the genesis gate | ✓ VERIFIED | `assertDevnetRpcUrl` at `packages/ledger/src/rpc.ts:32` (refuses non-http(s), userinfo, fragment, mainnet/testnet host); called in `createRpc` at `rpc.ts:144`, and in `readSolana` at `packages/mcp-server/src/config.ts:906`, which sets `solana.problem` (the config does not load a refused URL). Consumers honour it: `anchor-run.ts:40` exits, `reanchor-run.ts:252` and `reanchor-plan-run.ts:479` refuse, `anchor-verify-deps.ts:160` answers unverified. Genesis gate still present at `packages/mcp-server/src/anchor.ts:251,286`. `rpc.test.ts` `describe("assertDevnetRpcUrl (defence in depth…)")` passes (2026-11-28). |
| 4 | Signer set with validity windows accepts rotated-key anchors and rejects others; a rotation is a ledger event | ✓ VERIFIED | `packages/ledger/src/signer-set.ts`: `parseSignerSet` (:152), `acceptsSigner` by block time (:183), `ANCHOR_SIGNER_ROTATE_ACTION = "anchor.signer.rotate"` (:20), rotation draft builder (:253). `signer-set.test.ts` `describe("parseSignerSet")`, `describe("acceptsSigner")`, `describe("rotation payloads and event drafts")` pass (2026-11-28). Bootstrap `SUBSTRATE_ANCHOR_SIGNER_SET` read in `config.ts` (`readAnchorSignerSet`) and `anchor-verify-deps.ts:208`. Retired-signer check at `anchor-verify-deps.ts:530`. `config-anchor-signer-set.test.ts` passes (2026-11-28, part of 106/0). |
| 5 | Devnet reset classified apart from tampering; re-anchor procedure with dry-run exists; chain documented as evidence, not storage | ✓ VERIFIED (offline, fakes) | Classification: `packages/ledger/src/devnet-reset.ts:59` `classifyChainEvidence`, verdicts `ok / reset-suspected / chain-unreachable / signature-missing` (:19), with the rule that the last three are unverified, never mismatch (:10-11); `devnet-reset.test.ts:20` passes (2026-11-28). Re-anchor: `packages/mcp-server/src/reanchor.ts` (`parseSavedPlan` :236, `dryRunReanchor` :306, guarded `executeReanchor`); `reanchor-run.ts:85` makes a dry run unless `--execute`; `reanchor-plan.ts` / `reanchor-plan-run.ts` plan read-only. Documentation: `docs/runbooks/devnet-reset-and-reanchor.md:13` "Devnet is evidence…". |
| 6 | No transaction sent by this phase's code outside operator-run steps; runbook exists | ✓ VERIFIED | No send call in the verifier, planner or dry-run modules (`checkpoint-verify.ts`, `anchor-verify-deps.ts`, `reanchor-plan*.ts`) — confirmed by grep 2026-11-28 (no matches). The only send is `sendMemo` at `reanchor.ts:719`, called at `:874` inside `executeReanchor`, reached only via `reanchor-run.ts --execute` (guard `:85`, genesis confirm `:89`). `reanchor-run.test.ts:526` "the only calls that can change anything are the two runner calls and the one note" and `:558` "the entry builds the one real runner and sends only through the orchestrator" pass (2026-11-28). `reanchor-run.ts` is documented as operator-only (`docs/runbooks/devnet-reset-and-reanchor.md:127`). Runbooks present: `anchor-chain-outage.md`, `anchor-signer-rotation.md`, `devnet-reset-and-reanchor.md`. |

**Score:** 6/6 criteria verified in the repository. No criterion is a gap.

## Required Artifacts

| Artifact | Expected | Status | Details |
|----------|----------|--------|---------|
| `packages/ledger/src/merkle-proof.ts` | proof build and verify | ✓ VERIFIED | exists, substantive, tested (99-suite, 2026-11-28) |
| `packages/ledger/src/devnet-reset.ts` | chain classification | ✓ VERIFIED | exists, substantive, tested |
| `packages/ledger/src/signer-set.ts` | signer windows and rotation | ✓ VERIFIED | exists, substantive, tested |
| `packages/ledger/src/rpc.ts` | devnet URL guard | ✓ VERIFIED | `assertDevnetRpcUrl` called at construction |
| `packages/mcp-server/src/checkpoint-verify.ts` | five-status verdict | ✓ VERIFIED | exists, tested, registered as tool |
| `packages/mcp-server/src/anchor-verify-deps.ts` | verifier ports, signer set, pointer rule | ✓ VERIFIED | `newestBoundNote` at :342 |
| `packages/mcp-server/src/reanchor.ts` | guarded re-anchor executor | ✓ VERIFIED | dry run default; send only under execute |
| `packages/mcp-server/src/reanchor-run.ts` | operator entry | ✓ VERIFIED | `--execute` gated; leaf entry (drifted 2026-11-20, re-tested green) |
| `packages/mcp-server/src/config.ts` | URL refusal and signer-set env at load | ✓ VERIFIED | `readSolana` :898-920 (drifted 2026-11-20, re-tested green) |
| `docs/runbooks/devnet-reset-and-reanchor.md` (+ 2 more) | operator steps | ✓ VERIFIED | present; live steps marked operator-run |

## Key Link Verification

| From | To | Via | Status | Details |
|------|----|-----|--------|---------|
| `config.ts readSolana` | `rpc.ts assertDevnetRpcUrl` | call at load, result into `solana.problem` | ✓ WIRED | consumers refuse on a non-null problem |
| `createRpc` | `assertDevnetRpcUrl` | call at construction | ✓ WIRED | `rpc.ts:144` |
| `checkpoint_verify` tool | `checkpoint-verify.ts` | `mcp.ts:975` | ✓ WIRED | |
| `executeReanchor` | `sendMemo` | direct call after gates | ✓ WIRED | `reanchor.ts:874`; reachable only via `--execute` (re-confirmed 2026-11-28) |
| `reanchor-run.ts --execute` | `executeReanchor` | `reanchor-run.ts` guard `:85`, genesis confirm `:89` | ✓ WIRED | |

## Behavioral Spot-Checks

| Behavior | Command | Result | Status |
|----------|---------|--------|--------|
| Merkle + reset + signer + RPC | `bun test packages/ledger/src/merkle-proof.test.ts packages/ledger/src/devnet-reset.test.ts packages/ledger/src/signer-set.test.ts packages/ledger/src/rpc.test.ts` | 99 pass, 0 fail, 12213 expect() | ✓ PASS (2026-11-28, HEAD cafc58e6) |
| Checkpoint verdicts + re-anchor gating + signer-set config | `bun test packages/mcp-server/src/checkpoint-verify.test.ts packages/mcp-server/src/reanchor-run.test.ts packages/mcp-server/src/config-anchor-signer-set.test.ts` | 106 pass, 0 fail, 882 expect() | ✓ PASS (2026-11-28, HEAD cafc58e6) |
| Send-site check | `grep -rn "sendMemo\|sendTransaction\|connection.send" packages/ledger/src checkpoint-verify.ts anchor-verify-deps.ts reanchor-plan.ts` | no matches | ✓ PASS (2026-11-28); only send is `reanchor.ts:719/874` under `--execute` |
| Memo-v2 existence | `git log --oneline -1 83779a1d` | `83779a1d feat(ledger): ledger tamper evidence via memo v2 and per-session heads (phase 73) (#201)` | ℹ️ INFO; graph-owned hours; memo v1 stays per D55-2; not a criterion failure |

Targeted runs only, not the full suite. No live network call was made and no transaction was sent.

## Anti-Patterns and Observations

| File | Observation | Severity | Impact |
|------|-------------|----------|--------|
| `packages/mcp-server/src/anchor.ts:758-825` | The anchor job (phase 41, not phase 59 code) sends memo transactions. Its timer is `infra/vps/substrate-anchor.timer`. | ℹ️ Info | Not a phase 59 breach. Criterion 6 concerns this phase's code. Whether the timer is installed on any host was not checked here. |
| Memo v2 (`83779a1d`, phase 73) | Covers graph-owned hours with memo v2; phase 59 decision "memo v1 stays" is now partly superseded for those hours. | ℹ️ Info | Not a criterion failure (per D55-2 and CONTEXT discretion). |
| `packages/ledger/src/reanchor-plan.ts` | Cited in the 2026-10-28 record under `ledger/src`; it actually lives in `packages/mcp-server/src/`. | ℹ️ Info | Documentation path only; this record uses the correct path. |

No TODO, stub, or placeholder markers found in the phase's covered files.

## Human Verification Required

### 1. Live devnet round trip

**Test:** Fund the anchor key, run one anchor cycle, then call `checkpoint_verify` on a checkpoint in that hour.
**Expected:** Verdict `anchored`; the devnet memo equals the stored root and event count.
**Why human:** Needs a funded key and a live cluster. Nothing here sent a transaction.

### 2. Live genesis hash check

**Test:** Read `getGenesisHash` from the configured devnet RPC before any send.
**Expected:** Equals `EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG`. A different value must read `reset-suspected`.
**Why human:** Live network read. The constant was last checked read-only on 2026-10-26.

### 3. Re-anchor executor against a real cluster

**Test:** If a devnet reset is observed, follow `docs/runbooks/devnet-reset-and-reanchor.md`: dry-run, then `reanchor-run.ts --execute --confirm-genesis <hash>` by hand.
**Expected:** The dry run sends nothing. Execute records one `anchor.reanchor` note per hour with no duplicate `anchors` row.
**Why human:** Never executed against any cluster. Whether a second `anchors` insert replaces or is ignored is UNVERIFIED.

## Gaps Summary

No gaps. All six roadmap success criteria are verified in the repository by file, symbol and targeted test (fresh re-runs at HEAD cafc58e6: 99 ledger + 106 mcp-server, all green). The status is `human_needed` because the three items above are operator-gated live steps: the phase goal says "anchored on Solana devnet", and no live anchor has ever been sent. No owner waiver was recorded in this run; a waiver would be recorded here explicitly rather than flipping status to passed.

---

_Verified: 2026-11-28T23:58:00Z_
_HEAD: cafc58e6_
_Verifier: Claude (gsd-verifier, refresh)_
