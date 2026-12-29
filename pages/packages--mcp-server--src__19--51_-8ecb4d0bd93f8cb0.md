<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/51)","sourcesHash":"2251e47b5c1b358e0a00b7524ff8e8697855dd556807224c17138a820a2d7e6c","sourceSha":"ced5ee01e5ac29110fb32c89ba7cb2315867fc1e","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (19/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` continues a catalogue of environment-variable flags and provides helpers for looking flags up and detecting unregistered settings.

## Interface

The visible portion continues the `FLAGS` array with entries carrying `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, plus optional `doc`, `status`, and `policy` fields. Entry kinds shown include `number`, `path`, `toggle`, `mode`, `secret-ref`, `string`, and `list`, grouped under plane comments including index, cache, brief, recall, memory, docs, warehouse, admission, observability, vps, host, clients, and harness.

Exported functions in the visible portion:

- `registeredNames(): ReadonlySet<​string>` collects every `FLAGS` entry name and every member of `FLAG_FAMILIES`.
- `unregisteredSettings(env): string[]` returns `SUBSTRATE_`-prefixed keys from `env` that are neither registered nor in `REGISTRY_EXEMPT`.
- `flagByName(name): FlagSpec | undefined` looks up an exact name in `FLAG_INDEX`.
- `policyFlags(): FlagSpec[]` returns, in `FLAGS` order, entries whose `policy` is not `undefined`.
- `findUnregistered(reads): EnvRead[]` returns reads that are neither exempt, registered, nor covered by a family prefix.

No call sites for these exported functions are shown in the visible portion. The `readBy` fields record strings naming consumers of individual environment variables, not callers of these helpers.

## Contracts

`registeredNames()` uses a `Set`, so duplicate flag or family-member names collapse to one entry. `FLAG_INDEX` is built with `new Map(FLAGS.map(...))`; if duplicate names existed in `FLAGS`, the later entry would determine the `flagByName()` result. `flagByName()` returns `undefined` for a missing name rather than throwing in the visible code.

`unregisteredSettings()` filters only keys starting with `SUBSTRATE_`, excludes names in `registeredNames()` and `REGISTRY_EXEMPT`, and returns names only. `findUnregistered()` first excludes any read whose name is exempt; for `form === "template"` reads it checks membership in the set of `FLAG_FAMILIES` prefixes, and for other forms it checks membership in `registeredNames()`.

The visible functions do not parse, clamp, validate, or apply environment values. Behaviour described in entry fields such as `allowed`, `unset`, and `policy.step` is recorded text in this file; the enforcement code for those behaviours is not shown here. Some `policy` objects record `safe`, `enforcing`, `step`, `rollback`, `evidence`, and `manual` fields, and some evidence entries record series, labels, comparator, threshold, `minSamples`, `window`, `needs`, and `proposed` values.

## Connections

The visible code depends on `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, `FlagSpec`, and `EnvRead`, whose definitions are not in the visible portion. Internally, `unregisteredSettings()` and `findUnregistered()` call `registeredNames()`, and `flagByName()` reads the module-level `FLAG_INDEX`.

Entry `readBy` strings most frequently name `mcp-server/config.ts`, with others naming files such as `mcp-server/index-sweep.ts`, `mcp-server/ledger-settings.ts`, `mcp-server/brief-profile.ts`, `mcp-server/recall-snapshot.ts`, `observability/config.ts`, `collectors/spool.ts`, `host/main.ts`, and various `scripts/` files.

## Review notes

When adding or renaming an entry, check for duplicate `name` values, because `registeredNames()` hides duplicates while `FLAG_INDEX` keeps only one lookup result. Check that `readBy`, `documented`, and `doc` agree with the change, and that entries marked `documented: false` or with a `status` such as `legacy`, `shell`, or `unread` are intentional.

For `findUnregistered()`, verify that literal reads, template/prefix reads, family members, and `REGISTRY_EXEMPT` entries are classified as intended; an exempt name is excluded before either name or prefix checks. For `policyFlags()`, confirm that only entries intended to carry promotion policy have a `policy` object and that registry order is preserved.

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
