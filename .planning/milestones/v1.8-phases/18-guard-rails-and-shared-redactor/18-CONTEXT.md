# Phase 18: Guard rails and shared redactor - Context

**Gathered:** 2026-11-28
**Status:** Ready for planning

<domain>
## Phase Boundary

Verification-refresh of shipped v1.3 work (re-verified 2026-11-18: 2/2 passed,
no gaps). No new code: confirm `redact.ts` still carries the D-04 rule set with
the `COUNTER_KEY` exemption, the skill pass still lives in the same module, and
`redact-lock.test.ts` still fails any second redactor. Refresh stale refs only.
</domain>

<decisions>
## Implementation Decisions

- **D-01:** Re-verify, don't rebuild; refresh stale refs (v1.3 paths, `357d6b15` pin) — rationale: 2/2 already pass, zero gaps.
- **D-02:** Keep counter exemption pinned by tests, no redesign — rationale: `input_tokens`-style counts must survive.
- **D-03:** Keep single-module lock, no consumer changes — rationale: Phases 19/21/25/28 inherit as-is.

### Claude's Discretion
- Exact wording of the refreshed verification report; which archived v1.3
  artifacts to cite vs. re-quote.
</decisions>

<code_context>
## Existing Code Insights

### Reusable Assets
- `packages/mcp-server/src/redact.ts` (~828 lines): `RULES` table,
  `REDACTION_RULES`, `COUNTER_KEY`/`isCount`, `redactSkillContent` (L706),
  `scanSkillFiles` (L813) — the module under refresh.
- `packages/mcp-server/src/redact.test.ts`, `redact-contract.test.ts`,
  `redact-lock.test.ts`, `redact-adversarial.test.ts` — per-rule fixtures,
  parity/docs-contract/lock/adversarial suites.

### Established Patterns
- One redactor per repo enforced by `redact-lock.test.ts` scan of
  `{packages,scripts,infra}/**` with planted-offender self-tests.

### Integration Points
- Consumers import from `redact.ts`: collectors `emit.ts` (Ph.19),
  `skills/propose.ts` (Ph.21), `docs-ingest.ts` (Ph.25), `anchor*.ts` (Ph.28).
</code_context>

<specifics>
## Specific Ideas

- Prior verification: `.planning/milestones/v1.8-phases/18-guard-rails-and-shared-redactor/18-VERIFICATION.md`
  (passed 2026-11-18); full design record in v1.3 `18-CONTEXT.md`/`18-VERIFICATION.md`.
- Proof stays isolated: targeted `bun test` on the four redact suites; no live system.
</specifics>

<deferred>
## Deferred Ideas

None — consumers (19/21/25/28) and new credential shapes stay out of scope.
</deferred>
