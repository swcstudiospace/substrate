# Runbook — ledger retention (TTL=180d) and index sweep apply, live procedure

| | |
| --- | --- |
| Question | What is the live procedure for setting `SUBSTRATE_LEDGER_TTL=180d`, and what record proves a sweep apply was settled? |
| Scope | `SUBSTRATE_LEDGER_TTL` on the ledger plane; `SUBSTRATE_INDEX_SWEEP` on the index plane. Archive-first-then-TTL discipline: no TTL before a verified archive. |
| Blast radius | Setting the TTL lets Greptime expire rows older than 180 days (server-side, asynchronous). A sweep apply deletes rows irreversibly. Both are operator actions; this runbook is the record of them. |
| Status | **Prepped as dry-runable code + this report.** The live restart is scheduled with the operator and runs only with operator approval in an owner window. This lane (T6) restarts nothing and touches no live unit. |

The procedure below is the flag registry's own procedure for
`SUBSTRATE_LEDGER_TTL`
(`packages/mcp-server/src/flag-registry.ts`: *"export the window first
(substrate ledger archive), then set SUBSTRATE_LEDGER_TTL=180d in the unit
env and restart"*), encoded as pure code in
`packages/mcp-server/src/loop-retention.ts` (`planRetention`) and proved in
`packages/mcp-server/src/loop-retention.test.ts`. The retention policy is
"180 days hot, then export" (`docs/data-planes.md`,
`docs/greptime-ledger.md`, *Retention: opt-in TTL*).

## 1. Archive first

```bash
substrate ledger archive --until <YYYY-MM-DD>   # for every closed day older than the TTL
```

- Writes to the off-box mount named by `SUBSTRATE_LEDGER_ARCHIVE_DIR`
  (unset refuses by name; never the root disk, never the release tree).
- The command writes every closed day without a manifest, so a day the daily
  `substrate-ledger-archive.timer` (03:30 UTC, disabled until the off-box
  path is mounted) missed is written by its next run.

## 2. Verify the archive (roots check)

```bash
substrate ledger verify-archive <dir>            # must exit 0
substrate ledger coverage                        # shows the last archive window
```

`verify-archive` recomputes from the files alone: per-file SHA-256 and line
counts, every event's `hash`, the chain (no fork), the hourly roots from the
ingest file hour for hour against the manifest, and each hour against its
receipt. `verifyRetentionArchive` encodes the roots half of that check: every
anchored hour must carry the anchored root, and a removed row fails. The
anchored roots survive expiry — `anchors` carries no TTL — so an exported
hour can still be checked against its root after the ledger rows are gone.

**Precondition (from the flag row's manual check):** `substrate ledger
coverage` exits 0 and `/healthz.jobs.ledger` reports no uncovered hours
(`SUBSTRATE_LEDGER_MAX_UNCOVERED_HOURS`); every expiring day has a verified
archive manifest.

## 3. Set the TTL, then restart in an owner window

```bash
# in the unit env (substrate.env):
SUBSTRATE_LEDGER_TTL=180d
# then, in an owner window with operator approval:
systemctl restart substrate-mcp
```

- On boot, `migrate()` sends `ALTER TABLE ... SET 'ttl'='180d'` for
  `agent_events` and `event_ingest` only where the live value differs;
  failures are boot warnings naming the live value, never a refusal to serve.
- A malformed value refuses to boot (validated at config load against
  Greptime's duration grammar).
- The restart is an **owner-window step**: scheduled with the operator,
  executed only with operator approval. Nothing in T6 performs it.

**Rollback.** Unset `SUBSTRATE_LEDGER_TTL` and restart; an ALTER already
applied stays until an operator runs
`ALTER TABLE "agent_events" UNSET 'ttl'` (and likewise `event_ingest`)
against the store. Unsetting stops further deletion; it does not restore rows
already removed — the verified archive (steps 1–2) is the restore source.

## 4. Sweep apply — settled record

The index sweep deletes only under two keys: `SUBSTRATE_INDEX_SWEEP=apply` on
the sweep unit's drop-in (not the server env) **and** `substrate index sweep
--apply`. The settled record of an apply is:

1. The **dry-run report** read first (`substrate index sweep --json`, mode
   `dry-run`), retained verbatim as the pre-apply record — per-class
   candidate counts, batch, cutoffs.
2. The **apply list identical to the dry-run list**: same classes, same
   candidate counts, same order. `applySweepUnderGuard`
   (`packages/mcp-server/src/loop-retention.ts`) projects exactly this and its
   test proves `receipt.applyList` deep-equals the dry-run class list.
3. The **receipt**: `{ dryRunReport, applyList, deletedByClass, at }` — the
   dry-run report retained verbatim plus deletions per class. Rows already
   deleted are not restored; the pre-apply export
   (`substrate index archive`) is the restore source, per the flag row's
   rollback.

## 5. Growth (measured, explain-the-number)

`projectGrowth` / `renderGrowthHealthSection` (`loop-retention.ts`) project
exhaustion from injected numbers — ledger GB/month, index growth,
spool+collector volumes, Hindsight bank growth — naming each volume, its
used/capacity, its injected rate, and its projected full date. No live
measurement happens in code; the operator injects the current numbers from
`/healthz` surface reads. A volume already at capacity is exhausted at the
projection instant; a zero/negative rate never fills.

## Locks honoured

- q4 isolated-only: proofs run against injected values; no live store impact.
- Floors are ratchet-only: this procedure raises nothing and lowers nothing.
- Archive-first-then-TTL: the TTL step is proposed only after a clean
  verification covering every expiring day (`planRetention` blocks it
  otherwise, before any TTL step is proposed).
