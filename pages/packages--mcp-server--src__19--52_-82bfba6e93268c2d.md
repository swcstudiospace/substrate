<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/52)","sourcesHash":"aa47663cb96966618a8c442df8866cb2f63549e812c1ec9e19d5952a380150a1","sourceSha":"a3e06a414ea0e9d192b583167092a56d46f6406c","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (19/52)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` continues the flag registry data and provides lookup and drift-detection helpers over it.

## Interface

- The visible data is a continuation of the `FLAGS` array. Each entry records `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `doc`, `status`, and `policy` fields. Entries in this slice cover the `index`, `cache`, `brief`, `recall`, `memory`, `docs`, `warehouse`, `admission`, `observability`, `vps`, `host`, `clients`, and `harness` planes.
- `registeredNames(): ReadonlySet<​string>` collects every `FLAGS` entry name plus every member of every entry in `FLAG_FAMILIES`.
- `unregisteredSettings(env): string[]` takes an environment record and returns matching names.
- `flagByName(name: string): FlagSpec | undefined` returns the registry row for an exact name, or `undefined`.
- `policyFlags(): FlagSpec[]` returns the subset of `FLAGS` entries that have a `policy` field, in array order.
- `findUnregistered(reads: readonly EnvRead[]): EnvRead[]` returns the subset of the supplied reads that it classifies as unregistered.

No callers of these exported functions are shown in this slice. The `readBy` fields inside entries are registry data naming reader locations such as `mcp-server/config.ts`, `mcp-server/index-sweep.ts`, `observability/config.ts`, `host/main.ts`, `collectors/spool.ts`, and `scripts/verify.ts`.

## Contracts

- `registeredNames()` builds a new `Set` on each call, first from `FLAGS` names and then from `FLAG_FAMILIES` members.
- `unregisteredSettings()` only considers keys starting with `SUBSTRATE_`. It excludes names present in `registeredNames()` and names present in `REGISTRY_EXEMPT`. It operates on `Object.keys(env)`, so it returns names without reading values.
- `flagByName()` is backed by `FLAG_INDEX`, a `Map` constructed once from `FLAGS` as `[flag.name, flag]` pairs. Lookup is by exact map key.
- `policyFlags()` uses `FLAGS.filter(...)` on `flag.policy !== undefined`, preserving `FLAGS` order.
- `findUnregistered()` first excludes reads whose `name` is in `REGISTRY_EXEMPT`. For a read with `form === "template"`, it keeps the read when its `name` is not among the `FLAG_FAMILIES` prefixes. For any other form, it keeps the read when its `name` is not in `registeredNames()`.
- The `unset`, `allowed`, `step`, `rollback`, and `manual` texts are string fields inside the registry entries in this slice; the slice itself contains no code that acts on those strings.

## Connections

- This slice references `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, `FlagSpec`, and `EnvRead`, none of which are defined in the visible portion.
- `FLAG_INDEX` is constructed in this slice from `FLAGS`.
- Entries record documentation pointers in `doc`, for example `docs/data-planes.md`, `docs/memory-governance.md`, `docs/observability.md`, `docs/docs-search-ingest.md`, and `docs/runbooks/databend-warehouse.md`.
- Entries record reader locations in `readBy` across server, observability, host, collector, CLI, script, and infra paths; the code at those locations is not shown here.

## Review notes

- Check duplicate `FLAGS` names: `registeredNames()` collapses duplicates in a `Set`, while `FLAG_INDEX` construction from pairs would keep only one value per key for `flagByName()`.
- Check any new name against three separate mechanisms visible here: a `FLAGS` row, a `FLAG_FAMILIES` member or prefix, and `REGISTRY_EXEMPT`. Different helpers consult different combinations of those lists.
- Check new template-form reads against `FLAG_FAMILIES` prefixes, since `findUnregistered()` treats `form === "template"` differently from other forms.
- Remember that `unregisteredSettings()` only scans `SUBSTRATE_`-prefixed environment keys, although `FLAGS` in this slice also contains non-prefixed names such as `DRAGONFLY_URL`, `HINDSIGHT_URL`, `TEI_URL`, and `OTEL_EXPORTER_OTLP_ENDPOINT`.
- When editing an entry, verify consistency among `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, `documented`, and `doc`, and check whether a `policy` field is present, since that alone determines inclusion in `policyFlags()`.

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
