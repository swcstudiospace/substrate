<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/51)","sourcesHash":"0cc2ed481be66109b7a1976880e0f81c5d2e2ad9bd23b1187f584b41aa79cf90","sourceSha":"a3ca0bece40bc04d64bf9be3e91187023b8aa1f8","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (19/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` contains the tail of a flag registry and helpers for looking up registered names and detecting unregistered environment reads.

## Interface

The visible source exports four functions:

- `registeredNames(): ReadonlySet<​string>` — builds a `Set` from every `FLAGS` entry's `name` plus every member of every entry in `FLAG_FAMILIES`.
- `unregisteredSettings(env: Readonly<​Record<​string, string | undefined>>): string[]` — returns keys of `env` that start with `SUBSTRATE_`, are not in `registeredNames()`, and are not named by any `REGISTRY_EXEMPT` entry.
- `flagByName(name: string): FlagSpec | undefined` — returns `FLAG_INDEX.get(name)`, where `FLAG_INDEX` is a non-exported `Map` built from `FLAGS`.
- `policyFlags(): FlagSpec[]` — returns, in registry order, the `FLAGS` entries whose `policy` field is not `undefined`.
- `findUnregistered(reads: readonly EnvRead[]): EnvRead[]` — returns the subset of `reads` that are neither exempt nor registered, distinguishing literal names from template prefixes.

The visible registry entries are object literals with fields such as `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `doc`, `policy`, and `status` fields. Entries in this part span planes including `index`, `cache`, `brief`, `recall`, `docs`, `warehouse`, `admission`, `observability`, `vps`, `host`, `clients`, and `harness`.

## Contracts

`registeredNames()` deduplicates through a `Set`, so duplicate flag names or duplicate family members collapse to one entry. `FLAG_INDEX` is constructed with `new Map(FLAGS.map(...))`, so if two entries shared a name, the later one would be the value returned by `flagByName()` while `registeredNames()` would still contain the name once. `flagByName()` performs an exact-name `Map` lookup and returns `undefined` for unknown names; it does not throw in the visible code.

`unregisteredSettings()` filters only on the `SUBSTRATE_` prefix, registered membership, and exemption by exact `entry.name`; it returns names only and does not inspect values beyond key enumeration. `findUnregistered()` first drops any read whose `name` matches a `REGISTRY_EXEMPT` name, then for `form === "template"` checks the name against the set of `FLAG_FAMILIES` prefixes, and for other forms checks it against `registeredNames()`. Neither function validates `kind`, `allowed`, `default`, or `unset` values; in the visible code those fields are carried as data and are not parsed. A `policy` object, when present, is data containing fields such as `safe`, `enforcing`, `step`, `rollback`, `evidence`, and `manual`; the only behaviour the visible code derives from it is inclusion in `policyFlags()`.

## Connections

The visible code depends on `FLAGS`, `FLAG_FAMILIES` (using each family's `members` and `prefix`), `REGISTRY_EXEMPT` (using each entry's `name`), and the types `FlagSpec` and `EnvRead`, whose definitions are not in the visible part. `FLAG_INDEX` is derived locally from `FLAGS`. Registry entries carry `readBy` and `doc` strings naming consumer files and documentation paths, but the visible code does not import or call those consumers.

## Review notes

Check name uniqueness when adding entries, since duplicates are silently collapsed by the `Set` and overwritten in the `Map`. Check that adding a name to a family expands `registeredNames()` and template-prefix matching but does not make `flagByName()` or `policyFlags()` return it. Verify template reads use the exact family `prefix` value and that literal reads use the exact registered `name`, because both checks are exact string membership tests. Confirm exemption changes in both predicates: `unregisteredSettings()` only applies to `SUBSTRATE_`-prefixed keys, whereas `findUnregistered()` has no prefix filter and exempts by `read.name` before the template/literal branch. When editing `allowed`, `unset`, `doc`, or `policy` text, note that the visible lookup logic is unaffected except that adding or removing the `policy` field changes `policyFlags()` membership.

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
