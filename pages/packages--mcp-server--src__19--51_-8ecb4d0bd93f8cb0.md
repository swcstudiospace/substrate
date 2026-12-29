<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/51)","sourcesHash":"26d40fc8dd811a9842fbf22cfe42c61aadd4936dc328454f413b1084c819084c","sourceSha":"132f81c6b5033d0cbfadae5b6f767ea890d3d96a","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (19/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` is a registry of environment-variable specifications plus helpers for detecting unregistered configuration names.

## Interface

The excerpt ends the `FLAGS` array and exports five functions; no call sites for them are shown.

- `registeredNames(): ReadonlySet<​string>` collects every `FLAGS[].name` and every member of every `FLAG_FAMILIES` entry.
- `unregisteredSettings(env)` returns keys of `env` that start with `SUBSTRATE_`, are not in `registeredNames()`, and match no `REGISTRY_EXEMPT` entry name. It returns names only.
- `flagByName(name): FlagSpec | undefined` looks up `FLAG_INDEX`, a `Map` built from `FLAGS` as `name -> flag`.
- `policyFlags(): FlagSpec[]` returns the `FLAGS` entries whose `policy` field is not `undefined`, in array order.
- `findUnregistered(reads: readonly EnvRead[])` returns reads that are not exempt and, for `form === "template"`, whose name is not a `FLAG_FAMILIES` prefix, or otherwise whose name is not in `registeredNames()`.

Each visible `FLAGS` entry is an object literal with `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `doc`, `policy`, and `status` fields. Entries in this part cover the index, brief, cache, recall, memory, docs, warehouse, admission, observability, vps, host, clients, and harness planes.

## Contracts

`registeredNames()` deduplicates through a `Set`, so duplicate row names or family members collapse. `FLAG_INDEX` is built with `new Map(FLAGS.map(...))`, so for duplicate names the later entry wins the `flagByName` lookup. `unregisteredSettings()` only examines `SUBSTRATE_`-prefixed keys; entries such as `DRAGONFLY_URL`, `HINDSIGHT_URL`, and `TEI_URL` in the array are outside that prefix test. `findUnregistered()` excludes any read whose name is in `REGISTRY_EXEMPT`, then applies the template/prefix test or the literal-name test based on `read.form`.

The `allowed`, `unset`, `doc`, and `policy` values are data recorded on each row; this excerpt contains no parsing, clamping, or enforcement of the variables themselves. Rows with a `policy` object record fields including `safe`, `enforcing`, `step`, `rollback`, `evidence`, and `manual`.

## Connections

This code depends on identifiers not defined in the excerpt: `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and the `FlagSpec` and `EnvRead` types.

Recorded `readBy` values point mainly at `mcp-server/config.ts` and at plane-specific files such as `mcp-server/index-sweep.ts`, `mcp-server/ledger-settings.ts`, `mcp-server/brief-profile.ts`, `mcp-server/recall-snapshot.ts`, `mcp-server/cache.ts`, `mcp-server/railway.ts`, `observability/config.ts`, `host/main.ts`, and files under `collectors/`, `scripts/`, `cli/`, and `infra/vps/`. Recorded `doc` values reference files under `docs/` and some paths under `packages/mcp-server/test/` and `infra/vps/`.

## Review notes

When adding or renaming a row, check for duplicate `name` values, since `registeredNames()` hides them and `FLAG_INDEX` keeps only the last. When adding a run-time-composed read, check that its prefix appears in `FLAG_FAMILIES` or the name in `REGISTRY_EXEMPT`, otherwise `findUnregistered()` reports it. When adding an exempt name, note that both `unregisteredSettings()` and `findUnregistered()` consult `REGISTRY_EXEMPT` but only `unregisteredSettings()` is restricted to `SUBSTRATE_`-prefixed keys. Verify `readBy`, `documented`, and `doc` stay consistent with the row, and review any `policy.evidence` entries for their `series`, `labels`, comparator, threshold, `minSamples`, and `window` values.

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
