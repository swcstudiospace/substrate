# Phase 21: skills_propose - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Verification refresh only. Phase 21 shipped (SKILL-01): any token-authenticated
surface can propose a skill via `skills_propose` (MCP), `POST /skills/propose`,
or `substrate skills propose`, opening branch `skill/<surface>/<name>-<ts>-<hex>`
with a PR through `gh`. Secrets, malformed input, duplicates, and anonymous
calls are refused. VERIFICATION.md records 24/24 truths passing with re-verifications
(2026-10-10 at `e2ad4dc`, close-out sweep 2026-10-11 at `ed696ef`); no gaps remain.
SECURITY.md re-verified 2026-11-12: 19 CLOSED, 1 OPEN low (T-21-SC, non-blocking).

**Why stale:** `covered_files` in VERIFICATION.md point at
`.planning/phases/21-skills-propose/`, which no longer exists (canonical dir is
`.planning/milestones/v1.3-phases/21-skills-propose/`), and later phases layered
additive registrations onto shared files (`mcp.ts`, `observe.ts`, `server.ts`,
`service.ts`). Phase-21-owned sources are byte-identical per the sweep.
</domain>

<decisions>
## Recommendations (auto-accepted)

- **Refresh the verification fingerprint only:** re-run the gate table at current
  HEAD and rewrite stale `covered_files` paths to the canonical milestone dir.
  Rationale: no code delta in phase-owned sources, so no replanning is warranted.
- **Leave the live-PR proof deferred to Phase 22:** a real PR on
  `swcstudiospace/agent-skills` needs the owner's credential and approval.
  Rationale: explicitly out of this phase's isolated-proof contract.
- **Leave T-21-SC (low) for owner accept:** suffix-based `originMatches` is
  backstopped by the config `file://` rule. Rationale: below the `high` block
  threshold; reviewers preserved it as INFO/non-blocking.

### Claude's Discretion

- Whether to fold the WR-01 audit fix narrative (non-object bodies now audited
  shape-only) into the refreshed report body or keep it as a cited addendum.
- Whether the refreshed digest uses the v3 scheme or the current repo standard.
</decisions>

<code_context>
## Reusable Assets / Integration Points

- Engine: `packages/mcp-server/src/skills/propose.ts` (single git/gh path via
  `Substrate.proposeSkill`); validation `frontmatter.ts`, `request.ts`.
- Doors: `server.ts` (route, fail-closed audit), `mcp.ts` + `observe.ts`
  (registration), `packages/cli/src/skills.ts` (CLI).
- Guards: Phase 18 redactor (`scanSkillFiles`), Phase 17 events/policy rows.
- Proof harness: `rehearsal-skills.ts`, `rehearsal-fake-gh.ts`,
  `scripts/skills-propose-smoke.ts` (47/47 isolated).
- Docs: `docs/skills-propose.md` + pointers in `rehearsal.md`, `mcp-audit.md`,
  `event-vocabulary.md`.
</code_context>

<specifics>
## Specifics

- Scope is the verification report + digest only; no source, test, doc, or
  phase-plan edits. Success = refreshed VERIFICATION.md with all gates green
  (known F-01 excluded as before) and corrected paths.
- Do not open a real PR, touch production tokens, or remove
  `/var/lib/substrate/skills/propose.key` (Phase 22 cutover owns both).
</specifics>

<deferred>
## Deferred

- Live proof: first real PR on `agent-skills` merged by the owner (Phase 22 SC).
- Owner decision on T-21-SC accept (`originMatches` suffix semantics).
- Any hardening beyond the preserved IN-01 note needs a parent decision.
</deferred>
