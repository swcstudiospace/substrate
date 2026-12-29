<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/loops (1/2)","sourcesHash":"0005b35248bf2aae2b87632d0baea0677671f19002409dd48b5e5b1836007784","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/loops/binding.ts","packages/mcp-server/src/dataplane/features/loops/budget.ts","packages/mcp-server/src/dataplane/features/loops/checkpoint.ts","packages/mcp-server/src/dataplane/features/loops/conformance.ts","packages/mcp-server/src/dataplane/features/loops/dependency.ts","packages/mcp-server/src/dataplane/features/loops/fold.ts","packages/mcp-server/src/dataplane/features/loops/halt.ts","packages/mcp-server/src/dataplane/features/loops/index.ts","packages/mcp-server/src/dataplane/features/loops/integrity.ts","packages/mcp-server/src/dataplane/features/loops/loops.testkit.ts","packages/mcp-server/src/dataplane/features/loops/objective.ts","packages/mcp-server/src/dataplane/features/loops/policy.ts","packages/mcp-server/src/dataplane/features/loops/retry.ts"]} -->
# packages/mcp-server/src/dataplane/features/loops (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements loop governance for the data plane as a set of stateful feature records (`CF-LOOPS-01` to `CF-LOOPS-16`) driven by ledger events, guards, and periodic sweeps.

## Interface

- `packages/mcp-server/src/dataplane/features/loops/index.ts` exports `LOOPS_MODULES` and re-exports `budgetHoldGate`, `isLoosening`, `currentLimits`, `spendCoverage`, `resumeLoop`, `certificationGrace`, `waiverFor`, `dependencyHoldGate`, `foldedHealth`, `rulingsFor`, `effectiveLoopPolicy`, `retryHoldGate`, plus `ClaimRequest`, `GateMode`, and `GateVerdict` types.
- `packages/mcp-server/src/dataplane/features/loops/policy.ts` exports `POLICY`, `policyModule`, `effectiveLoopPolicy`, and `reconcilePolicies`; `packages/mcp-server/src/dataplane/features/loops/halt.ts` exports `HALT`, `HALT_GRACE_S`, `HaltData`, and `haltModule`.
- `packages/mcp-server/src/dataplane/features/loops/budget.ts` exports `BUDGET_CHANGE`, `BUDGET_HOLD`, `COVERAGE`, `CHANGE_TTL_S`, `REQUIRED_SHARE`, `budgetChangeModule`, `budgetHoldModule`, `coverageModule`, `measureCoverage`, and the gate/coverage functions re-exported above.
- `packages/mcp-server/src/dataplane/features/loops/checkpoint.ts` exports `MANIFEST`, `SEGMENT_ACTION`, `WIDE_NODES`, `manifestModule`, `checkpointLoop`, `resumeLoop`, and `Resume`; `packages/mcp-server/src/dataplane/features/loops/binding.ts` exports `BINDING`, `BindingData`, and `bindingModule`.
- `packages/mcp-server/src/dataplane/features/loops/integrity.ts` exports `FOREIGN`, `ANOMALY`, `foreignModule`, `anomalyModule`, `scanSequence`, and `rulingsFor`; `packages/mcp-server/src/dataplane/features/loops/fold.ts` exports `FOLD`, `foldModule`, `FoldData`, `healthOf`, and `FoldedHealth`.
- `packages/mcp-server/src/dataplane/features/loops/dependency.ts`, `packages/mcp-server/src/dataplane/features/loops/retry.ts`, `packages/mcp-server/src/dataplane/features/loops/objective.ts`, and `packages/mcp-server/src/dataplane/features/loops/conformance.ts` export their feature modules and gate/scan helpers (`scanDrift`, `driftsOf`, `sampleObjective`, `isFailing`). No internals of `writeback.ts` or `shared.ts` are shown in this part, although `index.ts` imports `writebackModule` from the former.

## Contracts

