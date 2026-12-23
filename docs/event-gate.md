# Redaction at the gate (G13)

"Guaranteeing the telling", item 13. Off by default: `SUBSTRATE_EVENT_GATE=off|shadow|enforce`. No migration.

Ingest already redacts an event's text, silently. The gate asks a different question of the same event before it is accepted: did the sender put a secret in it at all? It runs the fail-closed scan that guards `corpus_ingest` (`findingRules`: every event-path redaction rule plus the skill-shaped scan) over everything the sender wrote (summary, branch, repo, ids and the whole payload), and a finding refuses the emit instead of quietly replacing the text.

| Mode | A finding (or a scan that cannot run) |
|---|---|
| `off` | Nothing changes: redaction at ingest, no defect note. |
| `shadow` | One defect note is written and the event is stored, redacted, as before. Use it to measure false positives before enforcing. |
| `enforce` | One defect note is written and the emit is refused: `stored: false`, `error: event-gate.secret-findings: <rule names>`. Nothing of the event reaches the chain. A scan that throws is refused too (`event-gate.scan-failed`): unknown is not clean. |

- **The defect** is a `warning` note `event.gate.refused` (reserved: `events_emit` refuses it) on the session `event-gate:<surface>`. It carries the mode, the outcome, the rule names, whether the scan failed, and the event's surface, kind, session and graph. It never carries any of the event's text, so it is safe to keep forever.
- **Which emits are gated.** External ones: the `events_emit` tool, `POST /events` and every event of `events_emit_batch` (one finding refuses the whole batch, naming the event's index). The server's own notes (steering, receipts, checkpoints and so on) are written internally and are not gated.
- **Cost.** One regular-expression pass over at most 256 KiB of the event's text, before the chain tip is read. Off, the path is unchanged.

Not covered: the scan finds what the redaction rules know. A secret shape no rule matches passes the gate as it passes ingest; the fix for that is a new rule in `redact.ts`.
