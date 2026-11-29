# Phase 16: Production parity and rehearsal harness - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
Re-verify a shipped v1.3 phase under the v1.8 autonomous rerun. Code is done and
targeted tests pass (187 pass, 16-VERIFICATION.md 2026-11-18, status human_needed,
2/4 criteria verified). Remaining work is two live-operator facts: read-only
`bun run parity:check` on the host, and confirmation the stray `:7410` holder was
retired after 2026-10-10 (v1.3-CLOSEOUT notes the parity restart is unverified).
No code changes are in scope unless the check fails.
</domain>

<decisions>
- Treat criteria 1, 2, and the runbook half of 4 as closed on the recorded evidence (rehearsal.ts smoke, 2026-10-08 proof tag rh-p16-proof-mv00v314, runbook rollback section). Rationale: re-running live stacks is out of scope for a verifier.
- Plan only the operator window: read-only parity reading plus window record (date, actor, retired PID). Rationale: criteria 3 and 4-reproduction are live-host facts agents cannot produce.
- If the parity reading fails, file a defect against infra/vps unit files rather than editing production. Rationale: agents never touch the live host.

### Claude's Discretion
- Reuse the existing check command verbatim (`bun run parity:check`, exit 0/1/2); do not invent a new harness.
- Record only PIDs, states, and commits beside the runbook; no tokens or secrets.
</decisions>

<code_context>
- `scripts/rehearsal.ts` — harness CLI (`up|down|status|smoke|pause|unpause`); scratch port 17410; refuses prod ports 7410/7411/6420; smoke does brief → emit → claim.
- `packages/mcp-server/src/rehearsal-env.ts` — `buildRehearsalEnv`, `assertLoopback`, env allowlist, leak sentinel test.
- `scripts/parity-check.ts` — read-only check (systemctl/ss/proc//healthz); `bun run parity:check`.
- `docs/runbooks/production-parity.md` — check, evidence, harness proof, install, rollback (line 211).
- `infra/vps/substrate-mcp.service` (+ drop-ins `20-watchdog.conf`) — unit owning :7410.
</code_context>

<specifics>
- Success = exit-0 parity reading (unit active, NRestarts stable, MainPID owns 127.0.0.1:7410 in system.slice, /healthz 200, "from main" passes) + operator window record. Then status human_verified.
- Prior records: v1.3 `16-VERIFICATION.md` (2026-10-10, PASS at HEAD 589a27c) and v1.8 `16-VERIFICATION.md` (2026-11-18, human_needed at 357d6b15).
</specifics>

<deferred>
- Live `up` → smoke → `down` re-execution; live `parity:check` — both need the operator's approved window.
- D-D3 follow-ups (restore drill, old-path retirement) belong to their owning phases, not this one.
</deferred>
