# Phase 37: LANEB - Context

Gathered: 2026-11-28
Status: Ready for planning (owner-gated: code merged in PR #89; only live-host checks remain)

<domain>
Lane B collector-side graph attribution. Worktree path
`/var/lib/substrate/worktrees/<graph_id>` names the graph via pure string
helper `graphIdForWorktree`; herdr session/note/end events and Muse `/brief`
bodies carry `graph_id` so the server's existing per-graph brief/evidence keys
work without agents passing ids. No server change. Requirement A-D1.
</domain>

<decisions>
- Treat roadmap SC1 as owner-gated live verification only: collector truths 1-6 already verified in code and tests; the 2 remaining checks need an operator deploy to a Lane B host. (No unshipped code to re-plan.)
- Record the multi-root drift as informational: `worktree-graph.ts` now reads `SUBSTRATE_WORKTREE_ROOTS` (later commit `8f1ce16c`, FLEET-01..05); it does not change must-haves and needs no rework. (Avoids re-litigating shipped behavior.)
- Note the path-stale roadmap pointer (`phases/37-laneb-graph-attribution/VERIFICATION.md` vs actual `milestones/v1.3.x-phases/37-laneb-graph-attribution/`); planning should use the real dir. (Prevents planning against a dead path.)

### Claude's Discretion
- Left SUMMARY.md GREY_AREA 4 ("no environment knob") stale rather than rewriting history; the VERIFICATION.md Info note already documents the drift.
- Did not re-run any test suite per read-only discuss rules; relied on the 2026-11-12 verifier record (collectors 294 pass, spot-check 46 pass).
</decisions>

<code_context>
- Reusable: `packages/collectors/src/worktree-graph.ts` (`WORKTREE_ROOT`, `graphIdForWorktree`, `worktreeRoots` + `SUBSTRATE_WORKTREE_ROOTS`); `herdr-state.ts` (`graphOfPane`, `graphOf` reconciler option, `HerdrPaneRecord.graph_id`, `graph_changed` boundary); `herdr-map.ts` (`transitionToEvent` copies `graph_id`); `muse.ts` (`fetchBrief(..., graphId)`, `pass` infers via `graphIdForWorktree`).
- Patterns: pure string graph check on every snapshot, Git attribution (`attributePane`: repo+branch) only on transitions; one session one graph (boundary ends session, never retags).
- Integration points: server `/brief` (`brief.ts:249`) and `/events` (`server.ts:1249,1266`) key on `graph_id`, unchanged; deploy target is a Lane B host running these collectors where dispatcher worktrees exist.
</code_context>

<specifics>
- Depends on C-T3 (dispatcher worktrees `substrate/<graph_id>`); requirement A-D1 only.
- VERIFICATION.md status `human_needed`, score 6/8: truths 1-6 verified (code+tests, HEAD af4c4278); truths 7-8 uncertain pending live runs.
- No TBD/FIXME/placeholders in phase sources; no `*-SECURITY.md` gate applies.
</specifics>

<deferred>
- Live check 1 (operator): redeploy collectors to a Lane B host, run a herdr pane inside a graph worktree, confirm `session.start` carries `graph_id` and the graph's `/brief` + `/events` appear.
- Live check 2 (operator): on a real worktree host, capture `pass()` `/brief` body inside vs outside a worktree (graph present vs absent).
- Optional doc touch-up: refresh SUMMARY.md GREY_AREA 4 for the multi-root behavior; fix the stale roadmap VERIFICATION.md path.
</deferred>
