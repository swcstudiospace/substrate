# Realm ↔ Substrate join (S2 reciprocal runbook)

S2 joins two pieces of complementary evidence (ADR 0007): Realm's own
devnet anchor of a session's audit-log Merkle root, and Substrate's hourly
devnet roots over the ledger. They use no shared mechanism and neither side
calls the other. Realm keeps its seam-only rule: **Realm is READ, never
called** — Substrate consumes only published roots, and nothing here adds a
Realm surface (`SURFACES`) or a new `EVENT_KINDS` entry, so
`check:phase-close` is not engaged. The verdict lives in the evidence
package (`packages/evidence/src/realm-join.ts`).

## What each side publishes

- **Realm** (`realm anchor --publish`, dry-run by default): one record per
  session — session id, line count, 64-hex Merkle root of the session's
  audit log, time. Never content. Key named by `REALM_ANCHOR_KEY_FILE`.
- **Substrate**: one root per closed hour over the ledger's event hashes
  (`substrate.evidence/v0` `anchors[]`: `period_start`, `period_end`,
  `root`, `tx_sig`, `explorer_url`).

## Realm-side step: cite the Substrate hourly root

From Realm, cite each session's `anchor-record-v2` against the Substrate
hour that covers it:

1. Read `substrate evidence --graph <graph_id>` and take the hour whose
   `period_start`/`period_end` brackets the Realm session's window.
2. Record that hour's `root` and `tx_sig` alongside the Realm root in the
   session's own published record. The Realm root stays the authority for
   the session's audit log; the Substrate hour is citation only — it never
   redefines the session root.
3. When R1 lands (a `graph_id` in the Realm anchor record), carry the
   Substrate graph id **exactly** (`ut-…` stored form). This is the exact
   join below; until then Realm records have no graph id and the join is
   the session + window join Substrate falls back to.

## Substrate-side verification

`verifyRealmJoin` (wired into the bundle as `bundle.realm`) takes the loop
record's sandbox session ids — or an explicit session list as fallback —
against the published Realm roots and the bundle's `anchors`. It returns
`consistent` only when coverage overlaps, session identity matches and
there are no gaps. Otherwise it names the failure:

- `identity-mismatch` — a sandbox session with no published root, a root
  outside the sandbox set, or an R1 `graph_id` naming another graph.
- `window-non-overlap` — a Realm window overlapping no Substrate hour.
- `gap` — overlapping hours that do not fully cover the window (including
  an hour with no root).
- `malformed-root` — a root that is not 64 lowercase hex. A verdict, never
  a throw, never a pass.
- `not-applicable` — no sandbox execution recorded for the graph. Named,
  never fabricated.

## R1 graph-id exact join (when landed)

Once `anchor-record-v2` carries the graph id, Substrate consumes it
directly: a record whose `graph_id` differs from the bundle's `graph_id`
is an `identity-mismatch`, and a matching one still has to pass the window
and gap checks. Until then every record takes the session + window join,
and `not-applicable` is the answer for any graph without sandbox sessions.
