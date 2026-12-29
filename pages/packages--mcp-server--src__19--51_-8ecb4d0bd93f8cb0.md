<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/51)","sourcesHash":"8a5d2b124b0600ce1d0a51168683355248f2627e61069e654d630131f6a1e114","sourceSha":"153bc0b4c9d00f748a31786ff495d0e8f575f06e","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (19/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` is the second half of a registry of environment-variable flags, recording each flag's metadata and providing lookups that detect unregistered settings.

## Interface

Exported names visible in this part are five functions. `registeredNames()` returns a `ReadonlySet<​string>` built from every `FLAGS` row name plus every member of every `FLAG_FAMILIES` entry. `unregisteredSettings(env)` takes a read-only env record and returns the names of `SUBSTRATE_`-prefixed keys that are neither registered nor listed in `REGISTRY_EXEMPT`. `flagByName(name)` returns the `FlagSpec` for an exact name or `undefined`, via the module-local `FLAG_INDEX` map built from `FLAGS`. `policyFlags()` returns, in registry order, the rows whose `policy` field is defined. `findUnregistered(reads)` takes `EnvRead` entries and returns those whose name is neither exempt nor, for `form === "template"`, a known family prefix, nor otherwise a registered name. Within this fragment, `registeredNames()` is called by `unregisteredSettings` and `findUnregistered`; no external callers are shown. Each flag row itself carries `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `doc`, `policy`, and `status` fields; `readBy` is a string naming the consuming file or files, not a code reference resolved here.

## Contracts

The functions enforce only set-membership and lookup behaviour: `registeredNames` deduplicates through a `Set`, `flagByName` relies on `Map` construction from `FLAGS` (so a later duplicate name would replace an earlier one in the index while collapsing in the set), and `findUnregistered` treats exempt names as always passing, template reads as passing only when their prefix matches a family prefix, and all other reads as passing only when the exact name is registered. `unregisteredSettings` returns names only and filters on the `SUBSTRATE_` prefix. The `allowed`, `unset`, `default`, and `policy` fields (including `policy.safe`, `enforcing`, `step`, `rollback`, `evidence`, and `manual`) are stored strings and objects in this fragment; no code here parses env values, clamps numbers, or applies the described fallbacks, so those behaviours, if they occur, occur in the `readBy` consumers not shown. Rows span the `index`, `server`, `brief`, `cache`, `recall`, `docs`, `warehouse`, `admission`, `observability`, `vps`, `host`, `clients`, and `harness` planes, with kinds including `mode`, `toggle`, `number`, `string`, `list`, `path`, and `secret-ref`.

## Connections

This part depends on `FLAGS` (whose start is in the unseen first part), `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and the `FlagSpec` and `EnvRead` types, none of whose declarations are visible here. The `readBy` strings name consumers across the server, CLI, collectors, host, scripts, and infra files, and the optional `doc` fields name documentation paths, but those are data recorded in the rows rather than imports in this fragment.

## Review notes

When adding or renaming a flag, check for duplicate `name` values in `FLAGS`, since the map index and the name set handle duplicates differently from a list. Verify the new name is not also covered by a `FLAG_FAMILIES` member or a `REGISTRY_EXEMPT` entry in ways that would make `findUnregistered` or `unregisteredSettings` misclassify real reads, and that template-style reads use a prefix present in `FLAG_FAMILIES`. Check that `kind`, `plane`, `default`, `allowed`, and `unset` are mutually consistent as data, that `readBy` names the files that actually read the variable, and that `documented` and `doc` agree with each other. For rows carrying a `policy`, check the `evidence` entries' series, labels, thresholds, and sample floors as data, since flipping behaviour depends on consumers reading them. Confirm any new `SUBSTRATE_` variable read elsewhere either gets a row here, joins a family, or is exempted, because that is the drift these functions report.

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
