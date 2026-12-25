<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/48)","sourcesHash":"bcedd625300b59ecb3730b13f21b0f746b36df7862a45cf28210b460df91bcf7","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-rooms.test-support.ts","packages/mcp-server/src/delta-rooms.ts","packages/mcp-server/src/desktop/actions.ts","packages/mcp-server/src/desktop/driver.ts","packages/mcp-server/src/desktop/png.ts","packages/mcp-server/src/diff-risk.ts","packages/mcp-server/src/direct-note-writer.ts","packages/mcp-server/src/docs-allmarkdown.ts"]} -->
# packages/mcp-server/src (10/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` classifies data-plane endpoints, bounds fan-out reads, bridges Delta threads, drives a containerised desktop, advises gate strictness from prior diffs, writes ledger notes directly, and plans bulk markdown ingest.

## Interface

- `packages/mcp-server/src/db-endpoints.ts`: exports `DbPlane`, `EndpointClass`, `ProxyAllow`, `CloudSuffixes`, `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, `hasEndpointTarget`. Within the shown sources, no caller is visible.
- `packages/mcp-server/src/deadline.ts`: exports `DeadlineError`, `SharedDeadline`, `sharedDeadline`.
- `packages/mcp-server/src/delta-rooms.ts`: exports `DeltaRoomsConfig`, `parseDeltaRoomsMode`, `parseDeltaRoomsConfig`, `DeltaRunner`, `DeltaRunResult`, `trustedExecutable`, `createDeltaRunner`, `DeltaError`, `DeltaRooms` (`admit`, `open`, `post`, `read`, `typedInRoom`, `watch`), `defuseMarkup`, and room limits/notices. `packages/mcp-server/src/delta-rooms.test-support.ts` exports `fakeDelta`, `Call`, `FakeThread` and imports `DeltaRunner`/`DeltaRunOptions` from it.
- `packages/mcp-server/src/desktop/actions.ts`: exports `EXEC`, `DesktopAction`, `DesktopRunInput`, `DEFAULT_SETTLE_MS`, `parseKeys`, `boundsRefusal`, `clickArgv`, `typeArgv`, `keyArgv`, `shotArgv`, `titleArgv`, `geometryArgv`, `contextArgv`.
- `packages/mcp-server/src/desktop/driver.ts`: exports `RETAIN_RUNS`, `RETAIN_MS`, `ACTION_TIMEOUT_MS`, `TYPE_MS_PER_CHAR`, `DESKTOP_LOCK_PORT`, `childEnv`, `bufferRunner`, `DesktopBusy`, `serveIdentity`, `prune`, `keyFields`, `createDesktopDriver`, plus result/emit/driver types. It imports the argv builders and schemas from `packages/mcp-server/src/desktop/actions.ts` and `decodeXwd`/`encodePng` from `packages/mcp-server/src/desktop/png.ts`.
- `packages/mcp-server/src/desktop/png.ts`: exports `decodeXwd`, `encodePng`, `decodePng`, `crc32`, `pngChunk`, `PNG_SIGNATURE`.
- `packages/mcp-server/src/diff-risk.ts`: exports thresholds (`MIN_SAMPLES`, `STRICT_RATE`, `STRICT_LIFT`, `RELAXED_LIFT`, `DIFF_RISK_WINDOW`, `MAX_FILES`), `diffRiskFromEnv`, `shapeOf`, `parseFiles`, `parseRecordInput`, `foldObservations`, `adviseStrictness`, and shape/observation/advice types.
- `packages/mcp-server/src/direct-note-writer.ts`: exports `directNoteWriter(greptime, allowDeduplicatingLedger)`, returning a `NoteWriter` with `emit`.
- `packages/mcp-server/src/docs-allmarkdown.ts`: exports `ALL_MARKDOWN_EXCLUDED_DIRS`, `MarkdownFs`, `nodeMarkdownFs`, `discoverGroups`, `planAllMarkdown`, `runAllMarkdownIngest`, and plan/report types.

## Contracts

`classifyEndpoint` returns `loopback`/`proxy`/`cloud-tls`/`direct`; cloud checks run before proxy matching, Postgres host redirects prevent the loopback shortcut, and `hindsight`/`lightrag` throw on null or targetless URLs. `parseProxyAllow` and `parseCloudSuffixes` throw errors naming the env var and entry index. `sharedDeadline` with `budgetMs <​= 0` returns the read unchanged; otherwise `race` rejects with `DeadlineError` after the budget, without cancelling the underlying promise, and `clear` clears the timer.

`DeltaRooms.post` serialises per sender inbox, opens/closes a turn around `thread send`, and throws `DeltaError` if Delta does not confirm. `read`/`newest` throw `delta-history-gap` on non-contiguous `after_id` chains and `delta-protocol` if no `live` marker arrives. `typedMessage` ignores items with a `sender` key, missing/invalid `created_at`, or empty `author.user_id`. `guarded` downgrades `instruction` when the author matches the server account or the account is unreadable, unless `trustServerAccount` is set.

Desktop actions accept only `click`/`type`/`key`/`screenshot` under `z.strictObject`; `type` text rejects C0/C1 controls except `\n`/`\t`, `keys` must match the chord grammar, runs are 1–50 actions with timeout 1–120s. The driver refuses a second in-process run (`DesktopBusy`), refuses when port `45931` is held elsewhere or unbindable, refuses non-`unix:​//` docker endpoints or failed geometry reads, stops at the deadline before starting a new action, and clears `images` and stops when `emit` returns `stored: false` or throws. `decodeXwd` rejects non-v7, non-ZPixmap, non-24/32bpp, and truncated input; `decodePng` rejects non-8-bit-RGB, interlaced, or non-filter-0 PNGs.

