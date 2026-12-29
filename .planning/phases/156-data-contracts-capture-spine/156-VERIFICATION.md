---
phase: 156-data-contracts-capture-spine
verified: 2026-12-29T05:40:00Z
status: human_needed
score: "5/5 requirements met in the repository"
verified_on: "origin/main 4ff4faec plus the gap changes of substrate #665 (files read; nothing was run)"
behavior_unverified: 0
overrides_applied: 0
re_verification:
  previous_status: gaps_found
  previous_score: "3/5 (release b8ec845e)"
  gaps_closed:
    - "CDP-156-02: the server derives the receipt idempotency key and forces the replay lookup"
    - "CDP-156-03: the authenticated writer surface overrides a surface the body claims"
  gaps_remaining: []
  regressions: []
human_verification:
  - test: "Deploy a release containing #665 with SUBSTRATE_TOOL_RECEIPTS=on and restart, then post one capture twice with one surface's token while the body names another surface"
    expected: "Migration 74 applied; one ledger event and one tool_call_receipts row, both under the token's surface"
    why_human: "The flag and the production deploy are the owner's; production had no receipt table at verification time"
---

# Phase 156: Data contracts and capture spine — Verification

**Goal:** one typed contract for tool-call capture, and one server path that turns a capture into a chained, redacted, idempotent receipt.

## Gates

Not run by the author of this record or by the gap workers. CI on #665 is the gate; this record claims no test result. Evidence is file paths and test titles read in the source.

## Requirements

Paths are under `packages/mcp-server/src` unless they start with `packages/`.

| ID | Status | Evidence |
|---|---|---|
| CDP-156-01 typed, bounded capture | met (on main) | `dataplane/contracts.ts` (type, `CAPTURE_LIMITS`, `parseToolCallCapture` refuses by field name and drops unknown keys), read through `dataplane/receipts.ts` `captureOf`; the client sends digests and key names only (`packages/projector/src/tool-capture.ts`) |
| CDP-156-02 deterministic receipt identity | met (#665) | `dataplane/receipts.ts` `receiptKey` derives `tcr:<receiptId>`; `service.ts` `idempotencyPlan` forces the lookup whatever `SUBSTRATE_EVENT_IDEMPOTENCY` says; `pinReceipt` takes `ts` from `capture.started_at` when the caller names none. `event-idempotency.test.ts` "a re-posted receipt with no key and no ts is one ledger event, whatever the idempotency mode"; one row per id, `dataplane/receipts-store.test.ts` |
| CDP-156-03 receipt joins the session hash chain | met (#665) | chain and `prev` on append (`service.ts`, `dataplane/features/ledger/receipts.test.ts`); `pinReceipt` puts the authenticated writer surface over the body surface in `emit` and `emitBatch`. `event-idempotency.test.ts` "the authenticated surface wins over a surface the body claims" |
| CDP-156-04 member attribution and name normalisation | met (on main, extended in #665) | `dataplane/contracts.ts` `memberForTool`, `normalizeToolName`; `dataplane/contracts.test.ts`. #665 adds Cursor's `MCP:<tool>` and Grok's `server__tool` names |
| CDP-156-05 flagged and fail-open | met (on main) | `SUBSTRATE_TOOL_RECEIPTS` default off (`config.ts`); migration 74 opt-in; bounded writer counts failed and dropped (`dataplane/receipts-store.ts`); the client times out and never throws. `dataplane/receipts-store.test.ts`, `packages/projector/src/tool-capture.test.ts` |

## Notes

- `events_emit_batch` keeps its `batch_key` idempotency only.
- No test asserts the 201-character `call_id` refusal or the unknown-key drop of CDP-156-01 (`contracts.test.ts` covers the duration limit).
- With `SUBSTRATE_DATAPLANE` on in a harness, the pre-tool hook sends the redacted arguments (at most 4,000 characters) for the warning match (`packages/projector/src/dataplane/pretool.ts`, documented in `docs/tool-capture.md`). The receipt never carries them.
- The server stores an invalid or over-limit `tool.receipt` event as posted; the parser only decides whether it counts as a receipt.
