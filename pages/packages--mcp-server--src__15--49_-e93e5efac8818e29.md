<!-- openwiki:v1 {"module":"packages/mcp-server/src (15/49)","sourcesHash":"2cba2dc7e532477ceb1680f5997583be60e0fafdcfd338132aae3a0f9b56c252","sourceSha":"6b96feacb20ffadc8ae5af5745dd79ae32d13246","sources":["packages/mcp-server/src/event.ts","packages/mcp-server/src/evm-anchor.ts","packages/mcp-server/src/extra-planes-analytics.ts","packages/mcp-server/src/extra-planes.ts","packages/mcp-server/src/fabric-auth.ts","packages/mcp-server/src/fabric-consumer.ts"]} -->
# packages/mcp-server/src (15/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` provides event normalisation and hash chaining, EVM anchor jobs and verification, optional analytics planes, fabric credential verification, and idempotent message consumption.

## Interface

- `packages/mcp-server/src/event.ts` exports `canonicalJson`, `sha256Hex`, `eventHash`, `hashRecord`, `normalizeEvent`, `verifyChain`, `inChainOrder`, `parseStoredLine`, `StoredEvent`, `normalizeIdentifier`, `typedFieldsOf`, `eventTypedFieldsFromEnv`, `deriveEventId`, `deriveBatchEventId`, `stampCorrelation`, `isLoopTransition`, `validateLoopTransition`, `loopTransitionOrdering`, `checkIdempotencyKey`, `checkReplayTs`, `orderedLeaves`, `headRecordsFromLeaves`, `compareToAnchoredHead`, `chainLeafCommitment`, `isUnchainedHtilEmission`, steering helpers including `steeringStateTransition`, `scopeRepoId`, `repoScopePrefix`, `steeringSessionPayload`, `nextSteeringSession`, and planning helpers `planningPathsOf` and `planningIngestTrigger`, plus error classes `InvalidEventError`, `IdempotencyRefusal`, and `LoopTransitionRefusal`.
- `packages/mcp-server/src/evm-anchor.ts` exports `guardChain`, `runEvmAnchorJob`, `verifyEvmAnchor`, `EVM_RPC_TIMEOUT_MS`, `EVM_SCAN_BLOCKS`, and the config, deps, result, and evidence types.
- `packages/mcp-server/src/extra-planes.ts` exports `composePublish` and `ExtraPlanes` with `start`, `snapshots`, `lagSources`, `withCdc`, `syncRound`, `startVectorSync`, and `stop`; `packages/mcp-server/src/extra-planes-analytics.ts` exports `Analytics` with `record`, `onEmbedded`, `driftEnabled`, `startSink`, `stop`, and `stats`.
- `packages/mcp-server/src/fabric-auth.ts` exports `canonicalJson`, `sha256Hex`, `ed25519Verify`, `verifyCertification`, `buildFabricView`, `loadBiscuitModule`, `setBiscuitModuleForTest`, `verifyFabricCredential`, `FabricViewCache`, `fabricViewCache`, `startedFabricViewCache`, `resolveFabricAuth`, `fabricModeFor`, `anyFabricModeOn`, `anyFabricModeEnforce`, and `FabricViewError`.
- `packages/mcp-server/src/fabric-consumer.ts` exports `FabricConsumer`, `Handler`, `ConsumeResult`, `FabricConsumerOptions`, and attempt and delay constants.

## Contracts

