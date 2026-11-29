# Phase 90 PLAN — bounded proof (recon verdict: no live session possible)

Context: `90-CONTEXT.md`. Recon verdict (P90Recon): BOUNDED PROOF. Two missing host assets, both operator-pending: (1) Docker image `greptime/greptimedb:v0.14.4` absent → twin refuses exit 2 before creating anything (override env exists but deviates pinned proof — operator call, not taken); (2) bundled `provider/zcode-builtin.json` absent → headless/app-server abort pre-session (forging it = fabrication; live provider config forbidden). Live token + real HOME additionally operator-supplied.

## Bounded unit (single, test-only expected)

- Target: repo root `/root/src/worktrees/as-gsd-v110-90`. Read-only first: map existing coverage of the install path — `packages/projector/src/zcode.test.ts` (merge/0600/refusals/round-trip), `hook-config` goldens (89), probe-semantics tests (88 n3), rehearsal-env zcode test (88 n4).
- Add ONLY genuinely missing tests: the combination not yet pinned (merged user-scope config + printed hook block co-installed in one scratch HOME; probe reports `mcp=present` on that prepared fixture). If all covered, change nothing and report the covering test names.
- Record as code comments or test names (not new docs): the two operator-pending gates with exact remediation (image name/variant flag; provider asset restore via host reinstall).
- ABSOLUTE RULES: no twin start attempts, no `/etc` reads/writes, no live token paths, no fixture tokens beyond obvious fakes, no repo writes outside co-located tests, no new files unless the combination test fits no existing suite (justify in output).

## Explicitly NOT attempted (recorded, not deferred silently)

- Live zcode session (blocked: provider asset). Protocol handshake against scratch twin (blocked: twin gate). Live host install (operator step per ADR 0007). These become Phase 90's operator-pending items, re-runnable when the host is repaired.

Verify: `bun test` on touched suites only. No commits. No merges. No lint/format runs.
