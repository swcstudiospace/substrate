# 141-01 summary: huddle wake receipts

Done:
- `woken` counts sessions holding an unread notice and seen within 15 minutes (`ROOM_WAKE_FRESH_MS`); stale
  ones still get the notice and show as `queued` with `reason: "stale"`.
- Every delivered huddle post writes a `huddle.wake` note (turn 0 is the question); `huddle_open` and
  `huddle_say` reply with `woken` and `surfaces`; `huddle_status` shows `huddle.woken` and `huddle.wakes`.
- Guests are told nothing about our sessions. `room_post` replies keep their shape. `huddle.wake` is a reserved
  action, so a client cannot forge a receipt.

Deviations: `listMetadata` returns `last_seen_at` only to a caller that asks with `seen`, so the public listing is
unchanged.

Verified: huddle, delta-rooms and guest tests (116 pass); live-session authority on PostgreSQL 16 (13 pass,
including the new `seen` listing); `tsc --noEmit`; Biome.

Open: live proof against a deployed build; the resident side in gsd-pstack (after its #247).
