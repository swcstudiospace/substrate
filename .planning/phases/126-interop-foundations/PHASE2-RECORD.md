# Phase 2 — Interop Foundations (Substrate 40, P-SPE-34 / SPE-51511): .planning record

Prepared by the Wave 3 build coordinator, 2026-12-18. Landed 2026-12-19
by the merge coordinator: F17/F20 merged that day under Ove's standing
ruling (main chat, 2026-12-19 12:47 AEDT — the Muse Code Review
score may be skipped wherever CI is fully green; the ruling is recorded
on PRs #379/#380 as their merge basis, no 5/5 claimed for them), which
superseded the post-reset 5/5 re-drive this record originally waited
for. This write-back PR merges under the same ruling.

## Phase state at 2026-12-18

Design questions all ruled by Ove (main chat, 2026-12-18 16:32 AEDT,
recommended defaults): Q-F14-1..3, Q-F17-1..2, Q-F20-1..2 — recorded on
SPE-51519/51520/51521 and in the programme's wave3/readiness.md.

- **F14 — Memory scopes & tenancy (SPE-51519): DONE, merged.** Bank
  inventory first: exactly one Hindsight bank exists (`sub-claude-code`,
  surface claude-code); mapping `sub-claude-code` ↔ `agent:claude-code` +
  `repo:agent-substrate`; `agent:grok-bot` and `repo:openflow-smoke/e2e`
  unmappable, left unregistered; no data movement. Build: `memory-scope.ts`
  mirroring `repo-scope.ts` (boot-parsed registry + grants, malformed =
  boot refusal), `memory_scope_status` + `memory_scope_grant`
  (operator-only, gates closed until granted), enforcement at
  memory_write / memory_search / memory_recall. PR #378, Muse Code
  Review 5/5 + CI green, merge `0299db5b`. Production enablement (env
  seed + restart) is a separate operator act — the registry ships dark.
- **F17 — Identity attestations (SPE-51520): DONE, merged 2026-12-19.**
  `session_registry` extended with a signed attestation view (no new
  tool); attestations reuse the coord_handoff HMAC-SHA256 k1 signer via
  thin adapters over `signHandoff`/`verifyHandoff`; track record
  (verdicts/actions/receipts) computed server-side from the fabric's own
  stores. PR #379, CI green on head `ef904048`; the review gate was held
  by the Muse Review 429 subscription-quota stop (resets
  2026-12-21T00:00:00Z) with no findings raised, and the merge proceeded
  2026-12-19 under Ove's score-skip ruling (above): squash merge
  `08ce1da6d8b75930aae4461091ad7698288ea42d`, SPE-51520 Done.
- **F20 — Memory quality scoring (SPE-51521): DONE, merged 2026-12-19.**
  `memory_recall` hits carry a recall-time `quality` block computed from
  events/provenance only (receipt store NOT enabled): freshness
  fresh|stale, stale = superseded-by newer (same scope + subject lineage)
  OR past per-kind lifetime (decision 180d, fact 90d, warning 30d,
  handoff 14d, todo 30d); verification state from the entry's provenance
  trust record, set by the verifying surface. PR #380, CI green on head
  `1d6ddf04`; review gate held on the same 429, merged 2026-12-19 under
  the same ruling: squash merge
  `2a22a12bf39f68a18c9d4a31f9998c8af6840885`, SPE-51521 Done.
  SPE-51511 (Phase 2) set Done 2026-12-19 on both merges.

## Re-drive checklist — executed 2026-12-19 under the score-skip ruling

1. ~~Re-run Muse Review on PR #379 and PR #380; fix any findings
   in-branch; merge each only at 5/5 + 0 findings + green CI.~~
   Superseded by Ove's 2026-12-19 ruling: CI re-verified fully green on
   both current heads; the review checks' FAILURE was the provider 429
   quota stop with no score and no findings; ruling recorded on each PR;
   both merged.
2. On both merges: SPE-51520 and SPE-51521 → Done with merge-receipt
   comments; SPE-51511 (Phase 2) → Done. **Done 2026-12-19.**
3. Land this record as the phase's `.planning` write-back PR under the
   same ruling; then merge. **This PR.**
4. Follow-ups already recorded in the build records: F14 production
   enablement (operator act); `.wt/f17` / `.wt/f20` worktrees to clean
   up after their merges; F20 brief fan-out carries no quality block
   (recall reply is the specced surface).
