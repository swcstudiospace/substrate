# Phase 31: Lane A runtime: spike, packaging and VM host - Plan

Goal: Re-verify Phase 31 in-repo proofs stay green and carry `human_needed` for operator-gated live gates G1-G4.

Mode: refresh

Scope: Only `.planning/milestones/v1.3-phases/31-lane-a-runtime/31-VERIFICATION.md` plus stale path/wording fixes in `.planning/milestones/v1.3-phases/31-lane-a-runtime/`; NO product code (`packages/host/`, `infra/`, `scripts/`, `docs/` untouched).

Steps:
1. Re-run host unit suite (read-only): `bun test packages/host/` — expect 314 pass / 0 fail across 12 files; record exact counts in VERIFICATION.md.
2. Re-run fake two-VM rehearsal (read-only, no live boot): `bun run smoke:host` — expect 38 checks green (fakes only); confirm two-Graph-ID isolation lines present.
3. Re-run spike regression tests (read-only): `bun test scripts/host-spike.test.ts scripts/host-smoke.test.ts` — expect 18 pass / 0 fail.
4. Re-run spike precondition read (read-only, no live boot): `bun scripts/host-spike.ts --check` — expect exit 0; record kvm/port/disk facts (6420 served, 7411 free, disk above 10 GiB floor, image absent).
5. Confirm staged-not-installed invariant without mutating host (read-only): `read infra/vps/substrate-host.service` (ConditionPathExists, EnvironmentFile, Restart=always, no RIVET_RUN_ENGINE) + `systemctl cat substrate-host` read-only comparison noting September unit untouched; no install/restart/pull/boot.
6. Refresh `31-VERIFICATION.md` only: update verified date, command outputs, SC1/SC2 `human_needed` carry-over (G1-G4 unrun), SC3 `VERIFIED` (disk gate in code + tests); never claim live gates passed.

Acceptance: Steps 1-4 green with exact counts recorded; `bunx tsc --noEmit` clean if run; `31-VERIFICATION.md` status `human_needed` (SC3 VERIFIED, SC1/SC2 human_needed for G1-G4); zero product-code diffs.

AI-SPEC verdict: N/A — Phase 31 ports existing host/VM runtime wiring with no new AI integration.

Research note: Re-verification must confirm disk-gate code path (`ensureImagePulled` -> `checkDiskFloor` before any docker pull), 127.0.0.1:7411 share-mode bind with `RIVET_RUN_ENGINE=1` refusal, staged unit contents, and that G1 (npm ci) / G2 (shared engine) / G3 (no-KVM boot) / G4 (unit install) remain unrun operator gates.

Patterns note: No new code; closest analog is 31-03 fake-based two-VM rehearsal + gated spike runner (exit 3 at operator gates, `--check` step-0 asserts).
