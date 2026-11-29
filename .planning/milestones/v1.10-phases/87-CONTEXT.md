# Phase 87 CONTEXT — Surface registration and vocabulary gate

Date: 2026-11-29. Milestone v1.10 zcode Integration (planning). Worktree `/root/src/worktrees/as-gsd-v110-87`, branch `gsd/v1-10-87-surface-registration` (from main `bb17b3f3`).

## Goal (ROADMAP.md Phase 87)

`zcode` becomes a first-class substrate surface: the server accepts its token, budgets/admission/RBAC/compat-probe derive from the registry, closed-vocabulary gates stay green. Truthful pre-connector probe (`registry=yes, token=no, mcp=absent`).

## Sources (read, not re-derived)

- `.planning/PROJECT.md` Current Milestone §61–71 + task key §97–111.
- `.planning/research/{ARCHITECTURE,FEATURES,STACK}.md` (HIGH confidence on integration points; zcode config facts from the client's shipped guides, cross-checked live).
- Approved v1.10 roadmap proposal (V110Roadmap, 2026-11-29): phases 87–91, node/step tree, dependency DAG.

## Decisions carried in

- Registry lockstep: `types.ts` SURFACES + `vocabulary-lock.test.ts` + `scripts/phase-close-check.ts` (+test, `REVIEWED_SURFACE_ADDITIONS`/`diffSurfaces`) + `docs/event-vocabulary.md` change in ONE diff.
- `token.ts` needs no change (regex already accepts `zcode`); `config/admission/memory-policy/flag-registry/mcp.ts` derive from SURFACES; `herdr-map.ts` untouched (no zcode id in herdr 0.9.1 — do not invent detection); hooks untouched (phase 89).
- Literal-vs-plugin connector tension is NOT decided here — Phase 88 spike S1 decides. Phase 87 only reports the truthful pre-connector state.
- Local-first proofs only; no live system, no token values anywhere; production deploy operator-gated.

## Work breakdown (matches Linear)

- **87-n1** (SPE-40842; steps SPE-40843–45): SURFACES + lockstep gates green.
- **87-n2** (SPE-40846; steps SPE-40847–48): CLI probe truthful (`PLUGIN_SURFACES`, `PATHS` row, `hook: unknown`).

## Out of scope

Phases 88–91 (separate kickoffs); anything under v1.9 p79–86; any live zcode session, token provisioning, or hook wiring.
