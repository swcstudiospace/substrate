# Phase 17: Event vocabulary and audit policy - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Phase 17 (FOUND-02) locked the v1.3 event vocabulary: no new `EVENT_KINDS`,
one added surface `substrate` for host jobs, a typed `EVENT_SOURCES` table +
`docs/event-vocabulary.md`, a phase-close gate, and fail-open/closed audit
policy for the 8 planned v1.3 tools. Code shipped 2026-10-08 (3 plans, proof:
27/27 stored, 0 refusals). Re-verification at HEAD (2026-11-12) holds 10/11
truths; status is `human_needed` with zero code gaps.
</domain>

<decisions>
- Recommend owner ACCEPTS `SURFACES = 42` as the current baseline (v1.2 list + `substrate` + 15 later reviewed swarm surfaces in `REVIEWED_SURFACE_ADDITIONS`); rationale: gate exits 0 and lock test pins 42, phase text literal 27 is superseded by reviewed decision.
- Recommend owner runs the live wire proof once (`rehearsal up`, `smoke:vocabulary`, `rehearsal down`) and records the transcript; rationale: verifier cannot start services, 2026-10-09 transcript predates HEAD.
- Recommend no code changes otherwise: 8-file battery 386 pass, `check:phase-close` exit 0 at HEAD.

### Claude's Discretion
- Exact wording of the SURFACES baseline note in `docs/event-vocabulary.md` if the owner accepts 42.
- Whether the live proof reuses `--name p17` or a fresh rehearsal name.
</decisions>

<code_context>
- `packages/mcp-server/src/types.ts:45-82` — `EVENT_KINDS` 12 (== v1.2 `ab62c91`), `SURFACES` 42 ending `substrate`.
- `packages/mcp-server/src/event-sources.ts` + `event-sources.test.ts` — table, round-trip/drift/coverage tests.
- `packages/mcp-server/src/vocabulary-lock.test.ts`, `scripts/phase-close-check.ts` (`bun run check:phase-close` exit 0), `scripts/vocabulary-smoke.ts` (`smoke:vocabulary`).
- `packages/audit/src/policy.ts` + `policy.test.ts` — 8 planned tools decided (fail-closed: `skills_propose`, `docs_ingest`, `desktop_run`; fail-open: `docs_search`, `issue_get`, `graph_find`, `memory_recall`, `agent_card` REST).
- `docs/event-vocabulary.md:96,189`, `docs/mcp-audit.md:296`, `docs/swarm-correlation.md:184` — mapping markers and audit links.
</code_context>

<specifics>
- Human test 1: live harness proof, expect every `EVENT_SOURCES` row 202, 0 refusals, full readback, clean teardown.
- Human test 2: SURFACES baseline ruling (accept 42 vs enforce literal 27); accept needs no fix, reject needs a fix PR.
- Review warnings WR-01..WR-03 / IN-01..IN-04 remain latent (substrate operator eligibility, silent skills-sync/mirror success, lock-test surface-rule pin); fold into planning only if owner expands scope.
</specifics>

<deferred>
- hermes-engineering-board `hermes-eng-board` surface fix lives in that plugin repo; not this phase.
- Per-action `desktop_run` durability decision belongs to Phase 30.
- No ROADMAP/STATE/REQUIREMENTS edits in this step; orchestrator owns bookkeeping.
</deferred>
