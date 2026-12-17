# MF14 closure: the doc-refresh producer (2026-12-17)

MF14 is closed by the MF14 producer PR. The phase-102 F3 poll loop (`pollAgentEvents`,
`DebounceCoalescer`, `DocRefresher`, the durable cursor) now has its production caller, and the
phase-114 audit item "producer has no production caller and is operator-gated" no longer holds.

## What shipped

- `packages/mcp-server/src/anda-docs-producer.ts` — the producer. One cycle loads the durable
  cursor, polls `agent_events` through `pollAgentEvents`, observes events into the job's
  `DebounceCoalescer`, refreshes what is due through `DocRefresher` against the service's
  doc-refresh dead-letter store, and stores the cursor under the no-loss rule (never past the
  oldest event still pending — one below its cursor — and never backwards). A cycle never
  rejects; a held poll leaves the cursor untouched and ingests nothing. The job registers as
  `anda-doc-refresh` at one debounce window (60s) per poll with the sleep job's no-overlap
  guard; cancelling the registration drains the coalescer through the refresher.
- Service wiring (phase-114c blocks in `service.ts`, beside the MF12/MF14 blocks): the producer
  registers only when every precondition holds — `SUBSTRATE_ANDA_DOCS` on (no new flag; the
  flag-registry entry now says the producer rides it), Anda configured and not off, a Greptime
  client, an injected ingest, and a cursor path (derived beside the event-buffer file, or
  injected). Each missing precondition logs one named stderr line and registers nothing.
  `Substrate.runDocRefreshPollOnce()` runs one drained cycle when wired, null when not.
- `packages/cli/src/corpus/doc-refresh-ingest.ts` — the cross-package seam: an `IngestFn` over
  F1's `executeIngest`, narrowed to the one (repo, path) item the refresh names. No plan item
  means already current (a no-op success); a fatal client error or the doc's own failed/refused
  status throws, so the refresher's retry/dead-letter discipline applies.
- `substrate docs doc-refresh` (`packages/cli/src/docs/doc-refresh.ts`) — the operator command:
  refuses unless `SUBSTRATE_ANDA_DOCS=on`, builds the adapter over the configured corpus roots,
  injects it, and runs one drained cycle; prints events seen / refreshed / dead-lettered /
  cursor; exit 0 done, 1 refused, held or dead-lettered, 2 usage. Nothing is scheduled by
  default and nothing runs at boot beyond the service's own job registration.
- `DebounceCoalescer.oldestPendingCursor()` (additive, `planes/doc-refresh.ts`) — the accessor
  the no-loss rule needs.

## Deliberate boundary

The producer does not call `DocFormation.form`. No references reader exists in the repo — a
`DocReference` needs path, contentSha256, title and excerpt, and nothing produces them from a
docKey — and inventing one is a new feature, not MF14's closure. `form`'s caller remains the
service's public `formDocEvent` seam. The two docKey shapes stay apart: the refresh key
`doc-refresh:${docKey}:${cursor}` with docKey `${repo}:${base}`, and consistency-verify's
`${bank} ${documentId}`.

## Deviations from MF14-DESIGN.md (lock-driven, recorded)

1. The design's Greptime binding `(sql) => greptime.sql(sql)` in `service.ts` trips the
   store lock ("no caller reaches the ledger with SQL": only `greptime.ts` and `brief.ts` may
   send statements). The binding is instead a typed method on the client,
   `GreptimeClient.docRefreshQuery()`, and the service asks for it by name.
2. The design's CLI sketch constructed a `GreptimeClient` in the CLI. The store lock ("no
   package outside the MCP server imports the ledger client") forbids it; the command passes
   no client and the service builds its own from the config, as it already does for every
   other host.

## Verification (this PR)

- `bunx tsc --noEmit` — exit 0.
- Biome check on the touched files — exit 0.
- New tests: `anda-docs-producer.test.ts` (registration off/on; cycle refresh; held poll;
  dead-letter after budget with replay fields and cursor advance; the no-loss rule across a
  restart; the drained one-shot), `anda-docs-producer.service.test.ts` (flag on + injection
  refreshes through the fake ingest; flag on without injection and flag off are null),
  `doc-refresh-ingest.test.ts` (narrowed plan; repo-less key; already-current no-op; fatal
  throws; failed status throws).
- Existing suites: `planes/doc-refresh.test.ts`, `anda-docs.service.test.ts`,
  `anda-sleep.test.ts`, `flag-registry.test.ts`, `scripts/code-ratchet.test.ts`,
  `scripts/architecture-fitness.test.ts` (R2 substance verified: dynamic imports are the
  established CLI pattern and are not static-import debt), `bun run check:phase-close` —
  exit 0 (all four lock files green).
- `bun run config:reference` — exit 0; `docs/config-reference.md` regenerated for the
  `SUBSTRATE_ANDA_DOCS` entry.
- Full suite (`bun test`, 16,393 tests across 743 files): every failure is accounted for.
  The 4 `systemd-analyze` offline-exposure failures reproduce identically on a pristine
  origin/main worktree on this host (pre-existing, host tool version); the other failures are
  5s-timeout flakes under this box's load — the same files pass on the baseline run, and
  architecture-fitness and the docs lint pass with the timeout the work actually needs. The
  one failure in this PR's own tests (the service-seam stub lacked the new typed binding)
  was fixed and re-verified (13/13 across the producer suites).

## Milestone position after this PR

MF7 closed (#372), MF8 closed (#370), MF14 closed (this PR). MF16 remains open, owner-held:
the Nexus port has no exact read, so the lane tally cannot be built or verified from this
repo. Milestone condition 3 is therefore still unmet and the v1.17 archive has not run.
