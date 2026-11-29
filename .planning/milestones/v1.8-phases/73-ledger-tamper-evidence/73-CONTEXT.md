# Phase 73: Ledger tamper evidence - Context

Gathered: 2026-11-28
Status: Ready for planning
Classification: verification-refresh (code shipped in PR #201; report stale, no behavior change)

<domain>
Refresh-only. Tamper-evidence (memo v2 `heads_root`, `graph_chain_leaves`, `compareToAnchoredHead`, `verifyGraph` trusted verdict) merged to main as PR #201 (83779a1d). Latest VERIFICATION.md (2026-11-20) is passed 2/2 at 13bdade5. Since then HEAD moved; phase-73 paths are behaviorally unchanged (ledger pkg + anchor.ts + reanchor-plan.ts zero-diff; event.ts only gained additive phase-76 `StoredEvent`; greptime.ts hunks touch no leaves/heads symbols). Live devnet/operator items stay deferred by design (D73-05).
</domain>

<decisions>
- Refresh, don't reimplement: re-run the recorded suites at HEAD and re-anchor refs. Rationale: zero behavioral diff in phase-73 paths since the passed verification.
- Fix stale `covered_files` paths (`.planning/phases/73-…` no longer exists; archive lives at `milestones/v1.8-phases/73-ledger-tamper-evidence/`). Rationale: path-stale entries break the next verifier's file reads.
- Keep the four live-network items operator-gated (devnet v2 send, adoption path, boot DDL, mixed-version verify). Rationale: D73-05 defers them by design; not closable from the repo.
- Leave the older `73-VERIFICATION.md` (human_needed + owner override) as history. Rationale: superseded by the passed VERIFICATION.md; rewriting history hides the override trail.

### Claude's Discretion
- If the refresh run surfaces a real regression in shared files (`service.ts`, `greptime.ts`), escalate to gap-closure instead of forcing a pass.
</decisions>

<code_context>
Reusable: `packages/ledger/src/{memo,heads,merkle}.ts`, `packages/mcp-server/src/{anchor,event,greptime,reanchor-plan}.ts`, tests `{memo,heads,anchor}.test.ts` + `service.test.ts:5261-5355`, docs `greptime-ledger.md:550-556`, `corpus-proofs.md:120`. Patterns: heads keyed by (graph, session); leaves written before the anchors row; `trusted` only against on-chain v2 `heads_root`.
Integration: anchor job → devnet memo; `verifyGraph` → `compareToAnchoredHead` + stored-leaves `heads_root` reproduction.
</code_context>

<specifics>
Refresh steps: `bun test` the ledger + anchor/event/service tamper suites at HEAD; confirm 2/2 criteria still green; rewrite VERIFICATION `covered_files` to the `milestones/v1.8-phases/…` paths and re-anchor `service.ts`/`anchor.ts` line refs; keep status passed with the D73-05 operator deferrals noted.
</specifics>

<deferred>
Live devnet v2 send + read-back; live adoption-path behavior; boot-time leaves DDL decision; mixed v1/v2 verify on a real graph. All operator-gated, none blocking the refresh.
</deferred>
