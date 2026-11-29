# Phase 90 SUMMARY — BOUNDED proof (live legs operator-pending)

Branch `gsd/v1-10-90-e2e` (worktree `/root/src/worktrees/as-gsd-v110-90`, stacked on 89 branch). Commit `344b7d7` (1 file, +22). See `90-CONTEXT.md`, `90-PLAN.md`, recon delivery (P90Recon).

## Verdict: BOUNDED — no live zcode session can run on this box

Two missing host assets, both operator-pending, both verified not workaround-able without fabrication or proof-deviation:

1. **Twin gate**: `rehearsal up` refuses exit 2 — Docker image `greptime/greptimedb:v0.14.4` absent (v1.1.4 present but harness flags unproven + would deviate the pinned proof; `SUBSTRATE_REHEARSAL_GREPTIME_IMAGE` override is an operator call). Also: the twin never runs from the production checkout (`UNIT_WORKING_DIRECTORY` guard).
2. **Session gate**: headless `zcode -p` / `app-server` abort in agent bootstrap (missing bundled `provider/zcode-builtin.json`, entrypoint-relative, HOME-independent). Forging it fabricates packaging internals; live provider config never touched. Plus live token + real HOME are operator-supplied.

## What was proven (honest maximum)

- **Connector-install-only**: projector merge + hook-config printout verified under scratch HOME (recon Q3, fixture token): 0600, strict keys, unknown keys preserved, idempotent, refusals, `--remove` scoped, `--print-desired` matches docs block.
- **Combination pinned as test** (this commit): co-installed `mcp.servers.substrate-mcp` + `hooks` block in one file → probe reads `mcp=present`, both keys survive, no secret in output. `plugins.test.ts` 12/12.
- Static halves stand (S1 expansion, S2 envelope) with Phase 90 live session recorded as their backstop — still open.

## Explicitly NOT proven (operator-pending, re-runnable)

- Live session attribution/ledger/admission/probe-post-install (needs twin + session + token + HOME).
- Protocol handshake against scratch twin (needs twin).
- Live host install (ADR 0007 operator step).

## Verification

- `tsc --noEmit`: clean. Touched suites green. No production paths touched, no live tokens, no /etc reads/writes, nothing under /root/.zcode written.

## Tracking

Linear 90-n1 SPE-40865, 90-n2 SPE-40869 (verdict comments to be posted). Notion mirror rows present. Next: operator decision — repair host assets and rerun live legs, or accept bounded proof and close v1.10 with Phase 91 recording the carry-over.

## Live twin leg (owner image override v1.1.4, deviation recorded)

Unit P90Live, `rehearsal up --name p90e2e-z --port 17410 --surfaces claude-code,zcode`: twin up, all assertions executed against it, teardown clean (containers + run dir removed; only the harness lock dir persists, consistent with other names).

- Healthz/brief/MCP attribution: 200s; `memory_write` echoed `writer:zcode`; docs/planning served with honest degraded/disabled reasons (auth passed).
- Ledger/admission: emit stored; rows `surface:zcode`, hash-chained; wrong/missing token 401; claude-code bearer with spoofed `surface:zcode` still attributed `writer:claude-code` (bearer decides; spoof fails). Bucket-stepping evidenced by admitted-per-surface behavior + code (no public counter endpoint; cache plane off on twin).
- Hook leg against twin: `turn` created attributed checkpoint (exit 0, ledger recorded); `baseline` skip-by-policy; `context` fail-open on 503 (identical with JSON envelope and `</dev/null`).
- No repo changes (worktree clean after proofs); no co-located tests added (twin-dependent tests don't belong in repo).

Still open: live zcode agent session (provider asset), pinned-image twin rerun (remove override), protocol negotiation beyond MCP handshake. Re-run the live legs when the host is repaired.
