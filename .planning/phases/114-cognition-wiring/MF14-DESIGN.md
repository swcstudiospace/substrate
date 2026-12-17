# MF14 design: doc-refresh producer call site (2026-12-17, Muse takeover)

Status: IMPLEMENTED — the producer shipped in the MF14 producer PR (2026-12-17); closure
record: MF14-CLOSURE.md in this directory. Two lock-driven deviations from this design
are recorded there (the typed Greptime binding, and the service-built Greptime client).
Owner decision on record: MF14 = "inject ingest and enable poll".

## What MF14 is (repo evidence)

- Consumer (built, phase 114): `DocFormation.form` (`packages/mcp-server/src/anda-docs.ts`),
  registered only with `SUBSTRATE_ANDA_DOCS=on` + a fabric store; service seam
  `Substrate.formDocEvent` (service.ts). Event key: `doc-refresh:${event.docKey}:${event.cursor}`
  (anda-docs.ts:55) — this docKey is the Greptime-event doc key built by `rowToDocEvent`
  (`${repo}:${base}` unless base already starts with `${repo}:`). It is NOT the
  consistency-verify key `${bank} ${documentId}` (consistency-verify.ts:508):
  different store, different namespace; the two must never be merged or aliased.
- Producer (built, phase 102 F3, never called in production): `pollAgentEvents`,
  `DebounceCoalescer`, `DocRefresher`, `loadCursor`/`storeCursor`
  (`packages/mcp-server/src/planes/doc-refresh.ts`). It needs exactly three things
  (phase 114 CONTEXT): a Greptime query binding, a writable cursor path, and a
  corpus ingest adapter. The ingest writer is F1's `executeIngest`
  (`packages/cli/src/corpus/ingest.ts`), which the mcp-server package cannot
  import — hence cross-package injection.

## Design

Flag: no new flag. The producer is MF14's own, so it rides `SUBSTRATE_ANDA_DOCS`
(the registry entry in flag-registry.ts is updated to say so). Registration
preconditions, each missing one logging one named stderr line and registering
nothing (mirroring the existing "no fabric store" line): docs flag on; Anda
configured with mode != off; Greptime client present; an ingest injected; a
cursor path resolvable.

New module `packages/mcp-server/src/anda-docs-producer.ts`, mirroring
`anda-sleep.ts` (MF12) shape-for-shape:

- `DOC_REFRESH_JOB_NAME = "anda-doc-refresh"`, `DOC_REFRESH_POLL_INTERVAL_MS = 60_000`
  (one debounce window per poll: `DEFAULT_DEBOUNCE_WINDOW_MS`).
- `runDocRefreshPollCycle(deps)`: loadCursor -> pollAgentEvents(query, { since })
  -> held: report once, cursor untouched, no ingest -> observe events into the
  job's DebounceCoalescer -> due() -> DocRefresher.refreshDue(due) against the
  service's existing `docRefreshDeadLetters` store (this makes the G44 fabric
  fact able to rise above 0) -> storeCursor. Never rejects (fail-open, as the
  sleep tick). Cursor no-loss rule: the stored cursor never advances past the
  oldest event still pending in the coalescer (it stores one below that event's
  cursor, so a restart re-delivers it into the coalescer — a duplicate
  observation, never a loss), and never moves backwards.
- `registerDocRefreshProducer(enabled, deps)`: off -> null, scheduler untouched;
  on -> registers on the `JobScheduler` seam with the sleep job's no-overlap
  guard; shutdown flush drains pending items (coalescer `flush()`).
- Deps: `query: GreptimeQuery`, `cursorPath: string`, `ingest: IngestFn`,
  `deadLetter: DeadLetterStore` (event-dead-letter), `scheduler: JobScheduler`;
  optional `now`/`report` and coalescer/refresher seams for tests.

Service wiring (`phase-114c` markers, beside the MF12 block):

- Greptime query binding: `(sql) => greptime.sql(sql)`. `GreptimeClient.sql`
  takes a raw statement; there is no parameterized read in the client, and
  `pollAgentEvents` already interpolates only the numeric cursor it was given
  (a validated finite number from the cursor file or 0) — noted explicitly so
  nobody "fixes" it into the consistency-verify key space.
- Cursor path: beside the phase-76 outbox files (the F3 summary's stated
  production home): `dirname(config.eventBuffer.path) + "/doc-refresh-cursor.json"`,
  null when no buffer path is configured (then no registration). Test seam:
  `stores.docRefreshCursorPath`.
- Injection seam: `stores.docRefreshIngest?: IngestFn` (test seam in
  production clothing, like `jobScheduler`). One public method
  `runDocRefreshPollOnce()` runs a single cycle when wired, for operator and
  test drivers.
- A refreshed doc does NOT call `DocFormation.form` from the producer: no
  references reader exists anywhere in the repo (a `DocReference` needs path,
  contentSha256, title, excerpt; no code produces them from a docKey), and
  inventing one is a new feature, not MF14's closure. The audit's own closure
  recipe is "cross-package injection and an operator-enabled poll". `form`'s
  caller remains the service's public `formDocEvent` for a future
  references-bearing caller; this boundary is deliberate and recorded here.

CLI adapter + operator call site (`packages/cli`, which may import both sides):

- `packages/cli/src/corpus/doc-refresh-ingest.ts`:
  `createDocRefreshIngest(deps): IngestFn` — adapts F1 `executeIngest` to one
  doc, exactly as the F3 header prescribes: split the plan's docKey at the
  first `:` into (repo, path) (a docKey with no `:` is repo-less: match on
  path alone); collect the inventory over the configured corpus roots; ask the
  corpus client for the plan; narrow the plan to the single item for
  (repo, path) — if the plan has no item for it, the doc is already current
  and the ingest resolves as a no-op success; run `executeIngest` with the
  narrowed plan; a fatal outcome, or the doc's own status failed/refused,
  throws so the refresher's retry/DLQ discipline applies.
- `packages/cli/src/docs/doc-refresh.ts`: `substrate docs doc-refresh`
  (dispatcher entry beside `ingest-all` in cli/src/index.ts, usage line added).
  Operator-run, dynamic imports (ingest-all precedent): loads config, refuses
  unless `SUBSTRATE_ANDA_DOCS=on`, builds a GreptimeClient and a Substrate
  with the adapter injected, runs `runDocRefreshPollOnce()`, prints the cycle
  outcome (events seen, refreshed, dead-lettered, cursor), exit 0/1/2 as
  ingest-all. The operator enables the poll by scheduling this command (or by
  a host that constructs the service with the injection and lets the interval
  job run). Nothing is scheduled by default and nothing runs at boot.

## Tests (planned, same PR)

- `anda-docs-producer.test.ts`: flag/precondition matrix at the module seam;
  a cycle against recording fakes (query, ingest, DLQ, temp cursor file):
  events -> coalesced -> refreshed; held poll leaves the cursor untouched;
  a failing ingest dead-letters after the budget and the cursor still advances
  past it (its DLQ record carries the replay fields); the no-loss cursor rule
  with an event still pending; restart resumes from the stored cursor.
- Service seam test in the anda-docs service test style: flag on + injection ->
  one cycle forms refreshes through the fake ingest; flag on without
  injection -> no poll runs and the named line is the only trace.
- CLI adapter test: narrowed plan for one docKey; already-current doc is a
  no-op; fatal outcome throws.

## Verification (planned)

tsc --noEmit, Biome on touched packages, the targeted suites above plus
doc-refresh/anda-docs/anda-sleep suites, the flag-registry/config-reference
check the repo's verify names, then `bun run verify` if the box allows.
