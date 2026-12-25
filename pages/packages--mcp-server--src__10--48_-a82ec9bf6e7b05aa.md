<!-- openwiki:v1 {"module":"packages/mcp-server/src (10/48)","sourcesHash":"8256af447439c8dbcdbeb61fb43326d380bbbe7adff52e7db91852dd679fe5e7","sourceSha":"80e308c5185f960b8129f3933853b4ef4b187409","sources":["packages/mcp-server/src/db-endpoints.ts","packages/mcp-server/src/deadline.ts","packages/mcp-server/src/delta-rooms.test-support.ts","packages/mcp-server/src/delta-rooms.ts","packages/mcp-server/src/desktop/actions.ts","packages/mcp-server/src/desktop/driver.ts","packages/mcp-server/src/desktop/png.ts","packages/mcp-server/src/diff-risk.ts","packages/mcp-server/src/direct-note-writer.ts","packages/mcp-server/src/docs-allmarkdown.ts"]} -->
# packages/mcp-server/src (10/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This slice of `packages/mcp-server/src` classifies data-plane endpoints, bounds fan-out reads, brokers Delta room conversations and desktop actions, advises on diff risk, writes reconcile notes directly to the ledger, and plans an all-markdown docs ingest.

## Interface

- `packages/mcp-server/src/db-endpoints.ts` exports `DbPlane`, `EndpointClass`, `ProxyAllow`, `CloudSuffixes`, `parseProxyAllow`, `parseCloudSuffixes`, `pgUrlHasHostRedirect`, `pgRedirectTargetsLoopback`, `pgSslModes`, `cloudEndpoint`, `classifyEndpoint`, and `hasEndpointTarget`. No caller outside this file is shown.
- `packages/mcp-server/src/deadline.ts` exports `DeadlineError`, `SharedDeadline`, and `sharedDeadline`.
- `packages/mcp-server/src/delta-rooms.ts` exports `DeltaRooms`, `DeltaError`, `createDeltaRunner`, `trustedExecutable`, `defuseMarkup`, parsers `parseDeltaRoomsMode`/`parseDeltaRoomsConfig`, and room, config, runner, and filesystem types plus constants. `packages/mcp-server/src/delta-rooms.test-support.ts` exports `fakeDelta`, `Call`, and `FakeThread` and implements the `DeltaRunner` seam from `packages/mcp-server/src/delta-rooms.ts`.
- `packages/mcp-server/src/desktop/actions.ts` exports the Zod schemas `DesktopAction`/`DesktopRunInput`, `EXEC`, `DEFAULT_SETTLE_MS`, `parseKeys`, `boundsRefusal`, and fixed argv builders. `packages/mcp-server/src/desktop/driver.ts` exports `createDesktopDriver`, `bufferRunner`, `childEnv`, `keyFields`, `prune`, `serveIdentity`, `DesktopBusy`, and retention/lock constants; `packages/mcp-server/src/desktop/png.ts` exports `decodeXwd`, `encodePng`, `decodePng`, `crc32`, `pngChunk`, and `PNG_SIGNATURE`. Within the shown sources, the driver calls the actions and PNG modules.
- `packages/mcp-server/src/diff-risk.ts` exports `shapeOf`, `parseFiles`, `parseRecordInput`, `foldObservations`, `adviseStrictness`, `diffRiskFromEnv`, and shape/observation/advice types and thresholds.
- `packages/mcp-server/src/direct-note-writer.ts` exports `directNoteWriter`, returning a `NoteWriter`. `packages/mcp-server/src/docs-allmarkdown.ts` exports `nodeMarkdownFs`, `discoverGroups`, `planAllMarkdown`, `runAllMarkdownIngest`, `ALL_MARKDOWN_EXCLUDED_DIRS`, and filesystem, group, plan, and run types.

## Contracts

`parseProxyAllow` and `parseCloudSuffixes` throw naming the environment variable and entry index on an invalid entry. `classifyEndpoint` checks loopback first unless a Postgres query redirects host/port, then cloud suffix before the proxy allowlist, then returns `direct` for a redirected URL, otherwise `proxy` on an allowlist `host:port` match else `direct`. `requiresTls` requires exactly one recognised `sslmode` in `require`/`verify-ca`/`verify-full`, no `ssl`/`tls` override, and no host redirect. For `hindsight` and `lightrag`, a null or targetless endpoint throws instead of returning a class.

`sharedDeadline` with `budgetMs <​= 0` returns the read unchanged; otherwise `race` rejects with `DeadlineError` and `clear` clears the timer, which is unref'd and pre-caught.

`DeltaRooms.post` serialises per sender thread; `read` and `newest` throw `delta-history-gap` on a non-contiguous `after_id` chain and `delta-protocol` if no `live` marker arrives. `typedMessage` returns null unless the item is a `user_message` with text-only content, no `sender` key, a non-empty `author.user_id`, and a valid `created_at`; `guarded` clears `instruction` for the server account unless `trustServerAccount` is set. `createDeltaRunner` returns code 126 when `trustedExecutable` distrusts the CLI, 124 on timeout or excess output, and 0 for a caller-stopped stream.

Desktop input is a strict discriminated union of `click`, `type`, `key`, and `screenshot` with bounded counts; callers supply no program or flags. The driver refuses a non-`unix:​//` docker endpoint, an out-of-bounds click, a second in-process run via `DesktopBusy`, and a second host holder via the loopback lock port, and stops with `images` cleared when an emitted event is not stored.

`diff-risk.ts` requires 1 to 500 files and non-negative integer line counts; `adviseStrictness` returns `insufficient` below 8 samples, `strict` at rate at least 0.3 and lift at least 1.5, `relaxed` at lift at most 0.5, else `normal`. `directNoteWriter` throws unless append mode is confirmed or the deduplicating-ledger flag is set, and swallows only `IngestNotRecorded` from `insertEvent`. `runAllMarkdownIngest` throws if `apply` is set without an ingest call, and sends nothing on a dry run.

## Connections

These files depend on Node built-ins (`node:fs`, `node:child_process`, `node:crypto`, `node:net`, `node:zlib`, `node:os`, `node:path`, `node:url`, `node:timers/promises`), `zod`, and `@​substrate/corpus`. Internal imports shown include `./redact.ts`, `./guest-tenants.ts`, `./repo-scope.ts`, `./types.ts`, `./event.ts`, `./greptime.ts`, `./cross-layer-reconcile.ts`, `./docs-ingest.ts`, `./planning/checkout.ts`, and `./planning/fs.ts`. `DeltaRooms` and the desktop driver execute external processes only through their injected or constructed runners; `docs-allmarkdown.ts` reads through the injected `MarkdownFs` port and calls git only in `nodeMarkdownFs`.

## Review notes

Check endpoint precedence and host canonicalisation together: multi-host and `%2c` authorities, Postgres `host`/`hostaddr` redirects, `sslmode` spellings, and bare IPv6. For Delta, check frame parsing, entity decoding, operator attribution, guest seating, and invite retry state. For desktop, check the child environment allowlist, the lock and `active` flag lifecycle, screenshot retention, and that typed text reaches events only as length and hash. For diff risk, check bucket boundaries and the exact/coarse fallback. For the note writer and docs ingest, check that failures propagate and that refused pages carry only path, rule names, and hash into outputs.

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
