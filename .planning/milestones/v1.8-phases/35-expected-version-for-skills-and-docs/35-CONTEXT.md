# Phase 35: expected_version for skills and docs - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Re-derive the Phase 35 verification at current HEAD (`cafc58e6`). Scope is
`packages/mcp-server` only: confirm the three ROADMAP criteria still hold and
refresh the stale `35-VERIFICATION.md` (written 2026-11-18 against a
non-ancestor commit). No behavior changes, no new API, no migrations.

</domain>

<decisions>
## Implementation Decisions

### Refresh strategy
- **D-01:** Treat v1.8 `35-VERIFICATION.md` (passed, 3/3) as the base; v1.4
  PLAN/SUMMARY remain the canonical design record — rationale: symbols
  (`skillVersionStale`, `staleVersion`, `proposalFailure`) still present at HEAD.
- **D-02:** Re-check only the three success criteria plus the two noted
  inspection-only spots (HTTP 409 mapping, no concurrent-writer test) —
  rationale: later commits touched these files, so evidence must be re-derived.
- **D-03:** Keep the v1.4 GREY_AREA 2 outcome (advisory check at proposal time,
  atomic point is approval) as accepted policy — rationale: v1.8 closed it with
  no human verification required.

### Claude's Discretion
- Whether to fold the v1.4 PLAN/SUMMARY/CONTEXT into the current milestone dir
  or keep referencing them in place.
- Exact spot-check commands (read-only greps vs. running the named unit suites
  in the verify step — this discuss step runs nothing).

</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `memory-write.ts:versionMismatch` — the reference contract (`version.stale`,
  `remedy`, `current_version`, `verified_persisted: false`, 409).
- `skills/request.ts:proposalFailure` — maps `SkillProposalStale` to the 409 body.
- `docs-ingest.ts:firstVersionConflict`/`staleVersion` — whole-call pre-check.

### Established Patterns
- Stale check runs before any write (skills: `beforeWork` before git;
  docs: before first upload); absent field keeps today's behaviour.

### Integration Points
- `server.ts` docs/skills routes and `mcp.ts` tools surface the same failure body.

</code_context>

<specifics>
## Specific Ideas

- Re-derive evidence at HEAD; do not trust line numbers from either VERIFICATION.md.
- Named tests: `docs-ingest.test.ts:575, 613`, `skills-approve.test.ts:739, 772`.

</specifics>

<deferred>
## Deferred Ideas

- None — discussion stayed within phase scope (concurrent-writer coverage was
  already ruled not-a-criterion in v1.8).

</deferred>

---
*Phase: 35-expected-version-for-skills-and-docs*
*Context gathered: 2026-11-28*
