<!-- openwiki:v1 {"module":"packages/mcp-server/src (19/51)","sourcesHash":"07a51ab2b9d509c3b4228546ce03960ec2cd9889560e2a7abcebd9db2b927b11","sourceSha":"2e168771ed03f36187a080ff64730a5858cc56e0","sources":["packages/mcp-server/src/flag-registry.ts"]} -->
# packages/mcp-server/src (19/51)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src/flag-registry.ts` is the continuation of a registry of environment-variable specifications and the lookup helpers that query that registry.

## Interface

The visible portion of `packages/mcp-server/src/flag-registry.ts` continues the `FLAGS` array and exports `registeredNames()`, `unregisteredSettings(env)`, `flagByName(name)`, `policyFlags()`, and `findUnregistered(reads)`; it also defines the non-exported `FLAG_INDEX` map.

Each visible registry row is an object literal with fields such as `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `doc`, `policy`, and `status` fields. Rows in this portion have `kind` values including `mode`, `number`, `toggle`, `path`, `secret-ref`, `string`, and `list`, and `plane` values spanning `index`, `server`, `brief`, `cache`, `recall`, `docs`, `warehouse`, `admission`, `observability`, `vps`, `host`, `clients`, and `harness`. Some rows carry a `policy` object with `safe`, `enforcing`, `step`, `rollback`, `evidence`, and sometimes `manual` fields; `evidence` items where present are objects with `id`, `stat`, optional `numerator` and `denominator`, `comparator`, `threshold`, `unit`, `minSamples`, `window`, `needs`, `rationale`, and `proposed`.

`readBy` values are strings naming other files, for example `mcp-server/index-sweep.ts`, `mcp-server/config.ts`, `mcp-server/ledger-settings.ts`, `observability/config.ts`, and `scripts/verify.ts`.

## Contracts

`registeredNames()` returns a `ReadonlySet<​string>` built by adding every `FLAGS` row `name` and then every member of every entry in `FLAG_FAMILIES`. `unregisteredSettings(env)` returns the keys of `env` that start with `SUBSTRATE_`, are not in that set, and do not match any `REGISTRY_EXEMPT` entry by `name`; it returns names only.

`flagByName(name)` returns `FLAG_INDEX.get(name)`, where `FLAG_INDEX` is a `ReadonlyMap` constructed from `FLAGS` as `[flag.name, flag]` pairs, so an unknown name yields `undefined`. `policyFlags()` returns the `FLAGS` rows whose `policy` is not `undefined`, in array order.

`findUnregistered(reads)` excludes reads whose `name` is in `REGISTRY_EXEMPT`, then keeps a read when its form is `template` and its `name` is not among the `FLAG_FAMILIES` prefixes, or when its form is not `template` and its `name` is not in `registeredNames()`.

The visible code contains no parsing, clamping, or validation of environment values; `allowed`, `default`, and `unset` are stored as strings on each row.

## Connections

The helpers depend on the `FLAGS` array, `FLAG_FAMILIES`, and `REGISTRY_EXEMPT`, and on the `FlagSpec` and `EnvRead` types; their definitions are not in the visible portion. No imports are shown in this portion.

## Review notes

When changing a row, check consistency of `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented` against the other rows, and check whether `policy.evidence` entries keep the same field shape. Note that duplicate row names would collapse to a single entry in `FLAG_INDEX` while all rows remain in `FLAGS`, and that `policyFlags()` and `registeredNames()` preserve registry order and array membership respectively. When changing `findUnregistered` or `unregisteredSettings`, check the three-way interaction between row names, family members and prefixes, and exemptions, and check the distinction between `template` reads and other reads.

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
