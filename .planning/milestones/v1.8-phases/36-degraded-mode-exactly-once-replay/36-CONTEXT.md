# Phase 36: Degraded-mode exactly-once replay - Context

Gathered: 2026-11-28
Status: Ready for planning

<domain>
Degraded-mode exactly-once replay: memory writes with idempotency keys apply once across
replays; skill approve/propose dedupe on natural keys; 503 outage path tested; dependent-client
queue satisfied via recorded decision. Verification (2026-11-18, v1.8 dir) is `passed` 4/4 —
only line citations are stale. This is a verification-refresh, not new work.
</domain>

<decisions>
- Auto-accepted: keep keyless dedupe-as-today (24h derived-key window, memory-write.ts:358-365) — matches tested behaviour, criterion 2.
- Auto-accepted: criterion 4 satisfied by recorded decision (default `$SUBSTRATE_STATE_DIR/lessons-queue.jsonl`, 0600, FIFO drain, stop at first 503); no new queue code.
- Auto-accepted: skills have no idempotency key (owner 2026-10-21) — approve dedupes on repo+name+pr_number, propose on content hash via ledger; each propose replay still emits one `skill.propose` audit event.
- Auto-accepted: refresh stale citations only (skill.propose emit now ~service.ts:4863, not 2772-2788; test lines shifted) — substance unchanged.
### Claude's Discretion
- Left to planner: whether to also fix the known `lessons.ts:752-760` 503-reported-as-`denied` bug, or keep it deferred as recorded debt.
</decisions>

<code_context>
- Reusable: `IndexStore.claimWrite` (index-store.ts:1909), `exists` outcome (:2566); `memoryWriteStatus` 503 mapping (server.ts:587-599); propose ledger replay (skills/propose.ts:864/901).
- Patterns: idempotency-key claim-before-insert (`service.ts:3256` → `index-store.ts:1909`); `store.*` reason prefix → 503; Omp skill client queue on 5xx/401/transport (`packages/projector/omp/substrate-skills.ts:205-240`).
- Integration: POST /memory passes `idempotency_key`; `Substrate.writeMemory` → claim → insert; approve `exists` via registry outcome.
</code_context>

<specifics>
- Refresh 36-VERIFICATION.md stale line citations; re-confirm the 4 spot-check test files pass on current HEAD. No production changes expected.
- Canon tests: `index-store.memory-exactly-once.test.ts` (3), `memory-outage-status.test.ts` (3), `skills-approve.test.ts` ("asking again"), `propose.test.ts` ("ledger idempotence", 24).
</specifics>

<deferred>
- `lessons.ts` 503→`denied` (should be `unreachable`): known dependent-client bug, open, out of scope for refresh.
- Live outage drill against a real downed substrate: never run; owner-gated if ever required.
</deferred>
