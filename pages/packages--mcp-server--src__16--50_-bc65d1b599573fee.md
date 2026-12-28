<!-- openwiki:v1 {"module":"packages/mcp-server/src (16/50)","sourcesHash":"bc6f7ef531b81c4fe477c031eb0e2fb4d9b7382ea9f2a6c28f8721d75886ee38","sourceSha":"84bbdea8ee991650bc1e376679bd39b18d9a6321","sources":["packages/mcp-server/src/fabric-auth.ts","packages/mcp-server/src/fabric-consumer.ts","packages/mcp-server/src/fabric-outbox.ts","packages/mcp-server/src/fabric.ts","packages/mcp-server/src/failure-modes.ts","packages/mcp-server/src/flag-registry-scan.ts"]} -->
# packages/mcp-server/src (16/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` implements fabric credential verification, transactional outbox and consumer messaging, unified-fabric status types, failure-pattern matching, and environment-read scanning.

## Interface

- `packages/mcp-server/src/fabric-auth.ts` exports `FabricMode`, `FABRIC_MODES`, `FabricConfig`, `fabricModeFor`, `anyFabricModeOn`, `anyFabricModeEnforce`, `canonicalJson`, `sha256Hex`, `ed25519Verify`, `verifyCertification`, `buildFabricView`, `FabricViewError`, `FabricPrincipalView`, `FabricView`, `loadBiscuitModule`, `setBiscuitModuleForTest`, `verifyFabricCredential`, `FabricVerifyResult`, `FabricRefusalReason`, `FabricViewCache`, `fabricViewCache`, `startedFabricViewCache`, `FabricAudit`, `FabricResolution`, and `resolveFabricAuth`. Within the shown code, `resolveFabricAuth` calls `verifyFabricCredential`, `FabricViewCache.refresh` calls `buildFabricView`, and `buildFabricView` calls `verifyCertification`, `canonicalJson`, `sha256Hex`, and `ed25519Verify`.
- `packages/mcp-server/src/fabric-consumer.ts` exports `Handler`, `ConsumeResult`, `FabricConsumerOptions`, `DEFAULT_MAX_ATTEMPTS`, `DEFAULT_BASE_DELAY_MS`, `DEFAULT_MAX_DELAY_MS`, and `FabricConsumer.consume`.
- `packages/mcp-server/src/fabric-outbox.ts` exports `FabricTx`, `OutboxMessage`, `PendingRow`, `DeadLetter`, `FabricStore`, `PendingLag`, `StoredMessage`, `Publish`, `DrainOptions`, `DrainReport`, `DEFAULT_DRAIN_BATCH`, `FabricOutbox` with `enqueue`, `drainOnce`, `lag`, `pendingBySubject`, `deadLetterCount`, `existing`, and `transaction`, plus `MemoryFabricStore`, `PostgresFabricStore`, `postgresFabricTx`, and `OutboxRecord`.
- `packages/mcp-server/src/fabric.ts` in the shown portion exports only types including `LightRagStatus`, `FabricDeps`, `FabricStatus`, `Optimization`, `ComplianceCheck`, and `ComplianceReport`, plus `REINDEX_COVERAGE_THRESHOLD`.
- `packages/mcp-server/src/failure-modes.ts` exports `FAILURE_ACTION`, `FAILURE_SESSION`, `FAILURE_WINDOW`, `FAILURE_MESSAGE_MAX`, `FAILURE_CLASSES`, `failureModesFromEnv`, `normaliseMessage`, `patternKeyOf`, `parseFailure`, `foldLibrary`, and `preflight` with related types.
- `packages/mcp-server/src/flag-registry-scan.ts` exports `ENV_NAME_PREFIXES`, `EnvRead`, `EnvReadForm`, `stripComments`, `scanSource`, `scanFiles`, and `envReadSources`.

## Contracts

