<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/50)","sourcesHash":"39c722025be199d1f8298e78ab1f358c46b461eff16a5054dbde9e0f10279bab","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (18/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` holds the continuation of a flag registry table and lookup helpers that detect environment names not present in that registry.

## Interface

The fragment shows registry rows as object literals with fields including `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `doc`, `status`, and `policy` fields. Exported functions visible here are `registeredNames()`, which returns a `ReadonlySet<​string>` built from registry row names and family members; `unregisteredSettings(env)`, which returns `string[]`; `flagByName(name)`, which returns `FlagSpec | undefined`; `policyFlags()`, which returns `FlagSpec[]`; and `findUnregistered(reads)`, which returns `EnvRead[]`. Within this fragment, `registeredNames()` is called by `unregisteredSettings()` and `findUnregistered()`, and the non-exported `FLAG_INDEX` map is used by `flagByName()`. No external call sites are shown in this part.

## Contracts

`registeredNames()` adds every `FLAGS` entry name and every member of every `FLAG_FAMILIES` entry into a new `Set`. `FLAG_INDEX` is constructed as a `Map` from `FLAGS` name-to-row pairs, and `flagByName()` performs `FLAG_INDEX.get(name)`. `unregisteredSettings(env)` inspects only keys starting with `SUBSTRATE_`, excludes names in `registeredNames()` and names matching `REGISTRY_EXEMPT`, and returns the remaining key names. `policyFlags()` returns, in registry iteration order, only rows where `policy !== undefined`. `findUnregistered(reads)` excludes reads whose name is exempt; for reads with `form === "template"` it keeps those whose name is not a family prefix, and for other reads it keeps those whose name is not in `registeredNames()`.

## Connections

The code in this fragment depends on `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and the types `FlagSpec` and `EnvRead`, whose definitions are not shown in this part. Registry rows contain string fields naming reader locations and documentation paths, but those are data fields in the rows rather than imports or calls shown here.

## Review notes

Check that new registry rows use a unique `name`, because `FLAG_INDEX` is built directly from name-to-row pairs while `registeredNames()` deduplicates into a set. Check changes to `FLAG_FAMILIES` prefixes and members together, since template-form reads are judged against prefixes while other reads are judged against individual names. Check `REGISTRY_EXEMPT` handling in both `unregisteredSettings()` and `findUnregistered()`, and confirm `unregisteredSettings()` still limits its scan to `SUBSTRATE_`-prefixed keys.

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
