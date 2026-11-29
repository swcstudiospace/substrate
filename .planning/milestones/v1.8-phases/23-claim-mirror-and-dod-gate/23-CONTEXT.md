# Phase 23: Claim mirror and DoD gate - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>

## Phase Boundary

Linear and Notion show who holds each node as its lease changes; the lease stays
authoritative when a tracker fails; only the hermes-linear-connector DoD gate can
mark an issue Done. Requirements MIRROR-01..08. Code shipped in v1.3 (plans
23-01..06, archived under `.planning/milestones/v1.3-phases/`); re-verified at HEAD
`357d6b15` in v1.8: 4/5 truths hold, MIRROR-08 live proof outstanding.

In scope: one operator-window live run of `docs/runbooks/mirror-proof.md` on SWC-467
(claim → refused second-surface claim → release → complete without dod → complete
with dod, each within 60 s), plus cleanup warning W1 (dead `notion.ts updatePage`).
Out of scope: any change to claim/release/review/done/DoD paths (verified, frozen);
dispatcher work (Phase 24); Lane A reuse (Phases 31-33).

</domain>

<decisions>

## Implementation Decisions

- **Auto-accept: run the archived MIRROR-08 runbook unchanged.** The transition table,
  swarm comment-only exception, fail-open warnings, and gated-complete sequence are all
  VERIFIED at HEAD; re-planning them adds nothing. Only the live proof (criterion 5) is open.
- **Auto-accept: reuse SWC-467 + its Notion row on a fresh graph.** No new Linear issue
  (SWC Free-plan cap); operator confirms issue unarchived and visible to substrate key.
- **Auto-accept: remove dead `notion.ts updatePage`** (W1) and point its tests at
  `writeShaped`, in the same window — additive cleanup, no behavior change.
- **Auto-accept: do not carry the 2026-10-12 live pass forward.** mirror.ts/linear.ts
  changed since (edge relations, MirrorSuccess type); the proof must re-run at current HEAD.

### Claude's Discretion

- Scheduling of the operator window and who holds the production surface tokens.
- Whether the loopback `smoke:mirror` rehearsal re-runs first as a pre-check.

</decisions>

<code_context>

## Existing Code Insights

### Reusable Assets

- `packages/mcp-server/src/mirror.ts` (claim/steal/release/expire/force/review, swarm-only path, never throws).
- `packages/mcp-server/src/dod-gate.ts` (connector POST `{HERMES_LINEAR_URL}/v1/complete-issue`, explicit `completed: true` only).
- `packages/mcp-server/src/linear.ts` (first started/unstarted by type, In Review by name, additive labels) and `notion.ts` (4 writable props, read-then-write on `NOTION_TASK_GRAPH_DS`).
- `service.ts` (`runMirror`, `emitMirrorFailures`, `gatedComplete`, `findNode`, `getIssue`), `mcp.ts` (`graph_find`, `issue_get`), `index.ts:165` startup log.
- Runbook `docs/runbooks/mirror-proof.md`; tests `mirror/dod-gate/linear/notion.test.ts` (84 pass) + service D23 slice (42 pass).

### Integration Points

- Only production Linear (SWC-467), its Notion Agent Task Graph row, and the connector on `:8792` are touched — operator window required.
- No other phase edits these paths; Phase 24 consumes `graph_find`/`issue_get` read-only.

</code_context>

<specifics>

## Specific Ideas

- Prior live pass (v1.3-MILESTONE-AUDIT.md, 2026-10-12) timings 3.7/0.4/24.4/4.9/8.3 s —
  reference only, not evidence at HEAD.
- Each live step must show zero `lease_id` in any tracker field and complete within 60 s.

</specifics>

<deferred>

## Deferred Ideas

- Periodic reaper unit, REST twin for `issue_get`, Linear rate-limit back-off, second
  Linear key (SWC+SPE), sub-issue mirroring (MIRROR-09, v2) — all pre-existing, unchanged.

</deferred>
