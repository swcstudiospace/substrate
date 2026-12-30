<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/52)","sourcesHash":"8bd6a965ed083b3ff01b824638e639056f18578a9ff3b9e273b40373d051869c","sourceSha":"62dc9c670bcbad5f286a043834ead03dbf434b79","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (19/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` defines the later entries of an environment-flag registry and helper functions for querying registered flags and detecting unregistered reads.

## Interface

- `registeredNames()` builds a `Set` from every `FLAGS` entry name plus every member of every `FLAG_FAMILIES` entry.
- `unregisteredSettings(env)` returns keys of `env` that start with `SUBSTRATE_`, are not in `registeredNames()`, and match no `REGISTRY_EXEMPT` entry name.
- `flagByName(name)` returns the `FlagSpec` for an exact name from `FLAG_INDEX`, or `undefined`.
- `policyFlags()` returns, in `FLAGS` order, entries whose `policy` property is not `undefined`.
- `findUnregistered(reads)` returns `EnvRead` items that are neither exempt nor registered, using family prefixes for `template` reads and exact names otherwise.
- No external callers of these exports are shown in this part.

## Contracts

- Each registry entry shown records `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`; some also record `doc`, `status`, or a `policy` object.
- `FLAG_INDEX` is constructed as a `Map` from `FLAGS` by name, so `flagByName` is an exact-name map lookup.
- `policy` objects, when present, record `safe`, `enforcing`, `step`, `rollback`, `evidence`, and sometimes `manual`; `evidence` items record metric series, comparators, thresholds, sample minimums, windows, and `proposed` flags where present.
- The `unset`, `allowed`, and `policy` fields are recorded strings and objects in this registry; this part does not contain the parsing or enforcement code that acts on them.

## Connections

- The helpers depend on `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, `FLAG_INDEX`, and the `FlagSpec` and `EnvRead` types; their definitions are not shown in this part except for `FLAG_INDEX`.
- Entry `readBy` fields name consumers across planes, most frequently `mcp-server/config.ts`, plus files such as `mcp-server/index-sweep.ts`, `mcp-server/ledger-settings.ts`, `mcp-server/brief-profile.ts`, `mcp-server/railway.ts`, and various `scripts/`, `collectors/`, `host/`, and `observability/` paths.
- Entries span the `index`, `cache`, `brief`, `recall`, `memory`, `docs`, `warehouse`, `admission`, `observability`, `vps`, `host`, `clients`, and `harness` planes.

## Review notes

- Check that a new flag name is unique, because `registeredNames()` uses a `Set` and `FLAG_INDEX` uses a `Map` keyed by name.
- When adding or renaming a family prefix or member, verify both `registeredNames()` and the `template` branch of `findUnregistered(reads)`.
- When adding an exemption, verify it is excluded by both `unregisteredSettings(env)` and `findUnregistered(reads)`.
- When editing `default`, `allowed`, `unset`, `readBy`, or `policy` fields, check the named `readBy` consumers, since this part records those values without enforcing them.
- When adding a `policy`, confirm the entry should appear in `policyFlags()` output and preserve registry ordering if order matters to callers.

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
