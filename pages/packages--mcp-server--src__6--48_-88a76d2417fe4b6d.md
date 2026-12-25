<!-- openwiki:v1 {"module":"packages/mcp-server/src (6/48)","sourcesHash":"c478f84a8d1fa962bdce1d0261723e86771de63789c6130ef75690431d2fb1ee","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/config.ts"]} -->
# packages/mcp-server/src (6/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase defines environment-derived configuration types and parsers for the MCP server in `packages/mcp-server/src/config.ts`.

## Interface

Exported constants and types include backend and service defaults such as `DOCS_BACKENDS`, `LightragConfig`, `TeiConfig`, `DatabendConfig`, `AndaConfig`, `AndaCognitionSettings`, `EmbedCacheSettings`, `RailwayHostingConfig`, `GreptimeConfig`, `SloNotifySettings`, `RagMachineSettings`, and the aggregate `SubstrateConfig`.

Exported functions include `resolveLightragQueryMode`, `lightragFromEnv`, `teiFromEnv`, `databendFromEnv`, `warehouseBriefFromEnv`, `warehouseMemoryMergeFromEnv`, `andaCognitionFromEnv`, `andaFromEnv`, `embedCacheFromEnv`, `resolveDocsBackend`, `docIndexEnabled`, `railwayHostingFromEnv`, `tokenEnvName`, `fabricModeEnvName`, `parseFabricConfig`, `tokenConfig`, `anonymousBridge`, `tokenedSurfaces`, `loadRagMachineSettings`, `assertGreptimeEnforceBoot`, `ConfigError`, and the beginning of `loadConfig`.

Within the shown code, `lightragFromEnv` is called by `resolveDocsBackend` and `railwayHostingFromEnv`; `parseGreptimeRecallMode` and `assertGreptimeEnforceBoot` are called at the start of `loadConfig`. No external call sites are shown.

## Contracts

Service parsers return `null` when their primary URL is unset or blank after trimming: `lightragFromEnv` requires `LIGHTRAG_URL`, `teiFromEnv` requires `TEI_URL`, `databendFromEnv` requires `DATABEND_URL`, `andaFromEnv` requires `ANDA_NEXUS_URL` or `ANDA_BRAIN_URL`, and `railwayHostingFromEnv` returns `null` when none of its tracked values resolves.

Trailing slashes are stripped from several service URLs. Optional API keys, models, projects, and similar fields are omitted from returned objects when absent or blank in the shown construction code.

Several modes fail closed to `off`: warehouse feature modes accept only `shadow` or `enforce`; the global Anda mode accepts only `shadow` or `enforce`; per-feature Anda modes follow the global mode when blank and otherwise accept `shadow`, `enforce`, or `off`; Anda cognition flags are true only for `on`.

`resolveDocsBackend` returns the fallback selected from `lightragFromEnv` when `SUBSTRATE_DOCS_BACKEND` is blank or unrecognised, and carries an unrecognised nonblank value as `rejected`. `docIndexEnabled` requires `docsBackend === "index"` and `docsBackendDefaulted === false`.

`parseFabricConfig` throws `ConfigError` for an unknown fabric mode, a malformed root fingerprint, an engaged mode without a root fingerprint, a malformed fabric URL, a URL that is not an origin-only HTTP(S) base, and non-loopback HTTP combined with `enforce`. `tokenConfig` throws `ConfigError` when a `SUBSTRATE_TOKEN_*` key names no known surface or when the same token value appears under two different surface variables.

Several internal `*OrRefuse` helpers convert parser results with `ok === false` into `ConfigError`. `readSkills`, `readEvmAnchor`, and `readSolana` instead collect validation problems into returned `problem` fields in the shown code. `readAnchorSignerSet` returns a null signer set plus a problem string for empty parsed sets and parser failures.

At the start of `loadConfig`, the Greptime recall mode is parsed and `assertGreptimeEnforceBoot` runs before the shown Greptime URL, database-endpoint, lease, token, docs-weight, desktop, ingest-root, planning-root, docs-backend, and cache settings are computed.

## Connections

`packages/mcp-server/src/config.ts` imports settings parsers and types from sibling modules covering analytics, fabric authentication, cognition, memory, planes, write guards, recall, Superset, SpacetimeDB, GPC, R2, admission, database endpoints, ingest, inventory, leases, NATS, legacy environment keys, Linear, Notion, retrieval, LightRAG, Railway, Hindsight, planning, steering, baselines, liveness, outboxes, event buffering, worktrees, repository scope, memory scope, presence, session shadowing, steering messaging and phases, HTIL, memory digests, lessons, court, checkpoints, events, loop health and budgets, failure modes, phase entry, programme graphs, dependencies, subgraphs, gate precedent, diff risk, insights, replay, verdicts, event schema, drills, attestation, streams, retention, acknowledgements, consumers, FSM contracts, crew loops, lease fencing, blackboards, delta rooms, huddles, guest tenants, capability routing, artefacts, skill lending, trust weighting, memory push, and UI cards.

It also imports from `@​substrate/ledger`, `@​substrate/corpus`, `@​substrate/observability`, and `node:crypto`.

## Review notes

Check that new environment variables are trimmed, case-normalised where applicable, and given explicit fallback behaviour consistent with neighbouring parsers. Check that invalid security-relevant settings either throw `ConfigError` or produce a carried `problem`/rejected value rather than silently widening access. Check token changes against duplicate-token and unknown-surface cases in `tokenConfig`. Check fabric changes against fingerprint, URL-shape, loopback, and `enforce` requirements in `parseFabricConfig`. Check new `SubstrateConfig` fields against the corresponding loader call and type import.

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
