<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/50)","sourcesHash":"361aa42e8f947cd21dd19e79c5eb1da3cc2793c1f6fe52f607a05332234ef2d1","sourceSha":"b8ec845e012b572cb67725b5b4a9e2e95450cca9","sources":["packages/mcp-server/src/confidence-calibration.ts","packages/mcp-server/src/config-error.ts","packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides in-process confidence scoring for recall sources and loads the server's environment-derived configuration in `packages/mcp-server/src`.

## Interface

- `packages/mcp-server/src/confidence-calibration.ts` exports `CalibrationReport`, `CALIBRATION_MIN_SAMPLES` (`30`), `CalibrationTracker` with `observe(source, belief, outcome)` and `report()`, and `armBelief(arm)`. No caller of these is shown in the provided sources.
- `packages/mcp-server/src/config-error.ts` exports `ConfigError`, an `Error` subclass whose constructor sets `name` to `"ConfigError"`. `packages/mcp-server/src/config.ts` (part 1 of 2) re-exports it.
- `packages/mcp-server/src/config.ts` exports numerous defaults, types, and `*FromEnv`/`resolve*`/`parse*` functions, including `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, `andaFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `readEvmAnchor`, `tokenEnvName`, `fabricModeEnvName`, `parseFabricConfig`, and the `SubstrateConfig` type. Within the shown code, `resolveDocsBackend` and `railwayHostingFromEnv` call `lightragFromEnv`, and `railwayHostingFromEnv` also reads the LightRAG helpers; no external call sites are shown.

## Contracts

- `CalibrationTracker.observe` silently returns for non-finite `belief` or `belief` outside `[0, 1]`; otherwise it accumulates count, squared error `(belief - outcome) ** 2`, belief sum, and outcome sum per `source`. `report()` returns entries sorted by source name, with `brier` as mean squared error and means as sum divided by count. Verdict is `unknown` when `samples <​ 30`, `well-calibrated` when `brier <​= 0.15`, `poor` when `brier > 0.25`, otherwise `fair`. `armBelief` returns `alpha / (alpha + beta)` with no range check in the shown code.
- Several configuration readers return `null` when their primary URL variable is unset or blank after trimming: `lightragFromEnv` (`LIGHTRAG_URL`), `teiFromEnv` (`TEI_URL`), `databendFromEnv` (`DATABEND_URL`), `andaFromEnv` (neither `ANDA_NEXUS_URL` nor `ANDA_BRAIN_URL`), and `railwayHostingFromEnv` (when nothing relevant is set). URLs have trailing slashes stripped. Numeric fields are passed through `boundedInt` with stated defaults and bounds, for example LightRAG query timeout `1_000..240_000`, TEI timeout `100..120_000` and batch `1..512`, and embed-cache TTL `60..2_592_000`.
- Mode parsing is fail-off in several places: `warehouseFeatureMode` and the Anda global/feature modes map anything other than the named values to `off`; `resolveLightragQueryMode` returns `{ mode: null, rejected: true }` for an unrecognised value; `resolveDocsBackend` returns the `LIGHTRAG_URL`-derived default plus the raw rejected string for an unknown `SUBSTRATE_DOCS_BACKEND`. `docIndexEnabled` is true only when `docsBackend === "index"` and `docsBackendDefaulted` is false.
- Other parsers fail by throwing `ConfigError`: `parseFabricConfig` throws for an unknown fabric mode, a root fingerprint that is not 64 hex characters, an engaged mode without a fingerprint, an invalid or non-origin-only `SUBSTRATE_FABRIC_URL`, and non-loopback `http:` while any mode is `enforce`. The `*OrRefuse` helpers in `config.ts` throw `ConfigError` wrapping the parser's `problem` for repository scope, memory scope, subscription/shadow/skill-lending seeds, capability registry, artefact settings, FSM bindings, crew phase requirements, guest tenants, and dataplane surface/runner names; `sessionBlobDirOrRefuse` throws for a non-absolute `SUBSTRATE_SESSION_BLOB_DIR`.
- `readEvmAnchor`, `readSolana`, and `readSkills` instead collect problems into a `problem`/`signerSetProblem` field on the returned object rather than throwing in the shown code.

## Connections

- `packages/mcp-server/src/confidence-calibration.ts` and `packages/mcp-server/src/config-error.ts` have no imports in the shown sources.
- `packages/mcp-server/src/config.ts` imports from many sibling modules, including `./analytics-settings.ts`, `./fabric-auth.ts`, `./cognition-settings.ts`, `./memory-quota.ts`, `./planes/plane-kit.ts`, `./dataplane/catalogue/spec.ts`, `./ledger-settings.ts`, `./planes/cloud-settings.ts`, `./write-guard.ts`, `./recall-enhance.ts`, and numerous phase-specific settings modules, plus `@​substrate/ledger`, `@​substrate/corpus`, `@​substrate/observability`, `node:crypto`, `node:path`, and `node:fs`. Only part 1 of 2 was provided, so later definitions and callers are not described here.

## Review notes

- Check boundary changes in `CalibrationTracker.report`: the `30`-sample threshold, the inclusive `0.15` bound, and the exclusive `0.25` bound, plus alphabetical ordering.
- When touching any env parser, preserve its individual failure style: return-`null`, fail-to-`off` with a `rejected` value, collected `problem` field, or thrown `ConfigError`; these differ per function above.
- Verify that new fields on `SubstrateConfig` are actually populated by `loadConfig`, which is not in the shown portion.
- Check that `belief` validation in `observe` is not bypassed by new callers, since out-of-range and non-finite values are silently dropped.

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

- `packages/mcp-server/src/confidence-calibration.ts`
- `packages/mcp-server/src/config-error.ts`
- `packages/mcp-server/src/config.ts`
