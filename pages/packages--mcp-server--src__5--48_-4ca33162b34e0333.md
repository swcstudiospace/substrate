<!-- openwiki:v1 {"module":"packages/mcp-server/src (5/48)","sourcesHash":"6fdabcdc08171f2daec09d4831214927e44b35cfb19a5c7a2dfefdf46149cbca","sourceSha":"affd89186974e332051bc73284587a1ff6cda136","sources":["packages/mcp-server/src/canary-parity.ts","packages/mcp-server/src/capability-routing.ts","packages/mcp-server/src/capsule.ts","packages/mcp-server/src/cdc-relay.ts","packages/mcp-server/src/checkpoint-verify.ts","packages/mcp-server/src/clickhouse-migrations.ts","packages/mcp-server/src/cognition-runtime.ts","packages/mcp-server/src/cognition-settings.ts","packages/mcp-server/src/confidence-calibration.ts"]} -->
# packages/mcp-server/src (5/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` computes recall parity, capability routing, memory-capsule serialization, CDC relaying, checkpoint verification, ClickHouse migration checks, and in-process cognition monitoring.

## Interface

`packages/mcp-server/src/canary-parity.ts` exports `IntentParity` and `parityByIntent(golden, answers, k)`. `packages/mcp-server/src/capability-routing.ts` exports `CAPABILITY_*` constants, `CapabilityProfile`, `CapabilitySettings`, `parseCapabilityMode`, `parseCapabilityRegistry`, `requirementsOf`, `missingCapabilities`, `routeFor`, `Routing`, `RankedSurface`, `claimVerdict`, and `ClaimVerdict`. `packages/mcp-server/src/capsule.ts` exports `CapsuleError`, capsule constants and types, `isTombstone`, `parseCapsuleRecord`, `sha256Bytes`, `exportCapsule`, `importCapsule`, `tombstoneCapsule`, payload parsers, and event builders. `packages/mcp-server/src/cdc-relay.ts` exports `CDC_TOPIC_PREFIX`, `CdcSubjectError`, `CdcPublishError`, `topicForSubject`, `keyForPayload`, `redpandaPublisher`, `cdcLagMs`, and `dedupingConsumer`. `packages/mcp-server/src/checkpoint-verify.ts` exports status/config/deps/result types, `CheckpointVerifyError`, `verifyCheckpoint`, and `verifyEventAnchor`. `packages/mcp-server/src/clickhouse-migrations.ts` exports `ClickHouseMigration`, `CLICKHOUSE_MIGRATIONS`, and `migrationProblem`. `packages/mcp-server/src/cognition-runtime.ts`, `packages/mcp-server/src/cognition-settings.ts`, and `packages/mcp-server/src/confidence-calibration.ts` export `CognitionRuntime`, `anyCognition`, `loadCognitionSettings`, `CalibrationTracker`, `CALIBRATION_MIN_SAMPLES`, and `armBelief`. No external callers are shown in the given sources.

## Contracts

`parityByIntent` skips rows without `intent`, groups rows in first-seen intent order, omits planes whose answer state is not `ok` or whose expected set is empty, deduplicates expected IDs, slices result IDs at `k`, counts missing query results, and omits intents with no scored stores. `parseCapabilityRegistry` returns a failure `ParseOutcome` for invalid JSON, non-object roots, unknown surfaces, extra fields, invalid capability tokens, oversized capability lists, or non-number/string limits; valid capabilities are deduplicated and sorted. `requirementsOf` applies the same token and size rules, and `routeFor` excludes undeclared guest surfaces from `undeclared`. `claimVerdict` succeeds when requirements are empty or fully held.

`exportCapsule` rejects empty and oversized inputs, duplicate IDs, invalid records, and content whose hash does not match, then sorts entries by `id`. `importCapsule` validates UTF-8, canonical JSON, manifest fields, record count, strict ID order, `records_sha256`, content hashes, and the Merkle root, returning `{ok:false,error}` for `CapsuleError`. `tombstoneCapsule` rejects unknown IDs and emits tombstones preserving `id` and `content_hash`, `created_at`, `count`, and `root_digest`.

`topicForSubject` accepts only `fabric.<​table>.<​op...>` subjects with lowercase token characters. `redpandaPublisher` throws `CdcPublishError` unless the plane result is `ok`. `dedupingConsumer` records a dedupe key only after its handler succeeds and evicts the oldest key beyond capacity.

`verifyCheckpoint` and `verifyEventAnchor` throw `CheckpointVerifyError` for invalid references/configurations, missing events, mismatched returned events, and, for the former, non-checkpoint payloads; other outcomes return `anchored`, `pending`, `unanchored`, `unverified`, or `mismatch`. `migrationProblem` returns the first violated migration rule as a string or `null`. `CalibrationTracker.observe` ignores non-finite or out-of-range beliefs; cognition runtime entry points catch dependency failures and return `null`, an empty list, or partial reports according to their function bodies.

## Connections

`packages/mcp-server/src/canary-parity.ts` depends on `anda/reliability.ts`, `brief-recall-intent.ts`, and `canary-golden.ts`. `packages/mcp-server/src/capability-routing.ts` depends on `repo-scope.ts` types and `types.ts`. `packages/mcp-server/src/capsule.ts` depends on `@​substrate/ledger`, `event.ts`, `memory-record.ts`, `memory-policy.ts`, and `types.ts`. `packages/mcp-server/src/cdc-relay.ts` depends on `fabric-outbox.ts` and `planes/redpanda.ts`. `packages/mcp-server/src/checkpoint-verify.ts` depends on `@​substrate/ledger`, `event.ts`, `greptime.ts`, `anchor-quorum.ts`, `evm-anchor.ts`, `redact.ts`, `session-events.ts`, and `types.ts`. `packages/mcp-server/src/clickhouse-migrations.ts` depends on `recall-telemetry.ts` and `planes/clickhouse.ts`. The cognition files depend on Nexus, consolidation, calibration, memory-class, plan-hint, reinforcement, settings, and plane-mode modules named in their imports.

## Review notes

Check changes to ordering, slicing at `k`, deduplication, token limits, exact-key validation, canonical-byte comparisons, digest/root recomputation, and strict ID ordering. Verify that CDC failures remain thrown, dedupe keys are not recorded after handler failure, and checkpoint chain-read failures remain `unverified` rather than `mismatch`. Check migration inverse-pair rules and expand-only restrictions. For cognition changes, check feature-gated early returns, counter updates after failures, scheduled-reinforcement mutation, and calibration verdict thresholds.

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

- `packages/mcp-server/src/canary-parity.ts`
- `packages/mcp-server/src/capability-routing.ts`
- `packages/mcp-server/src/capsule.ts`
- `packages/mcp-server/src/cdc-relay.ts`
- `packages/mcp-server/src/checkpoint-verify.ts`
- `packages/mcp-server/src/clickhouse-migrations.ts`
- `packages/mcp-server/src/cognition-runtime.ts`
- `packages/mcp-server/src/cognition-settings.ts`
- `packages/mcp-server/src/confidence-calibration.ts`
