# Phase 90 VERIFICATION — E2E verification: PARTIAL (live twin leg proven; agent leg operator-pending)

Date: 2026-11-29. Branch `gsd/v1-10-90-e2e` (stacked on 89), commit `344b7d78` (1 file, +22). Worktree `/root/src/worktrees/as-gsd-v110-90`.

## What was proven live (owner image override v1.1.4, deviation recorded)

Twin `p90e2e-z` (port 17410, surfaces claude-code+zcode) up cleanly; teardown clean (containers + run dir removed; only the standard harness lock dir persists).

- **n1 scratch twin + attribution**: `/healthz` 200 writable; brief 200; `memory_write` echoed `writer:zcode`, `verified_persisted`; docs/planning served with honest degraded/disabled reasons; emit stored with `surface:zcode` hash-chained rows; wrong/missing token 401; claude-code bearer + spoofed `surface:zcode` still attributed `writer:claude-code`. Bucket-stepping behavior-evidenced (no public counter endpoint; cache plane off on twin).
- **n2 hook leg**: `turn` created attributed checkpoint on the twin (exit 0, ledger recorded); `baseline` skip-by-policy exercised; `context` fail-open on 503 (JSON envelope and `</dev/null` identical).
- **Install path** (bounded proof): projector merge + hook printout verified under scratch HOME; combination pinned as test (`co-installed hook block... reads present`, plugins.test.ts 12/12).

## What is NOT proven (operator-pending, re-runnable)

1. Live zcode agent session (blocked: bundled `provider/zcode-builtin.json` absent; forging = fabrication; live provider config never touched).
2. Pinned-image twin rerun (remove the v1.1.4 override).
3. Protocol negotiation beyond the MCP handshake.

## Verification

- `tsc --noEmit`: clean. Touched suites green (plugins 12/12 incl. combination test).
- No repo changes from the live leg (worktree clean after proofs); twin-dependent tests deliberately not added.
- Evidence comments on SPE-40865 and SPE-40869.

## Residual risk accepted

The S1/S2 static halves stand with the live session as their backstop; the backstop is still open until the host is repaired.
