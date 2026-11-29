# Phase 32: Lane A host core - Plan

**Goal:** Confirm code-level truths still hold and record owner-gated live proofs (L1/L2/L3-L4/P1) as human_needed carry-over.

**Mode:** owner-validation

**Scope:** Only `.planning/milestones/v1.8-phases/32-lane-a-host-core/32-VERIFICATION.md` plus stale path/wording fixes inside `.planning/milestones/v1.8-phases/32-lane-a-host-core/`. NO product code changes.

## Steps

1. **Refresh Truth 1 + Truth 3 (seed/options/proxy):** From `packages/host`, run `bun test src/seed.test.ts src/options.test.ts src/substrate-proxy.test.ts --timeout 60000` — expect 48 pass, 0 fail. Re-read `packages/host/src/tasks.ts` `openTask` (~line 765) to confirm claim/heartbeat/release/seed read-back unchanged; record WARNING W2 carry-over if untouched.
2. **Refresh Truth 2 (resume path, carried):** Re-read `packages/host/src/tasks.ts` `resumeInterrupted()` and `packages/host/src/main.ts` boot order; confirm no diff touches the resume path except shared `ensureModelRoute`. Do NOT re-run `scripts/host-restart.test.ts` unless the diff changed (carry forward prior 2-pass result with explicit note).
3. **Check W1/W3 wording (docs-only):** Grep `packages/host/src` for `bearer` outside `substrate.ts`, `main.ts`, types; confirm no new VM bearer path. Verify stale comments still flagged: `packages/host/src/main.ts:7-8` and `infra/vps/substrate-host.service:33-35`. Record as warnings only.
4. **Owner-gated live checklist (human only, never run):** Present L1 (isolated-graph VM run via Phase 16 harness, `docs/runbooks/lane-a-host.md`), L2 (production `substrate-host.service` restart, one `resume:1`, no replay on third boot), L3/L4 (manifest flip dormant:31→live, quota spend), P1 (host relay 127.0.0.1:3001 answers VM `/v1/messages` with `ANTHROPIC_API_KEY=shunt` in VM) as unchecked owner items; set `verification.status: human_needed` while any remains.

## Acceptance

- Named gate `bun test src/seed.test.ts src/options.test.ts src/substrate-proxy.test.ts` passes (48/0) at execute time, or any failure is recorded as a truth regression (not waived).
- `32-VERIFICATION.md` rewritten with honest `status: human_needed` while L1/L2/L3-L4/P1 operator gates remain; W2 warning carried; no code-level truth marked beyond evidence.
- No product code touched.

## AI-SPEC verdict

N/A — no new AI integration in this phase; do not create AI-SPEC.md.

## Research note

Re-verification must confirm: headerless VM substrate entry at `127.0.0.1:7413` via `SUBSTRATE_PROXY_URL`, five-key session env, 7413 exempt on a:loopback only, proxy-off refusal consequence (W1), and W2 latent record defect reachability.

## Patterns note

No new code; closest analog is the prior v1.3 32-01/02/03 plan/verify cycle and the 2026-11-19 re-verification record.
