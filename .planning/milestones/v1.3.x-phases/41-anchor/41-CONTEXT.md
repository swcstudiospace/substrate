# Phase 41: ANCHOR - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Hourly Solana-devnet anchors and teachable moments surfaced in the evidence bundle (`substrate evidence`). Anchor job (`anchor.ts`, `anchor-run.ts`, `greptime.ts insertAnchor`) exists but live send never ran; bundle work (E-D1/E-D2) is shipped in-repo with fake-RPC tests. Remaining proof is live devnet + host timer, both operator-gated.
</domain>

<decisions>
- Accept in-repo implementation as done: `anchors` + `teachables` on `EvidenceBundle`, explorer URL built locally, fail-closed `unverified` handling, HTML rendering, CLI exit 1 — all verified 2/2 with passing tests (VERIFICATION.md 2026-11-12).
- Accept D41-5 fail-closed semantics unchanged: `pending` inside 3h verify window does not fail; older unanchored hours are `unverified` and fail the bundle until the timer runs.
- Accept no memo/DDL/signer changes; live leg (agent-cards.md G1–G3) stays operator-owned.
- Recommendation: close the code portion; track only the live devnet proof + timer install as the human gate.

### Claude's Discretion
- Do not re-run test suites or typecheck during planning; prior spot-checks (39 + 9 + 123 pass) stand.
- Do not touch memo format or anchor DDL while closing this phase.
- Treat fail-closed exit-1 before timer install as expected, not a defect.
</decisions>

<code_context>
- Reusable: `packages/evidence/src/explorer.ts` devnetExplorerTxUrl (pure builder); `packages/evidence/src/report.ts` anchors/teachables types; `packages/mcp-server/src/observe.ts` anchorEvidenceOf/teachableEvidenceOf; `service.ts` graphTeachables + tamper recompute.
- Patterns: fake-RPC anchor tests (`evidence-anchor.test.ts`); verify-via-`verifyGraph(anchors:true)` with injected RPC.
- Integration: `POST /evidence` → `buildGraphEvidence` → verify hours + teachables; CLI `substrate evidence` exits 1 on `unverified`; HTML renderer anchor/teachable rows with unavailable-state fallback.
</code_context>

<specifics>
- Path-stale: roadmap points at `phases/41-anchor/`; real dir is `.planning/milestones/v1.3.x-phases/41-anchor/`. Update roadmap link on close.
- Success criteria: (1) tx sig + explorer link per hour in bundle; (2) teachables with graph id + content digest (area E). Both met in-repo; live proof pending.
- Human gate: funded devnet key (SOLANA_ANCHOR_KEYPAIR/PUBKEY), live send, hourly timer install, then `substrate evidence` shows anchored hour + anchored:true teachable, exit 0.
</specifics>

<deferred>
- Live devnet anchor proof (G1–G3) — owner-gated, needs operator key + timer.
- Confirm fail-closed exit-1 state pre-timer is understood as by-design.
- Docs: roadmap path fix; agent-cards.md unchanged.
</deferred>
