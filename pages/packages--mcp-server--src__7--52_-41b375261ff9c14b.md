<!-- openwiki:v1 {"module":"packages/mcp-server/src (7/52)","sourcesHash":"d1b7483bb8f696faef35c07e1a6ce04dfe4e5660c67acb9ec6f3bf367bb9f4f1","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/config.ts","packages/mcp-server/src/conformance-seed-run.ts"]} -->
# packages/mcp-server/src (7/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` builds the server's environment-derived configuration and provides an operator-run script that seeds hosted conformance data.

Interface

- `packages/mcp-server/src/config.ts` exports `loadConfig`, `tokenConfig`, `loadRagMachineSettings`, `loadFabricDataplaneSettings`, `bootFabricDataplane`, `loadCorpusSettings`, `loadDocsReflectSettings`, `loadReconcileSettings`, `loadCachePreloadSettings`, `loadEventBusSettings`, `loadAdmissionSettings`, `loadMentalModelConfig`, and `assertGreptimeEnforceBoot`. It also exports authentication helpers `surfaceForToken`, `readOperatorScopes`, `operatorScopeFor`, `isOperatorFor`, `isOperator`, `operatorSurfaces`, `unmappedBearer`, `isReviewToken`, `anonymousBridge`, and `tokenedSurfaces`, plus warning producers `configWarnings`, `swarmTokenWarnings`, `desktopConfigWarnings`, `hindsightConfigWarnings`, `sloConfigWarnings`, `memoryExpiryConfigWarnings`, `hashVersionConfigWarnings`, `memoryLifecycleConfigWarnings`, `eventIdempotencyConfigWarnings`, `skillsGovernanceConfigWarnings`, `requestPathConfigWarnings`, and `contextualRecallConfigWarnings`, alongside associated types, mode lists, bounds, and defaults.
- Within the given sources, `packages/mcp-server/src/conformance-seed-run.ts` is the only visible external caller, invoking `loadConfig()` with no arguments. That file exports nothing; it is a top-level executable that rejects arguments, runs migrations, registers contract, corpus, and state-mapping records, submits and evaluates two conformance tables, and prints a JSON summary.

Contracts

- `tokenConfig` throws `ConfigError` for a `SUBSTRATE_TOKEN_*` variable naming no surface in `SURFACES`, for a non-empty value on the anonymous surface, or for the same token value under two different variables; a repeat under one variable is one entry, and entries are split on commas and whitespace.
- `loadConfig` throws `ConfigError` when the Greptime enforce gate fails, cache preload is requested while the cache is disabled by configuration, the parsed port exceeds 65535, or any of the several `*OrRefuse` / `*ForBoot` helpers rejects its input. Some helpers instead carry a rejected value on the returned config and fall back: memory expiry and memory lifecycle fall back to `report`, hash version to `v1`, event idempotency and skills governance to `off`, and several numeric helpers fall back to defaults or clamped bounds.
- `loadFabricDataplaneSettings` throws when `SUBSTRATE_NATS` is not `off` and no valid `nats:​//` or `tls:​//` URL is present, and when `SUBSTRATE_NATS_STREAM_MAX_BYTES` is not a positive safe integer; `bootFabricDataplane` does not call `start` when the mode is `off`.
- `loadEventBusSettings` throws on a mode other than `on`/`off`, but returns `enabled: false` with an `offReason` when `on` is set and the cache endpoint is refused, unset, or the cache is off. Database endpoint loading throws in `enforce` policy for a `direct` class and for the cloud-URL cases coded in `refuseCloudUrl`; `parseRedisUrl` returns a `refused` result for a `direct` Redis endpoint rather than throwing.
- `isOperator` returns true for a run with no surface tokens, anonymous allowed, and no operator tokens; otherwise it requires the presented bearer to match `operatorTokens`, to also name a surface when any surface token exists, and that surface to be neither a swarm surface, a guest surface, nor `substrate`. `isReviewToken` returns false for a missing, empty, or unknown token and when no reviewer tokens are configured.
- `packages/mcp-server/src/conformance-seed-run.ts` exits 2 on arguments, on missing `SUBSTRATE_PG_URL`, on missing Greptime configuration, or on a missing index; it collects note-emit failures during registration and evaluation, prints the JSON result, and exits 1 if any emit failed.

Connections

- `packages/mcp-server/src/config.ts` (part 2 of 2 only) calls many sibling parsers and types not defined in the shown text, reads `process.env` by default, writes some warnings to `process.stderr`, uses SHA-256 digests with `timingSafeEqual` for token comparison, and uses path and home-directory helpers in `corpusMirrorDirOf`.
- `packages/mcp-server/src/conformance-seed-run.ts` imports from `config.ts`, `greptime.ts`, `loop-contract-registry.ts`, `loop-conformance.ts`, `loop-conformance-seed.ts`, `loop-conformance.fixtures.ts`, and `service.ts`, and calls `index.migrate()`, `index.contractRegistry()`, and `index.conformance()`.

Review notes

- Check that any new configuration variable is classified consistently as throw-at-boot, fall-back-with-rejected-value, or clamp, and that a corresponding warning function is exported if the rejected value must be reported.
- Check that error messages and warnings name variables or surfaces without printing token, URL, or credential values, except where the shown code deliberately quotes a non-credential mode or path value.
- Check token changes against `isOperator`, `operatorSurfaces`, and `unmappedBearer` together: surface attribution, swarm/guest/`substrate` exclusion, and the no-surface-tokens case interact.
- Check numeric parsing per variable rather than by analogy, since the shown helpers differ on blank input, fractional input, and out-of-range input.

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

- `packages/mcp-server/src/config.ts`
- `packages/mcp-server/src/conformance-seed-run.ts`