`canonicalJson` throws `TypeError` for non-finite numbers and non-JSON values, sorts object keys recursively, and emits no whitespace. `verifyCertification` returns `false` for wrong version or domain, malformed timestamps, wrong key or signature lengths, fingerprint mismatches, or purposes other than exactly `snapshot-signing` then `biscuit-root`. `buildFabricView` throws `FabricViewError` with a specific `reason` for unpinned or mismatched roots, invalid certification, certification window failure, unsigned or incorrectly signed snapshots, future snapshots over 60 seconds ahead, malformed registries, duplicate principals, invalid snapshot lists, and unbound registry data when `requireRegistryBinding` is true. `verifyFabricCredential` returns `refused` results with enumerated reasons, checks snapshot age before parsing the token, throws if the Biscuit module is not loaded, and returns `accepted` only after principal, status, revocation, surface, operation, expiry, authorizer, and scope-ceiling checks pass. `resolveFabricAuth` returns legacy results unchanged when no mode is on, requires a credential or view decision path under `enforce`, audits under `shadow` and `dual`, and refuses fabric-class failures under `dual` or `enforce`.

`FabricConsumer` throws `RangeError` unless `maxAttempts` is a positive integer. `consume` claims and runs the handler inside one `store.transaction`, returns `duplicate` without running the handler when the claim is false, retries failures with capped exponential backoff, then writes one redacted dead letter and returns `dead-lettered` instead of throwing for handler failure. `FabricOutbox.enqueue` throws `TypeError` for empty `dedupeKey` or `subject` or non-JSON-serializable payload, and returns `false` for an existing dedupe key. `drainOnce` throws `RangeError` unless `batch` is a positive integer, records publish failures on rows, counts claim-time sheds separately from failures, and leaves unreached or failed rows pending.

`parseFailure` returns `{ ok: false, problem }` for unknown class, short messages, malformed identifiers, or messages with under three letters after normalisation. `foldLibrary` skips rows without `failure.record` action, pattern, known class, and normalised text, and counts the same pattern, graph, and node once. `preflight` returns at most five hits and requires a tool match, a phase count of at least two, or text overlap of at least 0.4.

## Connections

`packages/mcp-server/src/fabric-auth.ts` depends on `node:crypto`, `node:fs`, `node:module`, `node:path`, `node:url`, `SURFACES` and `Surface` from `packages/mcp-server/src/types.ts`, the `@​biscuit-auth/biscuit-wasm` package resolved at runtime, and HTTP reads from `${config.url}/v1/revocation-snapshot` and `/v1/registry`. `packages/mcp-server/src/fabric-consumer.ts` depends on `FabricStore` and `FabricTx` from `packages/mcp-server/src/fabric-outbox.ts` and `redact` from `packages/mcp-server/src/redact.ts`. `packages/mcp-server/src/fabric-outbox.ts` depends on the `SQL` type from `bun` and `redact`. `packages/mcp-server/src/fabric.ts` imports types from `packages/mcp-server/src/railway.ts`. `packages/mcp-server/src/failure-modes.ts` depends on `node:crypto`, `envFlag`, `contentWords`, `jaccard`, and `redact`. `packages/mcp-server/src/flag-registry-scan.ts` depends on `node:fs`, `node:path`, and `Bun.Glob`.

## Review notes

Check any change to certification, snapshot, or Biscuit verification against the exact refusal reasons, check order, 60-second future bound, snapshot-age handling, and registry-binding behaviour for `enforce`. Check `FabricViewCache` changes for the monotonic version guard, future-dated view exception, single in-flight refresh, 5-second fetch timeout, 1,000,000-byte body bound, and unchanged view after failed refresh. Check outbox changes for parity between `MemoryFabricStore` and `PostgresFabricStore`, peek versus claim paging, shed-cursor resumption, deadline handling, and whether failures increment `attempts` or use `recordShedDeferral`. Check consumer changes for claim-plus-handler atomicity and single dead-letter writes. Check scanner changes for new read forms, prefix additions to `ENV_NAME_PREFIXES`, comment stripping, and exclusion of `packages/mcp-server/src/flag-registry.ts`.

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

- `packages/mcp-server/src/fabric-auth.ts`
- `packages/mcp-server/src/fabric-consumer.ts`
- `packages/mcp-server/src/fabric-outbox.ts`
- `packages/mcp-server/src/fabric.ts`
- `packages/mcp-server/src/failure-modes.ts`
- `packages/mcp-server/src/flag-registry-scan.ts`
