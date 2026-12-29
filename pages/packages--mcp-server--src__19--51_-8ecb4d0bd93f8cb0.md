<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/51)","sourcesHash":"a0bd0dd214ba13e03799811ecfe53b3fc422b64f1bb6532f1809d76bbca6e8f3","sourceSha":"971a65ee15b8fdfa765dd0306f0c222e444e309a","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (19/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the second half of the environment-variable registry in `packages/mcp-server/src/flag-registry.ts`, listing flag specifications across index, cache, brief, recall, docs, warehouse, admission, observability, VPS, host, client, and harness planes and providing lookups over that registry.

## Interface

Exported names visible in this part are `registeredNames(): ReadonlySet<​string>`, `unregisteredSettings(env): string[]`, `flagByName(name): FlagSpec | undefined`, `policyFlags(): FlagSpec[]`, and `findUnregistered(reads): EnvRead[]`, together with the continued `FLAGS` entries they operate on. Each entry carries `name`, `kind`, `plane`, `default`, `allowed`, `unset`, and `readBy`, plus optional `doc`, `documented`, `status`, and `policy` fields containing `safe`, `enforcing`, `step`, `rollback`, `evidence`, and `manual`. No callers of the exported functions are shown in this part; the `readBy` values are string fields naming consumers such as `mcp-server/config.ts`, `mcp-server/index-sweep.ts`, and `observability/config.ts`.

## Contracts

`registeredNames` builds a `Set` from every `FLAGS` name plus every member of `FLAG_FAMILIES`, so duplicates collapse. `flagByName` looks up an exact name in `FLAG_INDEX`, a `Map` constructed from `FLAGS`, and returns `undefined` for a missing name. `unregisteredSettings` returns only names from `Object.keys(env)` that start with `SUBSTRATE_`, are not in `registeredNames()`, and do not match any `REGISTRY_EXEMPT` entry. `policyFlags` returns, in registry order, the flags whose `policy` is not `undefined`. `findUnregistered` excludes exempt names, then checks `template`-form reads against family prefixes from `FLAG_FAMILIES` and all other reads against the registered name set. None of the five functions in this part throws; unmatched lookups yield `undefined` or an empty result.

## Connections

The code in this part depends on `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and the types `FlagSpec` and `EnvRead`, whose definitions are not shown here. Entry fields reference documentation paths such as `docs/memory-governance.md`, `docs/data-planes.md`, and `docs/runbooks/index-archive.md`, and consumer paths under `mcp-server/`, `observability/`, `scripts/`, `cli/`, `collectors/`, `host/`, and `infra/vps/`.

## Review notes

When adding or changing an entry, check that its `name` does not collide with an existing `FLAGS` name or family member, since `registeredNames` and `FLAG_INDEX` silently collapse or overwrite duplicates, and that `readBy`, `allowed`, `unset`, `documented`, and `doc` remain consistent with each other. Check whether a new runtime read needs a registry row, a `FLAG_FAMILIES` prefix or member, or a `REGISTRY_EXEMPT` entry, because `findUnregistered` treats those cases differently. For entries with a `policy`, keep `safe`, `enforcing`, `step`, `rollback`, and any `evidence` thresholds aligned; several evidence items in this part are marked `proposed: true`. Note entries marked `status: "legacy"`, `"unread"`, or `"shell"` when judging whether a flag is actually consumed as its fields describe.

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

- `packages/mcp-server/src/flag-registry.ts`
