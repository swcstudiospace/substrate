# Phase 30: desktop_run - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary
Owner-gated live proof only. Code shipped in v1.3 (plans 30-01..30-07, PR #31);
v1.8 re-verification (2026-11-18, HEAD `357d6b15`) confirms 4/5 criteria in
source plus passing targeted tests (115 + 6). Criterion 5 (DESK-05 pixel proof)
is `human_needed`: no code change, only a live operator run remains.
Out of scope: vocabulary/argv/mutex/retention changes, new event kinds,
production allowlist values, image or container changes.
</domain>

<decisions>
## Implementation Decisions (auto-accepted)
- **Run the 30-PROOF.md §2 chain in an operator window:** `rehearsal up --name p30 --surfaces omp,cursor --desktop-surfaces omp` → `smoke:desktop` → `check:phase-close` → `rehearsal down`. Rationale: the only unverified truth needs the live display.
- **Record numbers into 30-PROOF.md, fill NOT-RUN fields in place.** Rationale: proof record is the acceptance artifact, not a code edit.
- **Pass bar is pixels, never titles:** ≥1500 nonce-RGB band pixels in returned block, none in baseline; block=file=event sha256. Rationale: N1 showed titles pass on stale frames.
- **No code change unless the live run fails; any capture fix stays in the 4-action vocabulary.** Rationale: 4/5 verified, don't regress the closed contract.
- **Leave `recruitment-desktop` inspect-only; keep credentials out of output.** Rationale: safety invariant from D30-14/D30-19.

### Claude's Discretion
- Exact run naming and log capture layout for the proof update.
- Whether to re-run the 115+6 targeted tests as a pre-flight before the live chain.
</decisions>

<code_context>
## Existing Code Insights
### Reusable Assets
- `packages/mcp-server/src/desktop/{actions,driver}.ts` — closed vocabulary, fixed `docker exec` argv, mutex, 0600/200-run retention.
- `scripts/desktop-smoke.ts` + `desktop-smoke.test.ts` — marker run, band finder, D30-19 battery.
- `infra/desktop/substrate-desktop.sh` — `up`/`status` lifecycle gates.
### Patterns
- Refusal as MCP `isError` with "nothing was run"; audit holds keys+digest only, never text or PNG bytes.
- One `tool.call` event per executed action under `desktop:<run_id>`.
### Integration Points
- Phase 16 harness (`--desktop-surfaces`, `SUBSTRATE_DESKTOP_DIR`); Phase 17 vocabulary/audit gates; v1.3 `30-PROOF.md` §2 procedure.
</code_context>

<specifics>
## Specific Ideas
- Band marker: nonce-derived RGB, `key ctrl+alt+t` → `type printf` band → `screenshot` → `type exit`; trailing exit avoids leftover terminals.
- Live checks also cover: unlisted-token refusal with no new event, no-token and bare-6081 401s, `recruitment-desktop` inspect identical before/after, `status` loopback/unprivileged/no-socket lines.
</specifics>

<deferred>
## Deferred Ideas
- Production allowlist values and production restart (operator, post-proof).
- OCR-based assertions; REST/CLI door for `desktop_run`; Lane A VM desktop access.
</deferred>
