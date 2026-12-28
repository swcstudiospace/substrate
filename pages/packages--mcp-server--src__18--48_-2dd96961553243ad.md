<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/48)","sourcesHash":"f3a8c6a82606ff67312e2f8fbae4c98def51ba2c4d7dbfe7c56a4d59c32bec71","sourceSha":"2da6cab815ca282320e8af776c07edb141fb92de","sources":["packages/mcp-server/src/flag-registry.ts","packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts"]} -->
# packages/mcp-server/src (18/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase holds a registry of environment-flag metadata and two pure decision modules for FSM contract gating and gate-precedent matching.

### Interface

In `packages/mcp-server/src/flag-registry.ts` (part 2 of 2 only; earlier parts not shown), trailing `FLAGS` rows record `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and optionally `documented`, `doc`, `policy`, and `status` across index, cache, brief, recall, docs, warehouse, admission, observability, vps, host, clients, and harness planes. Exported functions are `registeredNames()`, `unregisteredSettings(env)`, `flagByName(name)`, `policyFlags()`, and `findUnregistered(reads)`. Most rows name `mcp-server/config.ts` in `readBy`, with others naming specific modules, scripts, CLI, host, collectors, or infra files; no call sites for the exported functions are shown.

`packages/mcp-server/src/fsm-contract-gate.ts` exports `FSM_MODES`, `FsmMode`, `FSM_MAX_BINDINGS` (100), `DEFAULT_CONTRACT_ID` (`loop-contract`), `parseFsmMode`, `parseFsmBindings`, `FsmBinding`, `parseTableVersion`, `compareVersions`, `VersionRefusal`, `versionPolicy`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, `publicationStatus`, `isAllowedToRun`, `ClaimDecision`, and `claimDecision`. No callers are shown in the provided source.

`packages/mcp-server/src/gate-precedent.ts` exports `PRECEDENT_APPLIED_ACTION`, `PRECEDENT_SESSION_PREFIX`, `PRECEDENT_MIN_SCORE` (0.6), `PRECEDENT_MAX_AGE_DAYS` (180), `PRECEDENT_MAX_MATCHES` (5), `PRECEDENT_MAX_RULINGS` (5), `gatePrecedentFromEnv`, `PrecedentRow`, `PrecedentQuery`, `contentWords`, `jaccard`, `Ruling`, `PrecedentMatch`, `PrecedentResult`, and `findPrecedents`.

### Contracts

For the registry fragment, the rows themselves are data; their `allowed` and `unset` strings are recorded text, not enforcement shown here. `registeredNames()` unions row names and `FLAG_FAMILIES` members into a `Set`. `unregisteredSettings(env)` returns `SUBSTRATE_`-prefixed keys that are neither registered nor exactly matched in `REGISTRY_EXEMPT`. `flagByName` looks up `FLAG_INDEX`, built as a `Map` from `FLAGS`. `policyFlags()` returns rows with `policy !== undefined` in registry order. `findUnregistered(reads)` drops exempt names, checks template-form reads against family prefixes, and checks other reads against registered names.

`parseFsmMode` returns `shadow` or `enforce` only for those values after trim/lowercase, otherwise `off`. `parseFsmBindings` returns an empty map for blank input; otherwise it returns `{ok:false, problem}` for invalid JSON, non-object JSON, more than 100 entries, empty repository keys, non-object values, keys other than `project`/`table_name`/`contract_id`, or fields failing `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/`; `contract_id` defaults to `loop-contract` and repository keys are trimmed and lowercased. `versionPolicy` rejects unparsable versions as `version_invalid`, same-version different-digest as `version_immutable`, and older versions as `version_not_forward`; same version and digest is a republish. `publicationStatus` checks in order: `unpublished`, `contract-stale`, `unverified-pin`, `unevaluated`, `corpus-stale`, then `conformant` only on a `pass` verdict, else `non-conformant`. `isAllowedToRun` is true only for `conformant`; `claimDecision` proceeds for conformant, refuses non-conformant in `enforce`, and proceeds with an advisory in `shadow`.

`gatePrecedentFromEnv` is true only for exactly `on` after trim/lowercase. `findPrecedents` groups rows by fingerprint, scores exact matches as 1 and others by Jaccard over `contentWords`, drops similar matches below the threshold, caps matches at 5 and rulings at 5, marks a match `binding` only when it is exact, has at least two rulings, has agreement 1, is recent, and is applicable, and returns `answer-from-precedent` only when a binding match exists, otherwise `ask`.

### Connections

`packages/mcp-server/src/flag-registry.ts` references `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, `FlagSpec`, and `EnvRead`, whose definitions are not in the shown fragment. `packages/mcp-server/src/fsm-contract-gate.ts` imports the `ParseOutcome` type from `./repo-scope.ts`. `packages/mcp-server/src/gate-precedent.ts` imports `htilShapeFingerprint` from `./loop-htil-bus.ts`.

### Review notes

Check duplicate flag names, because `Map` construction and `Set` collection hide collisions. Check any change to row fields against consumers named in `readBy`, which are not verified here. For the FSM gate, test binding-key lowercasing collisions, version edge cases, digest matching, and the ordering of `publicationStatus` checks, since earlier statuses mask later ones. For precedent matching, test stop-word/stemming changes, empty word sets, invalid or old `answered_at` values, option-label normalisation, and sort/tie behaviour; one tally-key expression is redacted in the provided source, so its exact grouping cannot be verified from what is shown.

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
- `packages/mcp-server/src/gate-precedent.ts`
