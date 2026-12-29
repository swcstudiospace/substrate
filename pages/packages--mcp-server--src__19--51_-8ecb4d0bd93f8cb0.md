<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/51)","sourcesHash":"ec03dea379a986230b65fad27521c533908b9fd9e63cf119f6ead929d0649b5b","sourceSha":"44567369514c06bfb4c9172b4cf0995e7397d2ad","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (19/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` continues a registry of environment-variable flag rows and provides lookup and unregistered-name detection helpers over that registry.

## Interface

Exported from the visible part of `packages/mcp-server/src/flag-registry.ts`:

- `registeredNames(): ReadonlySet<​string>` — collects every `FLAGS` row name plus every member of every `FLAG_FAMILIES` entry.
- `unregisteredSettings(env: Readonly<​Record<​string, string | undefined>>): string[]` — returns names from `env`.
- `flagByName(name: string): FlagSpec | undefined` — looks up a row in `FLAG_INDEX`.
- `policyFlags(): FlagSpec[]` — returns rows whose `policy` field is not `undefined`.
- `findUnregistered(reads: readonly EnvRead[]): EnvRead[]` — returns reads failing its registration checks.

The visible part also defines the non-exported `FLAG_INDEX: ReadonlyMap<​string, FlagSpec>`. No call sites for these exports are shown in this part. Most registry rows carry `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented` fields; some also carry `doc`, `policy`, or `status` fields.

## Contracts

`registeredNames` builds a new `Set` from `FLAGS` row names and `FLAG_FAMILIES` members. `unregisteredSettings` filters `Object.keys(env)` to keys starting with `SUBSTRATE_`, excluding names in `registeredNames()` and names matching a `REGISTRY_EXEMPT` entry by exact `name` equality, and returns only those key strings. `FLAG_INDEX` is constructed once as `new Map(FLAGS.map((flag) => [flag.name, flag]))`, so `flagByName` is an exact-name `Map` lookup and returns `undefined` otherwise. `policyFlags` uses `Array.filter`, preserving registry order. `findUnregistered` drops reads whose `name` matches a `REGISTRY_EXEMPT` entry, then for `read.form === "template"` checks the name against the set of `FLAG_FAMILIES` prefixes, and for other forms checks it against `registeredNames()`.

## Connections

The helpers in `packages/mcp-server/src/flag-registry.ts` depend on `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, `FlagSpec`, and `EnvRead`, none of which are defined in the visible part. Registry rows contain string fields naming readers in `readBy` and documents in `doc`; those are data fields in the rows, not imports or calls shown in this part.

## Review notes

Check whether additions or renames keep `FLAGS` names, `FLAG_FAMILIES` members and prefixes, and `REGISTRY_EXEMPT` entries consistent, because all three are consulted together. Check the `template` branch of `findUnregistered` separately from the literal-name branch, since a template read is validated against family prefixes only. Check duplicate `FLAGS` names: `registeredNames` collapses them in a `Set`, while `FLAG_INDEX` construction from an array of pairs would retain only one entry per key. Check `policyFlags` when adding, removing, or moving a `policy` object, since ordering follows `FLAGS` order.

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
