<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/48)","sourcesHash":"e88ea9450f2c2a32f06a00bd45007e4bd4c46973056acdcf9f2ef5a75613e6e8","sourceSha":"6687e3deb9d5d18888a0d0fbfb0d77eaab5d2763","sources":["packages/mcp-server/src/flag-registry.ts","packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts"]} -->
# packages/mcp-server/src (18/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase is the environment-flag registry and two pure decision modules for FSM contract gating and gate precedent lookup.

Interface

- `packages/mcp-server/src/flag-registry.ts` (part 2 only): the excerpt continues a `FLAGS` array of entries with `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented` fields, plus optional `doc`, `policy`, and `status`. It exports `registeredNames()` (all row names plus family members), `unregisteredSettings(env)` (`SUBSTRATE_`-prefixed keys with no row or exemption), `flagByName(name)` (lookup via a `Map` built from `FLAGS`), `policyFlags()` (rows with a `policy`, in registry order), and `findUnregistered(reads)` (reads matching no row, family member, family prefix, or exemption). No callers of these functions appear in the given source; each row's `readBy` field names the consuming file recorded in the registry.
- `packages/mcp-server/src/fsm-contract-gate.ts`: exports `FSM_MODES`, `FsmMode`, `FSM_MAX_BINDINGS` (100), `DEFAULT_CONTRACT_ID` (`"loop-contract"`), `parseFsmMode`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `versionPolicy`, `publicationStatus`, `isAllowedToRun`, `claimDecision`, and the types `FsmBinding`, `VersionRefusal`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, and `ClaimDecision`.
- `packages/mcp-server/src/gate-precedent.ts`: exports `PRECEDENT_APPLIED_ACTION`, `PRECEDENT_SESSION_PREFIX`, `PRECEDENT_MIN_SCORE` (0.6), `PRECEDENT_MAX_AGE_DAYS` (180), `PRECEDENT_MAX_MATCHES` (5), `PRECEDENT_MAX_RULINGS` (5), `gatePrecedentFromEnv`, `contentWords`, `jaccard`, `findPrecedents`, and the types `PrecedentRow`, `PrecedentQuery`, `Ruling`, `PrecedentMatch`, and `PrecedentResult`.

Contracts

- In `packages/mcp-server/src/flag-registry.ts`, `findUnregistered` treats `template` reads by prefix membership and all other reads by exact name membership; exempt names are never returned. The excerpt contains registry data only — value parsing and enforcement live in the `readBy` files, which are not shown.
- `parseFsmMode` returns `"shadow"` or `"enforce"` only for those strings after trim and lowercasing; anything else is `"off"`. `parseFsmBindings` returns `{ ok: false, problem }` for invalid JSON, a non-object top level, more than 100 entries, an empty repository key, a non-object value, unknown fields, or `project`/`table_name`/`contract_id` values failing `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/`; `contract_id` defaults to `DEFAULT_CONTRACT_ID` and repository keys are stored trimmed and lowercased.
- `parseTableVersion` accepts one to four dot-separated parts of one to six digits, else `null`. `versionPolicy` rejects an unparseable next version (`version_invalid`), the same version with a different digest (`version_immutable`), and an older version (`version_not_forward`); the same version and digest is an allowed republish, and an unparseable current version is treated as no barrier.
- `publicationStatus` resolves in a fixed order: `unpublished` (no pin), `contract-stale`, `unverified-pin` (no submission matching both the pinned version and digest), `unevaluated` (no verdict), `corpus-stale`, then `conformant` or `non-conformant` by the latest verdict. `isAllowedToRun` is true only for `conformant`. `claimDecision` proceeds for `conformant` in both modes; otherwise `enforce` refuses with the status and `shadow` proceeds with an advisory carrying the status.
- `gatePrecedentFromEnv` is true only for exactly `"on"` after trim and lowercasing. `findPrecedents` groups rows by fingerprint; a group matches exactly (score 1) or by Jaccard similarity of content words at or above `minScore` (default 0.6). A match is `binding` only when exact, with at least two rulings, agreement exactly 1, the latest ruling within `maxAgeDays` (default 180), and the top answer among the offered options (or none offered). Results are capped at five matches and five rulings each, sorted exact-first then by score, agreement, count, and recency. `recommendation` is `"answer-from-precedent"` only when a binding match survives the cap.

Connections

- `packages/mcp-server/src/fsm-contract-gate.ts` imports the `ParseOutcome` type from `repo-scope.ts` in the same directory.
- `packages/mcp-server/src/gate-precedent.ts` imports `htilShapeFingerprint` from `loop-htil-bus.ts` in the same directory to compute both the query fingerprint and group identity.
- `packages/mcp-server/src/flag-registry.ts` references `FlagSpec`, `EnvRead`, `FLAG_FAMILIES`, and `REGISTRY_EXEMPT`, whose definitions are outside the given part 2 excerpt.

Review notes

- Registry changes: check that new env reads have a row, family member, or exemption, since `findUnregistered` is exact-name or exact-prefix based; confirm `readBy`, `plane`, and `kind` values stay consistent with existing rows.
- In `packages/mcp-server/src/fsm-contract-gate.ts`, check changes to the name regex, version grammar, status precedence order, and the `claimDecision` split between `shadow` and `enforce`, as each directly changes refusal behaviour.
- In `packages/mcp-server/src/gate-precedent.ts`, check changes to stop words, the five-character stemming in `contentWords`, the binding criteria, and sort order, as each changes which matches become `binding` and therefore the `recommendation`.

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
