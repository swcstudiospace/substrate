<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/49)","sourcesHash":"b93341d20e7b7ec603081812cb186ed23510087ef349c83c1244c214a2266bd5","sourceSha":"19db5a78223694b016a0ad0871b2e3a13f70070d","sources":["packages/mcp-server/src/flag-registry.ts","packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts"]} -->
# packages/mcp-server/src (18/49)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the second half of the environment-flag registry plus two pure decision modules for FSM contract gating and gate precedent lookup.

## Interface

- `packages/mcp-server/src/flag-registry.ts` (part 2 only as given): registry rows for the `index`, `cache`, `brief`, `recall`, `docs`, `warehouse`, `admission`, `observability`, `vps`, `host`, `clients`, and `harness` planes, each with `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented` fields; some rows also carry `doc`, `status`, or a `policy` object with `safe`, `enforcing`, `step`, `rollback`, `evidence`, and `manual` fields. The `readBy` field names the consuming file(s) as recorded in the row, for example `mcp-server/config.ts`, `mcp-server/index-sweep.ts`, and `observability/config.ts`.
- `packages/mcp-server/src/flag-registry.ts`: `registeredNames()` collects every `FLAGS` name plus every `FLAG_FAMILIES` member; `unregisteredSettings(env)` lists `SUBSTRATE_`-prefixed keys in `env` that are neither registered nor in `REGISTRY_EXEMPT`; `flagByName(name)` looks up `FLAG_INDEX`, a `Map` built from `FLAGS`; `policyFlags()` returns rows with `policy !== undefined` in registry order; `findUnregistered(reads)` returns `EnvRead` entries that are neither exempt nor, for `template` form, a known family prefix, nor, otherwise, a registered name.
- `packages/mcp-server/src/fsm-contract-gate.ts`: exports `FSM_MODES`, `FsmMode`, `FSM_MAX_BINDINGS` (100), `DEFAULT_CONTRACT_ID` (`loop-contract`), `parseFsmMode`, `FsmBinding`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `VersionRefusal`, `versionPolicy`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, `publicationStatus`, `isAllowedToRun`, `ClaimDecision`, and `claimDecision`. No callers are shown in the given source.
- `packages/mcp-server/src/gate-precedent.ts`: exports `PRECEDENT_APPLIED_ACTION`, `PRECEDENT_SESSION_PREFIX`, `PRECEDENT_MIN_SCORE` (0.6), `PRECEDENT_MAX_AGE_DAYS` (180), `PRECEDENT_MAX_MATCHES` (5), `PRECEDENT_MAX_RULINGS` (5), `gatePrecedentFromEnv`, `PrecedentRow`, `PrecedentQuery`, `contentWords`, `jaccard`, `Ruling`, `PrecedentMatch`, `PrecedentResult`, and `findPrecedents`. No callers are shown in the given source.

## Contracts

- `parseFsmMode` returns `shadow` or `enforce` only for those exact values after trimming and lowercasing; anything else, including `undefined`, is `off`. `gatePrecedentFromEnv` is true only for exactly `on` after the same normalisation.
- `parseFsmBindings` returns `{ ok: false, problem }` rather than throwing for invalid JSON, a non-object or array top level, more than 100 entries, an empty repository key, a non-object value, unknown fields beyond `project`, `table_name`, `contract_id`, or a value failing the `NAME` pattern (`/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/`); it reports the first problem found. On success it lowercases and trims repository keys and defaults `contract_id` to `DEFAULT_CONTRACT_ID`. Empty or blank input yields an empty map.
- `parseTableVersion` accepts only 1–4 dot-separated groups of 1–6 digits and returns their numeric parts, else `null`. `versionPolicy` rejects an unparsable next version as `version_invalid`, the same version with a different digest as `version_immutable`, and an older version as `version_not_forward`; same version and digest is allowed as a republish, and a `null` or unparsable current pin allows publication as non-republish.
- `publicationStatus` checks in order: no pin gives `unpublished`; pin `contract_major` below `newest_contract_major` gives `contract-stale`; no submission matching both the pin version and digest gives `unverified-pin`; a matching submission with no verdict gives `unevaluated`; a verdict against an older corpus than `newest_corpus_version` gives `corpus-stale`; otherwise `conformant` on `pass` and `non-conformant` on `fail`. `isAllowedToRun` is true only for `conformant`. `claimDecision` proceeds for `conformant`, refuses with the status under `enforce`, and proceeds with an `advisory` status under `shadow`.
- `findPrecedents` groups rows by `fingerprint`, treats the query fingerprint (from `htilShapeFingerprint`) as exact with score 1, and otherwise requires Jaccard similarity of `contentWords` at or above `minScore`. A match is `binding` only when it is exact, has at least two rulings, agreement is exactly 1, the latest ruling parses and is within `maxAgeDays`, and the top answer is among the offered options (or none are offered); otherwise it is `advisory`. Results are capped at `PRECEDENT_MAX_MATCHES`, rulings per match at `PRECEDENT_MAX_RULINGS`, and `recommendation` is `answer-from-precedent` only when a binding match survives the cap.

## Connections

- `packages/mcp-server/src/fsm-contract-gate.ts` imports only the `ParseOutcome` type from `packages/mcp-server/src/repo-scope.ts` (shown as `./repo-scope.ts`).
- `packages/mcp-server/src/gate-precedent.ts` imports `htilShapeFingerprint` from `packages/mcp-server/src/loop-htil-bus.ts` (shown as `./loop-htil-bus.ts`).
- The given part of `packages/mcp-server/src/flag-registry.ts` references `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, `FlagSpec`, and `EnvRead`, which are defined in the part not shown; nothing is said here about that part.

## Review notes

- Check that any new flag row follows the existing field shape and that rows claiming a `policy` keep `safe` distinct from `enforcing`; `policyFlags()` ordering follows registry order, so insertions move advisor output.
- Check changes to `findUnregistered` and `unregisteredSettings` against both literal and `template` read forms, and against the exemption list, since a widening there silently stops flagging drift.
- Check `parseFsmBindings` for fail-fast behaviour: it returns on the first problem, so later invalid entries are not reported in the same call.
- Check `versionPolicy` and `publicationStatus` precedence when adding statuses or version shapes, since order determines which refusal or status wins.
- Check `findPrecedents` tie-breaking (exact before similar, then score, agreement, count, recency), the five-character stem in `contentWords`, and that a binding match pushed past the five-match cap changes the recommendation.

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
