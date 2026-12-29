<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/51)","sourcesHash":"87ad434482ad0910baef0ed4f2d87e74271cc45c45ce041802e9b3b8b8d330ac","sourceSha":"b5ab868bdd2204b290ffb43151854344c0cdf4d5","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (19/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` continues the environment-variable registry and provides lookups over the full registry for detecting unregistered configuration.

## Interface

The registry rows shown each record `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `doc`, `status`, and `policy` fields. Rows in this part cover planes including `index`, `cache`, `brief`, `recall`, `memory`, `docs`, `warehouse`, `admission`, `observability`, `vps`, `host`, `clients`, and `harness`, and kinds including `toggle`, `mode`, `number`, `string`, `path`, `list`, and `secret-ref`.

Exported functions visible here are `registeredNames()`, `unregisteredSettings(env)`, `flagByName(name)`, `policyFlags()`, and `findUnregistered(reads)`. No call sites for these functions are shown in this part. The rows' `readBy` strings name consumers of individual variables, most frequently `mcp-server/config.ts`, plus files such as `mcp-server/index-sweep.ts`, `mcp-server/ledger-settings.ts`, `observability/config.ts`, `corpus/src/slo.ts`, `cli/corpus/index.ts`, `host/main.ts`, and `scripts/verify.ts`.

## Contracts

`registeredNames()` returns a `ReadonlySet<​string>` built from every `FLAGS` row name plus every member of every entry in `FLAG_FAMILIES`. `flagByName(name)` returns the `FlagSpec` stored for an exact name in `FLAG_INDEX`, or `undefined`; `FLAG_INDEX` is constructed with `new Map(FLAGS.map((flag) => [flag.name, flag]))`. `policyFlags()` returns, in registry order, only rows where `policy !== undefined`.

`unregisteredSettings(env)` inspects `Object.keys(env)`, keeps names starting with `SUBSTRATE_`, and excludes names present in `registeredNames()` or `REGISTRY_EXEMPT`; it returns names only. `findUnregistered(reads)` excludes exempt exact names, then for `form === "template"` checks the name against the set of `FLAG_FAMILIES` prefixes, and otherwise checks it against `registeredNames()`.

Some rows carry a `policy` object with `safe`, `enforcing`, `step`, `rollback`, `evidence`, and sometimes `manual` fields; some `evidence` entries include `id`, `stat`, numerator/denominator series and labels, `comparator`, `threshold`, `unit`, `minSamples`, `window`, `needs`, `rationale`, and `proposed`. These are data recorded in the registry rows, not behaviour implemented in the code shown here.

## Connections

This part references `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, `FlagSpec`, and `EnvRead`, whose definitions are not shown in this part. Within the shown code, `FLAG_INDEX` is derived solely from `FLAGS`, and the lookup functions combine `FLAGS`, `FLAG_FAMILIES`, and `REGISTRY_EXEMPT` without importing anything in the visible text.

## Review notes

Check duplicate row names carefully: `registeredNames()` deduplicates through a `Set`, while the `Map` construction for `FLAG_INDEX` would keep only one entry for a repeated name. When adding a variable, verify whether it needs a row, a `FLAG_FAMILIES` member or prefix, or a `REGISTRY_EXEMPT` entry, and remember that `unregisteredSettings` only considers `SUBSTRATE_`-prefixed keys while `findUnregistered` applies its exact-name and template-prefix rules differently. Also check that `allowed`, `default`, and `unset` strings remain consistent with each other, that `documented` and any `doc` value are updated together, and that any new `policy` block has complete `safe`/`enforcing`/`step`/`rollback` data and well-formed evidence entries.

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
