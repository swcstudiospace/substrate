# Evidence pack — retention TTL execution (SB-10.3)

For the bus item `sb10-retention-ttl-execution`. Executing the
retention is an operator act with a data-retention consequence;
this phase files the gate with its procedure and current state.
Nothing here sets the variable or alters any table.

## The current state

`SUBSTRATE_LEDGER_TTL` is **unset**. Per the flag registry
(`docs/config-reference.md`, the retention row): current value
`unset`, target `180d`; with it unset, no ALTER is applied —
retention is left as the table has it (config reference, the
`SUBSTRATE_LEDGER_TTL` row: "no ALTER: retention is left as the
table has it; a malformed value refuses to boot"). The Greptime
ledger (`agent_events`, append-only, hash-chained) therefore
currently keeps everything, hot, indefinitely.

## The documented procedure (archive-then-set)

From the flag registry row and `docs/greptime-ledger.md`
§ Retention, in order:

1. **Export the window first**: `substrate ledger archive` for
   the window that would expire — the archive precondition is
   recorded at `docs/backup-inventory.md` ("it is what must
   exist *before* `SUBSTRATE_LEDGER_TTL` is [set]").
2. **Verify coverage**: `substrate ledger coverage` exits 0 and
   `/healthz.jobs.ledger` reports no uncovered hours
   (`SUBSTRATE_LEDGER_MAX_UNCOVERED_HOURS`); every expiring day
   has a verified archive manifest.
3. **Set and restart**: `SUBSTRATE_LEDGER_TTL=180d` in the unit
   env, restart; `migrate()` applies the ALTER only when the
   variable is set.
4. **Rollback**: unset it and restart — an ALTER already applied
   stays until an operator changes the table (named in the
   registry row, so the decision is taken knowing the set is
   one-way without a further manual ALTER).

## Why it is a gate and not a chore

Setting the TTL starts expiring ledger history older than 180
days. The ledger is the loop's audit spine (SB-5's traces and
SB-8's replay read it), and the archive step is the only copy of
what expires. The owner's authorization is what makes the
archive-then-set sequence a decision rather than an accident;
the index sweep's own discipline is the house precedent (dry-run
unless `SUBSTRATE_INDEX_SWEEP=apply`).

## State as the owner left it

Never authorized, never executed. The variable has been unset
for the ledger's whole life; the procedure has been documented
since the flag registry was written. Filed here so the gate ages
in the open with its evidence, beside the other three.
