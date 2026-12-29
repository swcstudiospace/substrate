<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/50)","sourcesHash":"0f3df1cedbbe126b469f253061d8b0c0a8dc14671a514a773de632924114f1f8","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/flag-registry.ts","packages/mcp-server/src/fsm-contract-gate.ts"]} -->
# packages/mcp-server/src (18/50)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part provides a central registry of environment settings and pure decision logic for gating loop claims against published FSM contract tables.

Interface

- In `packages/mcp-server/src/flag-registry.ts` (part 2 of 2 only), the visible rows continue a flag array covering `index`, `brief`, `cache`, `recall`, `docs`, `warehouse`, `admission`, `observability`, `vps`, `host`, `clients`, and `harness` planes; each row records `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `doc`, `policy`, and `status`. Exported functions in the visible tail are `registeredNames()`, `unregisteredSettings(env)`, `flagByName(name)`, `policyFlags()`, and `findUnregistered(reads)`. No callers of these functions are shown.
- In `packages/mcp-server/src/fsm-contract-gate.ts`, exports are `FSM_MODES`, `FsmMode`, `FSM_MAX_BINDINGS` (`100`), `DEFAULT_CONTRACT_ID` (`loop-contract`), `parseFsmMode`, `FsmBinding`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `VersionRefusal`, `versionPolicy`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, `publicationStatus`, `isAllowedToRun`, `ClaimDecision`, and `claimDecision`. Only internal calls are shown: `versionPolicy` uses `parseTableVersion` and `compareVersions`, and `claimDecision` uses `isAllowedToRun`.

Contracts

- `registeredNames()` returns a `ReadonlySet<​string>` built from every flag row name plus every family member name. `unregisteredSettings(env)` returns only names: keys starting with `SUBSTRATE_` that are neither registered nor in `REGISTRY_EXEMPT`. `flagByName(name)` looks up `FLAG_INDEX`, a `Map` built from the flag rows. `policyFlags()` returns, in registry order, rows whose `policy` is not `undefined`.
- `findUnregistered(reads)` excludes exempt names; for `form === "template"` reads it checks the name against family prefixes, otherwise against registered names.
- `parseFsmMode` returns `shadow` or `enforce` only for those exact values after trimming and lower-casing; anything else, including `undefined`, is `off`.
- `parseFsmBindings` returns `{ ok: false, problem }` on the first problem found: invalid JSON, a non-object or array top level, more than 100 entries, an empty repository key, a non-object value, keys other than `project`, `table_name`, `contract_id`, or any of those fields failing `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/` after defaulting `contract_id` to `loop-contract`. Empty or blank input yields an empty `Map`; repository keys are stored trimmed and lower-cased.
- `parseTableVersion` accepts only strings matching `/^\d{1,6}(\.\d{1,6}){0,3}$/` and returns numeric parts, else `null`. `compareVersions` pads missing parts with zero. `versionPolicy` refuses an unparsable next version as `version_invalid`, the same version with a different digest as `version_immutable`, and an older version as `version_not_forward`; the same version and digest is `{ ok: true, republish: true }`, and a null or unparsable current pin allows publication as a non-republish.
- `publicationStatus` applies precedence in order: no pin → `unpublished`; pin `contract_major` below the newest → `contract-stale`; no submission matching both pin version and digest → `unverified-pin`; matching submission without a verdict → `unevaluated`; verdict corpus below the newest corpus → `corpus-stale`; otherwise `conformant` on `pass` and `non-conformant` on `fail`. `isAllowedToRun` is true only for `conformant`. `claimDecision` proceeds without an advisory for `conformant`, refuses with the status under `enforce`, and proceeds with an advisory under `shadow`.

Connections

- `packages/mcp-server/src/fsm-contract-gate.ts` imports only the type `ParseOutcome` from `packages/mcp-server/src/repo-scope.ts`; all shown logic is local and pure.
- The visible part of `packages/mcp-server/src/flag-registry.ts` references `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, and `FLAG_INDEX`, whose definitions are outside the given segment. Its rows name readers such as `mcp-server/config.ts`, `mcp-server/index-sweep.ts`, `mcp-server/ledger-settings.ts`, `mcp-server/brief-profile.ts`, `mcp-server/recall-snapshot.ts`, `observability/config.ts`, and various `scripts/`, `cli/`, `host/`, and `collectors/` paths via the `readBy` field; the reading code itself is not shown.

Review notes

- When adding or renaming a setting, check that a flag row, family member, or exemption covers it, since `unregisteredSettings` and `findUnregistered` treat uncovered `SUBSTRATE_` names and uncovered template prefixes as drift. Keep `default`, `allowed`, and `unset` text consistent with the named `readBy` reader, which is not verified by this file.
- For `packages/mcp-server/src/fsm-contract-gate.ts`, check any change to check ordering in `publicationStatus` and `versionPolicy`, the `NAME` pattern and binding cap in `parseFsmBindings`, key lower-casing against repository matching elsewhere, and the shadow-versus-enforce split in `claimDecision`.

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
- `packages/mcp-server/src/fsm-contract-gate.ts`