- Creation and actions enforce declared `from`/`to` states and roles (`surface`, `peer`, `operator`, `server`, `owner`) in each `feature` definition, with Zod `strictObject` inputs and hashed or prefixed record keys.
- `packages/mcp-server/src/dataplane/features/loops/policy.ts` refuses self-ratification and missing graphs; ratification assigns `generation: top + 1` under a per-graph lock and supersedes older active policies.
- `packages/mcp-server/src/dataplane/features/loops/budget.ts` only creates budget changes when `isLoosening` is true and current limits equal `from`; approval checks expiry and unchanged limits, and `applyChange` rechecks presence of an applied note under a lock before writing via `loopBudgetSetReply`.
- Holds, retry budgets, and dependencies return gate verdicts only in `held`/`waived`/`consumed`, `backing_off`/`escalated`, or non-`met` states respectively; live-holder renewal bypasses those gates, and `mode === "off"` returns `{}`.
- `packages/mcp-server/src/dataplane/features/loops/checkpoint.ts` verifies segment digests with `sha` before `complete`; mismatch or missing segments route to `corrupt` subject to the `writing` guard. `packages/mcp-server/src/dataplane/features/loops/binding.ts` requires a recorded checkpoint, an existing snapshot, and, for `diverge`, a rollback plus a move past `throughSeq`.
- Failure handling varies by function: `spendCoverage`, `certificationGrace`, `waiverFor`, and `effectiveLoopPolicy` catch errors and return stored/default/false/null values, while `pinnedOf`, `targetOf`, `holderAt`, and several ledger reads throw.

## Connections

- All features depend on `../../engine/types.ts` for `feature`, `creation`, `action`, `query`, `ServerContext`, and `writerOf`, on `../../catalogue/loops.ts` for record data shapes, and on `./shared.ts` for ledger, graph, key, and gate helpers.
- Domain logic is imported from sibling modules under `packages/mcp-server/src/`, including `loop-health.ts`, `loop-budget.ts`, `loop-state-as-of.ts`, `loop-phase-checkpoint.ts`, `loop-conformance.ts`, `loop-contract-registry.ts`, `loop-dependencies.ts`, and `loop-retry-policy.ts`.
- Internal cross-calls include `resumeLoop` using `rulingsFor` from `packages/mcp-server/src/dataplane/features/loops/integrity.ts`, `foldedHealth` using `effectiveLoopPolicy` from `packages/mcp-server/src/dataplane/features/loops/policy.ts`, and `binding.ts` reading manifests from `packages/mcp-server/src/dataplane/features/loops/checkpoint.ts`.
- `packages/mcp-server/src/dataplane/features/loops/loops.testkit.ts` provides test-only `who`, `operator`, `runner`, `peer`, `graph`, and `world` fixtures over the engine test harness.

## Review notes

- Check any changed `from`/`to` pair, role, guard ordering, and lock key together; several guards read the ledger or graph index and their refusal strings are the observable failure surface.
- Check key derivation and caps (`SEGMENT_CHARS`, `WIDE_NODES`, `FOLD_MAX` via shared helpers, 500-entry limits, digest lengths) when touching creation inputs, since keys determine deduplication.
- Check sweep intervals and `observe.wants` filters against the actions they invoke; sweeps re-drive `follow`, `syncHolds`, `finish`, `certify`, and similar idempotency-sensitive paths.
- Check time handling (`isoNow`, `later`, `deps.now()`, cursor/`atCursor` in `fold.ts`, skew window in `checkpoint.ts`) and any new exception-swallowing branch, because fallback behaviour differs per exported helper.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/loops/binding.ts`
- `packages/mcp-server/src/dataplane/features/loops/budget.ts`
- `packages/mcp-server/src/dataplane/features/loops/checkpoint.ts`
- `packages/mcp-server/src/dataplane/features/loops/conformance.ts`
- `packages/mcp-server/src/dataplane/features/loops/dependency.ts`
- `packages/mcp-server/src/dataplane/features/loops/fold.ts`
- `packages/mcp-server/src/dataplane/features/loops/halt.ts`
- `packages/mcp-server/src/dataplane/features/loops/index.ts`
- `packages/mcp-server/src/dataplane/features/loops/integrity.ts`
- `packages/mcp-server/src/dataplane/features/loops/loops.testkit.ts`
- `packages/mcp-server/src/dataplane/features/loops/objective.ts`
- `packages/mcp-server/src/dataplane/features/loops/policy.ts`
- `packages/mcp-server/src/dataplane/features/loops/retry.ts`
