# Phase 38: MIRROR - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Verification-refresh only. Phase 38 code shipped (PR #90, commits d1aad36/d01252a/3aea2d0); SUMMARY + VERIFICATION report 2/2 criteria verified in-repo. Only stale part is paths: ROADMAP cites `phases/38-mirror/VERIFICATION.md`, actual dir is `.planning/milestones/v1.3.x-phases/38-mirror/`; `init.phase-op` expects `.planning/phases/38-mirror` (absent). No new behavior; live Linear write + live artifact remain operator-gated.
</domain>

<decisions>
- Refresh VERIFICATION paths/covered_digest at HEAD, keep `human_needed` (live checks operator-gated) — code is shipped, only the report location is stale.
- Do not re-run live Linear `blocks` write or live node-artifact server run — external writes need operator approval (CONTEXT G2).
- Leave G3 (racy duplicate relation) and G4 (removed edges keep relations) as recorded gaps — out of scope per decision 7.
### Claude's Discretion
- Prefer `38-CONTEXT.md` canonical name alongside legacy `CONTEXT.md`; update ROADMAP path pointer only, no code edits.
- If HEAD digest differs from `v3:sha256:85e10…`, note drift and re-verify named suites; else path-only refresh.
</decisions>

<code_context>
- Reusable: `packages/mcp-server/src/mirror.ts:relateEdges` (per-edge try/catch, never throws), `linear.ts:issueRelations/createIssueRelation`, `node-artifact.ts:nodeArtifact` (pure) + `service.ts:nodeArtifactOf`, `server.ts:POST /evidence?node_id`.
- Patterns: graph-scoped sessions (`relation:<g>:<blocker>:<waiter>:<kind>`, `mirror:<g>:<node>`, `dod:<g>:<node>`); `existing` skips write; relation outcomes `action:mirror/op:relate/status:ok|failed`.
- Integration: `service.ts:mirrorEdges → mirror.relateEdges`; `event-sources.ts` catalog (`mirror.ok/relation.ok/failed`, `dod.approved`); `docs/coordination.md` + `docs/event-vocabulary.md`.
</code_context>

<specifics>
- Goal: edges (`requires`/`blocks`/`gated_by`) → Linear `blocks` relations; per-node artifact claim → Linear → Notion → DoD.
- Inputs: `.planning/milestones/v1.3.x-phases/38-mirror/{SUMMARY,VERIFICATION,PLAN}.md`; ROADMAP Phase 38 section.
- Output: path-corrected VERIFICATION re-run at HEAD; ROADMAP pointer fixed; `human_needed` retained with 2 live checks listed.
</specifics>

<deferred>
- Live Linear `blocks` relation write (operator approval).
- Live `POST /evidence` node-artifact run (running server + tracker + DoD connector).
- G3 duplicate-race close; G4 relation-deletion policy; holder-session `mirror.failed` notice move.
</deferred>
