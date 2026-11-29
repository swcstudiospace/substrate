# Phase 42: SKILL-CARD - Context

Gathered: 2026-11-28
Status: Ready for planning (owner-gated; no replan — in-repo criteria verified)

<domain>
Skills list + approve/decline audit (F-D3) and agent-skills re-ingest on
fast-forward with docs_search serving the new version (F-D4).
VERIFICATION.md (2026-11-12): human_needed, 2/2 truths verified in-repo;
only the live fast-forward proof is operator-gated and not run.
</domain>

<decisions>
- Keep SUBSTRATE_AGENT_SKILLS_ROOT absolute-only; relative/unset stays a no-op — avoids silent wrong-checkout ingests.
- Keep per-dataset ingest roots (agent-substrate unchanged; agent-skills uses its checkout) — global-roots check would refuse skill pages.
- Keep fail-closed refresh (commit-mismatch / checkout-unreadable, no version recorded) — prevents misattributed versions.
- Keep preflight-then-batch ingest (5 MB cap, one call per batch) — a refusal leaves the plane untouched.
- Keep F-D3 as existing-code citation (skills_list / skills_approve + audit events) — no behavior change needed.
- Live fast-forward proof stays operator-gated (dataset keys + host unit) — not runnable in-repo.

### Claude's Discretion
- Prefer documenting dirty-tree and partial-batch known gaps over fixing them here — delete-path rollback is new scope.
- Prefer citing the fake-plane in-repo proof for F-D4 — live proof belongs to the operator checklist, not this phase.
</decisions>

<code_context>
- Reusable: config.ts agentSkillsRootFromEnv; server.ts merge-trigger + localIngestSource; docs-ingest.ts readSkillsCheckoutPages + preflight/batch; service.ts commit checks; degradedDatasets pinned fallback.
- Patterns: per-dataset { baseDir, roots } map; version recorded only after all batches; retention 5; job marked stored on partial failure.
- Integration: projector skills-sync posts /docs/merge-trigger after fast-forward; docs_search reads recorded agent-skills version.
</code_context>

<specifics>
- Skill = <name>/SKILL.md (regular file, name-checked) + <name>/references/; dots/links/no-SKILL.md skipped.
- Unreadable references/ fails refresh; pinned version keeps serving with age.
- Tests: server.test.ts agent-skills (4), docs-search.test.ts refresh (1), docs-ingest/config/skills-approve suites.
</specifics>

<deferred>
- Live fast-forward proof (install skills-sync unit, set root, fast-forward, docs_search new term).
- Creating agent-skills dataset + keys; dirty-tree refusal; batch-rollback delete path.
</deferred>
