# Phase 27: Ledger primitives and ingest order - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
Re-verify a shipped v1.3 phase under the v1.8 autonomous rerun (PR #29,
2026-10-10; ANCHOR-01/02; depends on Phase 18). Code is done: the latest
v1.8 VERIFICATION.md (2026-11-19, HEAD `ffacc938`) records 4/4 truths
verified static-only with no test suites run. The prior v1.3 record
(2026-11-12, `human_needed`, 16/18) carries operator-gated facts only:
production table shapes, scratch-Greptime smoke, devnet memo send.
Proof is isolated (unit tests + scratch GreptimeDB, no live system).
No code changes are in scope unless the re-run fails.
</domain>

<decisions>
- Treat the v1.8 VERIFICATION.md (passed, static-only) as the current record; v1.3 `human_needed` items are operator-window carry-over, not new work. Rationale: code paths were confirmed unchanged since the prior passing record.
- Plan only a verification refresh: re-run the recorded unit scopes (ledger 87/155, store-lock, hourDigest, ingest) plus a static diff check that ingest/digest paths are unchanged since `ffacc938`. Rationale: read-only discuss ships no code.
- Keep the phase-27 invariants closed (append-only `event_ingest`, no backfill, no `anchors` reads/writes in this phase; `anchors` writes belong to Phase 28). Rationale: already verified at merge; drift since is other phases' scope.
- If the operator defers the scratch/production window again, record it as `human_needed` carry-over rather than reopening code plans. Rationale: agents cannot produce live-host facts.

### Claude's Discretion
- Reuse the recorded test filters verbatim (`-t ingest`, `-t hourDigest`); do not invent a new harness or re-run the Docker scratch smoke from this checkout.
- If a unit re-run fails, file a defect against the ledger/greptime paths rather than redesigning ingest order.
</decisions>

<code_context>
- `packages/ledger/src/{merkle,memo,period,rpc,solana,index}.ts` — pure primitives (`merkleRootHex` RFC 6962, `formatMemo`/`parseMemo`, hour math, devnet guards).
- `packages/mcp-server/src/greptime.ts` — `recordIngest` after event row, append-mode `event_ingest` DDL, `hourLeaves` membership/order, `INGEST_LAG_MS = 300_000`.
- `packages/mcp-server/src/service.ts` — `hourDigest` over `hourLeaves`, `hourDigestOrFault`, `IngestNotRecorded` maps to `stored: true` + warning.
- `packages/mcp-server/src/store-lock.test.ts` — literal-token guard over the tracked tree (fix `136c599d` in history).
- `scripts/greptime-smoke.ts` + `docs/greptime-ledger.md` — scratch proof record (v0.14.4, 28/28) and schema docs incl. the v1.1.4 gap.
</code_context>

<specifics>
- Success = recorded unit scopes green at current HEAD + guard-pattern replica clean + ingest/digest paths unchanged since `ffacc938`. Then status verified (or `human_needed` only for the operator window).
- Prior records: v1.3 `27-VERIFICATION.md` (2026-11-12, human_needed 16/18) and v1.8 `27-VERIFICATION.md` (2026-11-19, passed 4/4 static-only).
</specifics>

<deferred>
- Live scratch smoke re-run (`rehearsal up`, `smoke:greptime`), production `SHOW CREATE TABLE`/`DESCRIBE` + `hourDigest` reads, devnet memo send — operator windows only (memo send is Phase 28 scope).
- No new event kinds/surfaces, no redaction changes, no `anchors` reads/writes in this phase.
</deferred>
