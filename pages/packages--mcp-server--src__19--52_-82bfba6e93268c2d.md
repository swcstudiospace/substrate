<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/52)","sourcesHash":"595686a26bc9c2e128ecce542efc14c0df78d25fc1b2a4de7b9b5c988e85e8bf","sourceSha":"de9a709de0a170cbbb852d871c5ac17060e77f25","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (19/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` continues the environment-flag registry and provides lookups and drift checks over the registered names.

## Interface

The seen portion defines the tail of the `FLAGS` array and exports `registeredNames()`, `unregisteredSettings(env)`, `flagByName(name)`, `policyFlags()`, and `findUnregistered(reads)`. Each `FLAGS` entry records `name`, `kind`, `plane`, `default`, `allowed`, `unset`, and `readBy`, with optional `documented`, `doc`, `policy`, and `status` fields. The `readBy` values name the consuming files recorded for each flag, covering planes including index, cache, brief, recall, memory, docs, warehouse, admission, observability, vps, host, clients, and harness. No callers of the exported helper functions are shown in this part. `FLAG_INDEX` is an internal `ReadonlyMap` built from `FLAGS`.

## Contracts

`registeredNames()` returns a `Set` containing every `FLAGS` name plus every member of every entry in `FLAG_FAMILIES`. `unregisteredSettings(env)` returns only keys that start with `SUBSTRATE_`, are absent from that set, and are not named in `REGISTRY_EXEMPT`; it returns names only. `flagByName(name)` returns the exact-name `FlagSpec` from `FLAG_INDEX`, or `undefined` when absent. `policyFlags()` returns, in registry order, the flags whose `policy` field is not `undefined`. `findUnregistered(reads)` excludes reads named in `REGISTRY_EXEMPT`; for `form === "template"` it checks the name against family prefixes, and for other forms it checks against `registeredNames()`. The helpers shown return empty arrays, empty sets, or `undefined` for non-matches and do not throw in the seen code.

## Connections

The helpers depend on `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and the `FlagSpec` and `EnvRead` types, none of which are defined in this part. Flag entries reference readers across `packages/mcp-server/src`, including `config.ts`, `index-sweep.ts`, `ledger-settings.ts`, `cache.ts`, `service.ts`, planning, dataplane, recall, docs, railway, Anda, corpus, observability, host, collectors, CLI, and scripts paths as recorded in each `readBy` field. Several entries also record documentation paths in their `doc` fields.

## Review notes

When adding a flag, check that its `name` is unique, because `FLAG_INDEX` is built with `new Map(FLAGS.map(...))` while `registeredNames()` collapses duplicates into a set. Keep `readBy`, `default`, `allowed`, and `unset` consistent with the recorded consumer, and add a `policy` object only where promotion behaviour is intended, since `policyFlags()` selects solely on that field. For composed environment names, check both the family `members` used by `registeredNames()` and the family `prefix` used by `findUnregistered()` for template reads, and check `REGISTRY_EXEMPT` before treating an unlisted `SUBSTRATE_` name as drift.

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
