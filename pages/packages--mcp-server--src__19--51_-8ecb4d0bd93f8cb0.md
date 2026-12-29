<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/51)","sourcesHash":"595686a26bc9c2e128ecce542efc14c0df78d25fc1b2a4de7b9b5c988e85e8bf","sourceSha":"ee95de59e7da90912375654a543bcf9520470d44","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (19/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` continues the central registry of environment-variable flags and provides lookup and drift-detection helpers over the complete registry.

## Interface

Exported from `packages/mcp-server/src/flag-registry.ts`:

- `registeredNames(): ReadonlySet<​string>` — builds a set from every `FLAGS` entry name plus every member of every `FLAG_FAMILIES` entry.
- `unregisteredSettings(env): string[]` — returns names from the supplied environment object not recognised by the registry.
- `flagByName(name): FlagSpec | undefined` — returns the registry row for an exact name, or `undefined`, via the internal `FLAG_INDEX` map built from `FLAGS`.
- `policyFlags(): FlagSpec[]` — returns, in registry order, the rows whose `policy` field is defined.
- `findUnregistered(reads): EnvRead[]` — returns the subset of supplied reads that the registry does not account for.

The visible rows are data literals with `name`, `kind`, `plane`, `default`, `allowed`, `unset`, and `readBy` fields, and optionally `documented`, `doc`, `status`, and a `policy` object containing `safe`, `enforcing`, `step`, `rollback`, `evidence`, and `manual` fields. No call sites for the exported functions are shown in this part.

## Contracts

- `registeredNames` deduplicates through a `Set`; duplicate flag names or family members collapse to one entry.
- `unregisteredSettings` only considers keys starting with `SUBSTRATE_`. A key is returned only when it is absent from `registeredNames()` and no `REGISTRY_EXEMPT` entry has the same name. Only names are returned.
- `flagByName` performs an exact `Map.get`; there is no prefix, case-folding, or fallback lookup in the shown code.
- `policyFlags` preserves `FLAGS` order and includes a row solely on `flag.policy !== undefined`.
- `findUnregistered` first excludes any read whose name matches `REGISTRY_EXEMPT`. For reads with `form === "template"` it checks the name against the set of `FLAG_FAMILIES` prefixes; for all other forms it checks against the full registered-name set. Matching reads are excluded, non-matching reads are returned unchanged.
- The `unset`, `allowed`, `step`, `rollback`, and `manual` strings in individual rows are recorded registry text; the helpers shown do not parse or enforce those values.

## Connections

- All helpers depend on three in-file collections whose definitions are outside this part: `FLAGS`, `FLAG_FAMILIES`, and `REGISTRY_EXEMPT`, plus the `FlagSpec` and `EnvRead` types.
- `registeredNames` is reused internally by both `unregisteredSettings` and `findUnregistered`, so changes to what it collects affect both.
- The rows in this part span the `index`, `cache`, `brief`, `recall`, `memory`, `docs`, `warehouse`, `admission`, `observability`, `vps`, `host`, `clients`, and `harness` planes, and their `readBy` fields name consumers across `packages/mcp-server/src`, other packages, scripts, CLI, collectors, host, and infra files.

## Review notes

- When adding a flag, check that its name is unique: `FLAG_INDEX` is built with `new Map(FLAGS.map(...))`, so a later duplicate name silently replaces the earlier row for `flagByName`, while `registeredNames` hides the duplication.
- Check interaction with `FLAG_FAMILIES` and `REGISTRY_EXEMPT` whenever a name, prefix, or exemption changes, because `findUnregistered` treats literal names, family members, template prefixes, and exemptions differently.
- Keep `readBy`, `documented`, and `doc` consistent with the row being added or moved; the helpers do not validate those fields.
- For rows carrying `policy`, verify the `evidence` array shape against other policy rows, since `policyFlags` only tests for presence and does not validate contents.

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