`parseFiles` requires 1–500 files with paths ≤300 chars and integer line counts 0–10,000,000. `adviseStrictness` returns `insufficient` below `MIN_SAMPLES`, `strict` only at rate ≥0.3 and lift ≥1.5, `relaxed` only at lift ≤0.5 with a nonzero baseline, else `normal`. `directNoteWriter.emit` throws when append mode is unconfirmed and deduplication is not allowed, but swallows `IngestNotRecorded` after `insertEvent`. `planAllMarkdown` sends nothing; `runAllMarkdownIngest` throws on `apply` without an ingest callback, returns 1 if any batch is refused or page fails, and a refused batch stops that group only.

## Connections

`db-endpoints.ts` depends only on `URL` parsing and env strings. `delta-rooms.ts` uses `node:fs`/`node:os`/`node:path`, `Bun.spawn`, `guestGraphOwner` from `packages/mcp-server/src/guest-tenants.ts`, and `isSurfaceName`/`Surface` from `packages/mcp-server/src/repo-scope.ts` and `packages/mcp-server/src/types.ts`. The desktop driver uses `node:child_process`, `node:fs`, `node:net`, `node:crypto`, `redact` from `packages/mcp-server/src/redact.ts`, and `node:zlib` via the PNG codec; all desktop argv is prefixed `docker exec -e DISPLAY=:1 substrate-desktop` except `contextArgv`. `diff-risk.ts` and `direct-note-writer.ts` both use `redact`/`normalizeEvent`; the latter also needs `GreptimeClient` and `NoteWriter`. `docs-allmarkdown.ts` uses `node:fs/promises`, `git rev-parse` via `execFileSync`, `stripRemoteImages` from `@​substrate/corpus`, and ingest/planning helpers from `packages/mcp-server/src/docs-ingest.ts`, `packages/mcp-server/src/planning/checkout.ts`, and `packages/mcp-server/src/planning/fs.ts`.

## Review notes

Check canonicalisation in `canonicalHost` against new host spellings (IPv6, trailing dots, `%2c` multi-host authorities), ordering of loopback/cloud/proxy checks in `classifyEndpoint`, and that `PG_SSL_OVERRIDE_NAMES` still matches what the Postgres client reads. For Delta, verify `roomMessage`/`typedMessage` field assumptions against the CLI version in use, per-sender serialisation, and invite retry state. For desktop, verify any new action has a fixed argv builder, stays within `childEnv` (PATH/HOME only), and that typed/key content is not added verbatim to emitted events beyond `keyFields`. For diff-risk, check bucket boundaries and basis fallback (`exact` vs `coarse`). For ingest, check excluded-dir pruning, milestone counting, dedup scope (within one group), and that refused pages write only path, rule names, and hash to the leave-out file.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/capsule.ts`
- `packages/cli/src/corpus/eval.ts`
- `packages/cli/src/docs/doc-refresh.ts`
- `packages/cli/src/docs/feedback.ts`
- `packages/cli/src/docs/ingest-all.ts`
- `packages/cli/src/index.ts`
- `packages/cli/src/lessons.ts`
- `packages/cli/src/migration-health.ts`
- `packages/cli/src/session/checkpoint.ts`
- `packages/cli/src/session/client.ts`
- `packages/cli/src/session/command.ts`
- `packages/cli/src/session/hook.ts`
- `packages/cli/src/session/omp-fork.ts`
- `packages/cli/src/session/pending.ts`
- `packages/cli/src/session/rollback.ts`
- `packages/cli/src/session/testkit.ts`
- `packages/cli/src/session/trigger-policy.ts`
- `packages/cli/src/worktree/command.ts`
- `packages/cli/src/worktree/merge-back.ts`
- `packages/cli/src/worktree/scope.ts`

## Files

- `packages/mcp-server/src/db-endpoints.ts`
- `packages/mcp-server/src/deadline.ts`
- `packages/mcp-server/src/delta-rooms.test-support.ts`
- `packages/mcp-server/src/delta-rooms.ts`
- `packages/mcp-server/src/desktop/actions.ts`
- `packages/mcp-server/src/desktop/driver.ts`
- `packages/mcp-server/src/desktop/png.ts`
- `packages/mcp-server/src/diff-risk.ts`
- `packages/mcp-server/src/direct-note-writer.ts`
- `packages/mcp-server/src/docs-allmarkdown.ts`
