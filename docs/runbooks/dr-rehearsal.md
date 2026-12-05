# DR rehearsal runbook (isolated target, T8)

The fabric's disaster-recovery story has three surfaces, and each
rehearses. The runbook `backup-restore.md` already documents the per-store
paths; this one names the rehearsal itself: what it proves, on which
target, and the numbers it must hit (RTO/RPO). The predicates live in
`packages/mcp-server/src/loop-dr.ts`; this runbook is the operator face.

## Announcements first

A rehearsal on the isolated target announces before it touches anything:
the rehearsal window, the isolated target (scratch Postgres / scratch
GrepTime / corpus fixture), and that production is untouched. The
rehearsal never uses a production URL; the restore runner refuses
production spellings before any connection.

## The three rehearsals

| surface | run | verify | RTO slice |
| --- | --- | --- | --- |
| index restore | fetch sealed blob, verify sha256, unseal+untar, verify-archive, `restore --scratch` | every restored table count equals its manifest count; a known row reads back | 5 min |
| Hindsight rebuild | re-ingest corpus from `$XDG_STATE_HOME/substrate/corpus-mirrors` (standby rebuild, no restore) | a known harness/judged snippet is returned for its fixture query | 5 min |
| ledger continuity | canonicalize the committed checkpoint; replay the NDJSON archive sorted by seq | replayed canonical text hashes to the committed digest; head equals backup head | 5 min |

Total RTO target: 15 min. RPO target: 1 committed head (backup head
minus restored head once backups run daily).

## Numbers, filed per rehearsal

For every rehearsal, file:

- `rto` (sum of the measured step durations, per store),
- `rpo` (backup head minus restored head, per store),
- the per-step timings into `docs/backup-drill-timings.md`,
- a pass/fail per surface (a failed step makes RTO undefined — there is
  no stated RTO for a rehearsal that broke).

## Failure doctrine

- A surface that fails rehearsal is HELD at its previous evidence, not
  at its target numbers — the target is what a green rehearsal proves,
  never what a red one claims.
- Ledger restore is continuity by canonical replay (the archive is
  verify-only evidence; its NDJSON replays sorted by seq and must hash
  to the committed digest). If a future ledger archive format changes,
  the canonicalization law changes with it — both in `loop-dr.ts` and
  here, in the same commit.
- Corpus/LightRAG rebuild is re-ingest from mirrors, never a restore:
  the fixture query after rebuild must return the known snippet.

## Premature completion is the enemy

A green rehearsal proves the three surfaces work against scratch
fixtures. It does NOT prove production DR: production restore was never
shot at production, and this runbook never claims it was.
