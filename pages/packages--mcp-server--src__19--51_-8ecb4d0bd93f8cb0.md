<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/51)","sourcesHash":"fca31307da176b84073c2ffc37cd713190cfb5d8a280edca47a6e7b1f229a09d","sourceSha":"828a225425c2bb0df7d70f8c86053a8c2b027e0c","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (19/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` records environment-variable specifications and provides helpers for checking names against that registry.

## Interface

Exported functions in the shown part:

- `registeredNames(): ReadonlySet<​string>` — collects every `FLAGS` row name plus every member of every `FLAG_FAMILIES` entry.
- `unregisteredSettings(env): string[]` — returns `SUBSTRATE_`-prefixed keys of `env` that are neither registered names nor in `REGISTRY_EXEMPT`.
- `flagByName(name): FlagSpec | undefined` — looks up an exact name in `FLAG_INDEX`, a `Map` built from `FLAGS`; misses return `undefined`.
- `policyFlags(): FlagSpec[]` — returns the `FLAGS` rows whose `policy` field is not `undefined`, preserving registry order.
- `findUnregistered(reads: readonly EnvRead[]): EnvRead[]` — returns reads that are not exempt and, by form, not in the registered-name set (literal reads) or not in the family-prefix set (template reads).

No call sites for these functions are shown in this part. Row fields such as `readBy` and `doc` are recorded metadata naming reader locations and documents; they are data in the rows, not callers of the exports.

## Contracts

- Each shown row carries `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `doc`, `policy`, and `status`. Kinds shown include `number`, `toggle`, `mode`, `list`, `path`, `string`, and `secret-ref`; planes include `index`, `cache`, `brief`, `recall`, `docs`, `warehouse`, `observability`, `clients`, and `harness`.
- `registeredNames` uses a `Set`, so duplicate row names or repeated family members collapse to one entry.
- `FLAG_INDEX` is built with `new Map(FLAGS.map(...))`; if two rows shared a name, only one row would be retrievable by `flagByName`, which this code does not guard against.
- `unregisteredSettings` only considers keys starting with `SUBSTRATE_`; other keys are ignored regardless of registration.
- `findUnregistered` treats exempt names as always passing, and template reads are checked against family `prefix` values rather than full registered names.

## Connections

The shown code depends on identifiers defined outside this part: the `FLAGS` array, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and the `FlagSpec` and `EnvRead` types. No imports are shown in this part.

## Review notes

- Check new rows for duplicate `name` values, since both the name set and `FLAG_INDEX` silently collapse them.
- When adding a variable, confirm it lands in the right category: a row, a family member, a family prefix for template reads, or `REGISTRY_EXEMPT` — `flagByName` only resolves actual rows, not family members or exempt names.
- Verify `form: "template"` reads use a registered family prefix; literal reads must match a full registered name.
- Preserve field completeness per row, and note that reordering `FLAGS` changes the order returned by `policyFlags`.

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
