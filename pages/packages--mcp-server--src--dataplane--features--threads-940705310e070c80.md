<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/threads","sourcesHash":"ef528250f4141b6b8c1260522e874fd4a8af86c58fca354d47273220efdf3e5a","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/dataplane/features/threads/index.ts"]} -->
# packages/mcp-server/src/dataplane/features/threads

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase collects all thread feature modules into a single ordered list for the dataplane.

## Interface

`packages/mcp-server/src/dataplane/features/threads/index.ts` exports one name: `THREADS_MODULES`, typed as `readonly FeatureModule[]`. No caller of `THREADS_MODULES` is shown in the given source.

## Contracts

`THREADS_MODULES` is built as `[...EARLY_MODULES, ...LATE_MODULES]`, so every element of `EARLY_MODULES` appears before every element of `LATE_MODULES`, in source order within each spread. The exported binding is annotated `readonly FeatureModule[]`. The given source contains no validation, filtering, deduplication, sorting, error handling, or mutation of the imported arrays beyond spreading them into a new array literal.

## Connections

`packages/mcp-server/src/dataplane/features/threads/index.ts` depends on the `FeatureModule` type from `packages/mcp-server/src/dataplane/engine/types.ts`, on `EARLY_MODULES` from `packages/mcp-server/src/dataplane/features/threads/early/index.ts`, and on `LATE_MODULES` from `packages/mcp-server/src/dataplane/features/threads/late/index.ts`.

## Review notes

When this file changes, check that the early-before-late ordering is preserved, that the exported type remains `readonly FeatureModule[]`, and that any added or removed import still matches the `FeatureModule` element type.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/threads/index.ts`
