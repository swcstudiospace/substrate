# Phase 28: Hourly anchor job and verify - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Each closed hour is anchored exactly once on Solana devnet; anyone can verify a graph's events against those anchors (ANCHOR-03..06, depends on Phase 27).
1. Hourly timer (`OnCalendar=hourly`, `Persistent=true`) anchors the previous hour idempotently: re-run adopts an existing signer-checked memo; root mismatch alarms and exits 1.
2. Anchor sent via solana CLI (keypair path only, devnet only), writes an `anchors` row (canonical 11-column DDL incl. `stale_hashes`); DDL matches production.
3. `substrate verify <graph>` and `POST /verify` check the chain and per-hour recomputed-root vs memo read back by `tx_sig`; `pending` up to 3 h after close, `unverified` when devnet unreadable.
4. Live proof: closed hour anchored with memo root == recomputed root; tamper makes verify exit 1 naming the hour; untouched graph verifies; re-run adopts.
Out of scope: mainnet/paid RPC, event content on chain (roots only), anchors in evidence bundle, ALTER/DROP of tables, new event kinds/surfaces, redaction changes.
</domain>

<decisions>
## Auto-accepted recommendations
- Treat v1.8 VERIFICATION.md (`human_needed`, 3/4 code-verified at HEAD `357d6b15`) as the current record; v1.3 record is context only, not evidence.
- No code changes: criteria 1-3 hold in code plus targeted tests (anchor 52 pass, verify-hour 23 pass); only human steps remain.
- Tamper wording stays "altering one event" but accept append-proof as partial; in-place alteration run is a human item, not new work.
- Keep `stale_hashes` NULL-on-write column; live table match is confirmed by operator inspection, not migration.

### Claude's Discretion
- If the operator defers the devnet window again, record it as `human_needed` carry-over rather than reopening code plans.
</decisions>

<code_context>
## Reusable assets / patterns / integration points
- `packages/mcp-server/src/anchor.ts` (`checkAdopt` signer/payer/err/v1 checks, `assertDevnetCluster`, `anchorRow` cluster devnet, alarm exit 1) + `anchor-run.ts` (`process.exit(result.code)`).
- `packages/ledger/src/solana.ts` (`transferMemoArgv`, execFile, keypair-path-only) + `rpc.ts` (`getGenesisHash`, NON_DEVNET_HOST_RE, DEVNET_GENESIS_HASH).
- `packages/mcp-server/src/greptime.ts` (anchors DDL, `insertAnchor`, `anchorForPeriod`) + `service.ts` (`verifyGraph`, `checkHour`, `VERIFY_PENDING_MS = 3h`) + `server.ts` (`POST /verify` L1615) + `packages/cli/src/index.ts` (verify prints hours, exit `ok?0:1`).
- `infra/vps/substrate-anchor.{timer,service}` + `service.d/10-environment.conf` (oneshot, hourly, Persistent, substrate.env).
- `scripts/greptime-smoke.ts` six-beat scratch proof (beats 2/4/5 cover untouched, crash-adopt, append-tamper).
</code_context>

<specifics>
## Human verification steps (operator window only, never print key values)
1. Devnet anchor E2E: fund key, enable timer, emit proof graph, close hour, run job then re-run; expect one row/hour, memo root == recomputed root, re-run prints `adopted`, verify reports `anchored`.
2. Live table shape: production `anchors` columns match `CREATE TABLE` in `greptime.ts`; no period-shape startup warning.
3. In-place tamper: alter one stored event hash/payload on scratch ledger; expect `verify` exit 1 naming that hour.
</specifics>

<deferred>
## Deferred / not doing
- No re-run of smoke harness or unit tests in this step (read-only discuss); verification runs belong to plan execution.
- No live devnet send, no production GreptimeDB observation, no systemd install from this checkout.
- No Phase 29 teachable anchoring/Agent Cards; no D27-09 repair sweep.
</deferred>
