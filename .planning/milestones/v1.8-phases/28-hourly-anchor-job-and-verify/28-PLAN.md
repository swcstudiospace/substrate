# Phase 28: Hourly anchor job and verify - Plan

**Goal:** Re-verify at current HEAD that each closed hour anchors exactly once on Solana devnet and verifies, honestly recording `human_needed` carry-over for the operator devnet window.

**Mode:** refresh

## Scope

- ONLY `.planning/milestones/v1.8-phases/28-hourly-anchor-job-and-verify/28-VERIFICATION.md` may be written (frontmatter + body refresh at new HEAD/date).
- Stale path/wording fixes inside `.planning/milestones/v1.8-phases/28-hourly-anchor-job-and-verify/` only (e.g. line-number drift like `server.ts` L1615, digest wording, `stale_hashes` NULL-on-write note).
- NO product code: no edits to `packages/*/src/**`, `infra/vps/**`, `scripts/**`. NO new event kinds/surfaces, NO redaction changes, NO migration/ALTER/DROP, NO mainnet/paid RPC. Gap-closure is out of scope unless execute finds a code regression (then stop and escalate, do not fix inline).
- NEVER print key values; NEVER run live devnet send, production GreptimeDB observation, or systemd install from this checkout.

## Steps

1. **Pin HEAD and read the record (read-only):** Run `git rev-parse HEAD && git status --short` and read `.planning/milestones/v1.8-phases/28-hourly-anchor-job-and-verify/28-VERIFICATION.md` (full), `.planning/milestones/v1.8-phases/28-hourly-anchor-job-and-verify/28-CONTEXT.md` (full), and Phase 28 success criteria in `.planning/ROADMAP.md` plus ANCHOR-03..06 in `.planning/REQUIREMENTS.md`. Confirm prior record is v1.8 `human_needed` 3/4 code-verified at HEAD `357d6b15`; v1.3 record is context only.
2. **Check timer/service wiring (read-only, no writes):** Run `grep -n "OnCalendar\|Persistent\|Unit=" infra/vps/substrate-anchor.timer; grep -n "Type=\|ExecStart\|Restart" infra/vps/substrate-anchor.service; cat infra/vps/substrate-anchor.service.d/10-environment.conf`. Expect `OnCalendar=hourly`, `Persistent=true`, `Type=oneshot`, `ExecStart` runs `anchor-run.ts`, no `Restart=`, `EnvironmentFile=/etc/substrate/substrate.env`.
3. **Check adopt/send/devnet gates in code (read-only, no writes):** Run `grep -n "checkAdopt\|assertDevnetCluster\|anchorRow\|ALARM\|process.exit" packages/mcp-server/src/anchor.ts packages/mcp-server/src/anchor-run.ts; grep -n "transferMemoArgv\|execFile" packages/ledger/src/solana.ts; grep -n "DEVNET_GENESIS_HASH\|NON_DEVNET_HOST_RE\|getGenesisHash" packages/ledger/src/rpc.ts`. Expect signer/payer/err/v1 checks in `checkAdopt`, devnet gate before adopt and send, keypair-path-only argv via execFile, `anchorRow` cluster devnet, alarm exit 1.
4. **Check verify path + anchors DDL (read-only, no writes):** Run `grep -n "CREATE TABLE.*anchors\|stale_hashes\|insertAnchor\|anchorForPeriod" packages/mcp-server/src/greptime.ts; grep -n "verifyGraph\|checkHour\|VERIFY_PENDING_MS" packages/mcp-server/src/service.ts; grep -n "POST /verify\|/verify" packages/mcp-server/src/server.ts; grep -n "verify\|body.ok ? 0 : 1" packages/cli/src/index.ts`. Expect 11-column DDL incl. `stale_hashes`, `VERIFY_PENDING_MS = 3h`, `POST /verify` -> `verifyGraph`, CLI prints per-hour lines and exits `ok?0:1`.
5. **Run targeted anchor tests (execute-time test):** Run `cd packages/mcp-server && bun test src/anchor.test.ts src/anchor-run.test.ts`. Expect 52 pass, 0 fail (adopt, alarm, send, candidates, exits). Record exact pass/fail counts in VERIFICATION.md; any failure is a finding, not a fix (Mode=refresh).
6. **Run targeted verify-hour tests (execute-time test):** Run `cd packages/mcp-server && bun test src/service.test.ts -t "pending|unverified|unanchored past|mismatch"`. Expect 23 pass, 0 fail. Record exact counts; do NOT run `scripts/greptime-smoke.ts` (rehearsal guard + needs loopback GreptimeDB) — record as SKIP with reason.
7. **Confirm out-of-scope non-runs (check, no execution):** Verify no live devnet send, no production GreptimeDB read, no systemd install is attempted from this checkout. Confirm `scripts/greptime-smoke.ts` beats 2/4/5 (untouched, crash-adopt, append-tamper) still exist via `grep -n "beat\|mismatch\|adopted" scripts/greptime-smoke.ts` read-only; record append-vs-alter wording caveat (tamper proven for append; in-place alteration stays a human item).
8. **Rewrite 28-VERIFICATION.md only (single writer step):** Update frontmatter (`verified` date, HEAD, `status: human_needed`, `score`, `covered_digest`, `behavior_unverified: 2`, human items carry-over: devnet anchor E2E + live table shape + in-place alteration tamper) and body (Goal Achievement table, Artifacts, Links, Spot-Checks with the two targeted runs + two SKIPs, Human Verification Required, Gap Summary). No other file writes in this step.

## Acceptance

- `cd packages/mcp-server && bun test src/anchor.test.ts src/anchor-run.test.ts` → 52 pass, 0 fail (or exact new counts recorded with explanation).
- `cd packages/mcp-server && bun test src/service.test.ts -t "pending|unverified|unanchored past|mismatch"` → 23 pass, 0 fail (or exact new counts recorded).
- `scripts/greptime-smoke.ts` NOT run (SKIP, rehearsal guard/loopback reason recorded); NO live devnet send attempted.
- `28-VERIFICATION.md` frontmatter `status: human_needed` retained with 3 human items carried over (devnet anchor E2E, live 11-column table match incl. `stale_hashes` NULL-on-write, in-place alteration tamper); `score` states 3/4 code-verified; zero product-code diffs (`git status` clean outside `28-VERIFICATION.md` plus allowed stale wording fixes in dir).
- No key material printed; no `ALTER/DROP`/migration; no new AI surface.

## AI-SPEC verdict

N/A — this phase integrates no new AI; it is a deterministic hourly anchor timer plus verify endpoint (no model, prompt, eval, or Agent Card).

## Research note

Re-verification at execute time must confirm on the new HEAD: (a) timer/service literals unchanged, (b) `checkAdopt` signer/payer/err/v1 + root-mismatch alarm exit 1 intact, (c) keypair-path-only solana argv + devnet-only genesis gate intact, (d) 11-column anchors DDL + `POST /verify` → `verifyGraph` → `checkHour` pending(3h)/unverified/mismatch logic intact, (e) the two targeted bun runs still pass, and (f) the three operator-window items still cannot run from this checkout so `human_needed` carries over honestly.

## Patterns note

No new code — closest analog is the prior v1.8 `28-VERIFICATION.md` itself (HEAD `357d6b15` record) plus `scripts/greptime-smoke.ts` six-beat scratch proof pattern (beats 2/4/5) for untouched/crash-adopt/append-tamper evidence.
