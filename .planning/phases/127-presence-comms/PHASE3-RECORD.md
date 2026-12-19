# Phase 3 — Presence & Comms (Substrate 40, P-SPE-34 / SPE-51512): .planning record

Landed 2026-12-19 by the orchestrated /gsd-poteto run. Every merge was a squash into main with CI job `Typecheck, lint, tests and repo locks`
green on the merged head. No Muse Code Review score was produced for the six Phase 3 merges listed below: Ove authorized merging them on green CI
in the main chat on 2026-12-19, and that authorization is not recorded as a waiver in this repository or on the PRs. Until a waiver is recorded
there or the review runs, these six merges are open review-gate debt; this is not a waiver and does not apply to other PRs. No 5/5
is claimed. Design questions for all six features were ruled by Ove through HITL on 2026-12-19 (the scout-recommended defaults, accepted as a whole).

## Features

| Feature | Linear | PR | Merge | Flag(s), all default off |
| --- | --- | --- | --- | --- |
| F1 Presence & attention | SPE-51522 | #383 | `d8ff917f` | `SUBSTRATE_PRESENCE`, `SUBSTRATE_PRESENCE_TTL_S` |
| F3 Memory push | SPE-51523 | #384 | `7f16df6c` | `SUBSTRATE_MEMORY_PUSH` |
| F19 Escalation fabric | SPE-51527 | #385 | `ba31f32f` | `SUBSTRATE_HTIL_ESCALATION`, `SUBSTRATE_HTIL_ROUTING` |
| F15 Subscription digests | SPE-51526 | #386 | `1e9d8a6e` | `SUBSTRATE_MEMORY_DIGEST`, `SUBSTRATE_MEMORY_SUBSCRIPTIONS` |
| F13 Live session shadowing | SPE-51525 | #387 | `c78ff63a` | `SUBSTRATE_SESSION_SHADOW`, `SUBSTRATE_SHADOW_GRANTS` |
| F11 Agent-to-agent messaging with receipts | SPE-51524 | #388 | `09cf4118` | `SUBSTRATE_STEERING_MESSAGING` |

No Postgres migration was added. Docs: `docs/presence.md`, `docs/session-shadow.md`, `docs/live-steering.md` (F3, F11), `docs/memory-governance.md` (F15),
`docs/event-vocabulary.md` (F19 `loop.htil.escalated`, F11 `steering.message.*`).

## What each ships

- **F1:** `presence_publish`, `presence_who`; in-process TTL board merged with the session registry; advisory, repository-gated.
- **F3:** an overlay on the directives read: up to three `memory:` annotate directives from `substrate`, no inbox record, acknowledging one is refused; recall runs as the session owner so repository and F14 grants apply.
- **F19:** `htil_escalate`, `htil_sweep`, `route_to` on `htil_ask`; answer lock with an authenticated `answered_by`; no auto-applied default; every bus record now carries the session `htil:<question_id>` (the SPE-51559 pattern).
- **F15:** `memory_subscribe`; a live `digest` brief section; one bounded index read.
- **F13:** `session_shadow_grant` (operator), `session_shadow_read`; closed until granted; uniform not-found; payload-free; an observed-by note is mandatory.
- **F11:** `steering_message`, `steering_receipts`, `steering_mark_read`; the inbox's agent rules unchanged; receipts are reserved ledger notes on the message's own chain.

## Notes for the next reader

- Production enablement of every flag (env seed and restart) is a separate operator act; the features ship dark.
- F11: a message first picked up through the long poll is marked delivered on the next directives read.
- F3 delivers on the directives read only; the brief and search notices count inbox directives and are unchanged, as with the attention overlay.
- Local `tsc` on a loaded host can exceed a `timeout` wrapper and print nothing; F11's first head failed CI on a missing import for that reason. CI is the gate.
- Phases 1 (audit dispositions), 4, 5 and 6 remain open. Phase 4 and 5 design rulings were accepted through HITL on 2026-12-19 (see the Linear issues); Phase 6 is not yet scouted, and F38 and F40 are joint with Core.