- `normalizeEvent` throws `InvalidEventError` for a non-object input, unknown surface or kind, empty summary, or unparseable `ts`; it cleans and truncates identifiers, branch, and summary, redacts and caps payload strings, replaces a payload over `MAX_PAYLOAD_BYTES` with a `_dropped` marker, truncates finite `step` to an integer or stores `null`, maps `actor` to `human` only when exactly `human`, and computes `hash` via `eventHash` over all fields except `hash`, including `prev`.
- Typed-field promotion occurs only when `extras.typedFields === true`, stamps `TYPED_FIELDS_MARKER` into the payload, and otherwise strips a caller-supplied marker; deterministic and batch ids are `evt_` plus 32 hex characters from `sha256Hex(canonicalJson(...))`.
- `checkIdempotencyKey` returns `null` for `undefined` or `null`, otherwise throws `IdempotencyRefusal` unless the value matches `IDEMPOTENCY_KEY_PATTERN`; `checkReplayTs` throws for a missing keyed replay `ts` or a string or numeric `ts` more than `REPLAY_MAX_FUTURE_MS` ahead.
- `validateLoopTransition` throws `LoopTransitionRefusal` on the first missing or invalid required payload field, phase, `seq`, `wall_ts`, or `schema_version`; `loopTransitionOrdering` returns `null` for non-transitions or unusable ordering fields.
- `verifyChain` recomputes each hash and compares each `prev` to the preceding hash, returning the first broken event id and reason; `inChainOrder` follows `prev` links and appends unlinked events at the end; `orderedLeaves` returns `null` for empty or non-string event ids, non-64-hex hashes, conflicting rows for one `seq`, or non-contiguous `seq` values from 0.
- `compareToAnchoredHead` first requires stored leaves to reproduce count, Merkle root, head id, and head hash, then reports `first-missing` or `first-differing`, including duplicate event ids and extra ledger events.
- `runEvmAnchorJob` writes an intent row before sending, counts `anchored`, `adopted`, `pending`, and `failed`, and returns a failed result instead of throwing from its outer handler; `verifyEvmAnchor` returns `unverified`, `pending`, `unanchored`, `mismatch`, or `anchored` evidence and sets `witnessed` only after witness agreement checks pass.
- `composePublish` awaits the primary, then the secondary, rethrowing a secondary failure only in `enforce` mode; `Analytics.record` returns without publishing when telemetry is off and increments `skipped` when Redpanda is absent.
- `buildFabricView` throws `FabricViewError` for root pin, certification, signature, window, metadata, registry, or list failures; `verifyFabricCredential` throws when the Biscuit module is not loaded, otherwise returns `accepted` or `refused` with a closed reason set, including `snapshot-stale` when age is over `maxSnapshotAgeS` or under -60 seconds.
- `FabricConsumer` throws `RangeError` for a non-positive-integer `maxAttempts`; `consume` claims and runs the handler inside `store.transaction`, returns `duplicate` without running the handler when the claim fails, retries with capped exponential backoff, and after all attempts writes one dead letter with a redacted error and returns `dead-lettered`.

## Connections

- `packages/mcp-server/src/event.ts` depends on `node:crypto`, `@​substrate/ledger`, `zod`, `./redact.ts`, `./event-seq.ts`, and `./types.ts`.
- `packages/mcp-server/src/evm-anchor.ts` depends on `@​substrate/ledger`, `./anchor-quorum.ts`, `./checkpoint-verify.ts`, `./greptime.ts`, `./planes/plane-kit.ts`, and `./redact.ts`.
- `packages/mcp-server/src/extra-planes.ts` and `packages/mcp-server/src/extra-planes-analytics.ts` depend on plane implementations under `./planes/`, `./embedding-sync.ts`, `./embedding-drift.ts`, `./cdc-relay.ts`, `./fabric-outbox.ts`, `./fabric/lag.ts`, `./fabric/status.ts`, `./vector-collections.ts`, `./recall-telemetry.ts`, and settings modules.
- `packages/mcp-server/src/fabric-auth.ts` depends on `node:crypto`, `node:fs`, `node:module`, `node:path`, `node:url`, `./types.ts`, and the `@​biscuit-auth/biscuit-wasm` package loaded via `createRequire`; `packages/mcp-server/src/fabric-consumer.ts` depends on `./fabric-outbox.ts` and `./redact.ts`.

## Review notes

- Check any change to `canonicalJson`, field sets, cleaning limits, redaction order, payload replacement, typed-field writeback, or id derivation, since these change stored bytes, hashes, and dedupe ids.
- Check `prev` handling, `inChainOrder` fork and cycle behaviour, leaf ordering, and Merkle inputs against duplicate, missing, and extra-row cases.
- Check EVM nonce reuse, adopt-before-send ordering, receipt polling, breaker use via `guardChain`, witness disagreement, and the distinction between read failures and `mismatch`.
- Check plane mode handling in `composePublish`, `withCdc`, `lagSources`, sync-loop overlap guards, and timer cleanup in `stop`.
- Check fabric snapshot freshness, registry binding, certification window, signer checks, cache monotonic-version guard, 1,000,000-byte fetch bound, and `resolveFabricAuth` mode precedence for `off`, `shadow`, `dual`, and `enforce`.
- Check consumer claim, handler, and dead-letter writes for transaction boundaries, attempt counting, and backoff capping.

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

- `packages/mcp-server/src/event.ts`
- `packages/mcp-server/src/evm-anchor.ts`
- `packages/mcp-server/src/extra-planes-analytics.ts`
- `packages/mcp-server/src/extra-planes.ts`
- `packages/mcp-server/src/fabric-auth.ts`
- `packages/mcp-server/src/fabric-consumer.ts`
