<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/48)","sourcesHash":"80c4b6894455bd2af1d632deac66880f7b04f0613143332426d2c73a218585f2","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/flag-registry.ts","packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts"]} -->
# packages/mcp-server/src (18/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` declares environment-flag metadata and provides pure decision helpers for FSM contract gating and gate precedent, plus local git checkout reads.

## Interface

- `packages/mcp-server/src/flag-registry.ts` (part 2 of 2 only): the visible tail of the flag array contains entries with `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, `documented`, and optional `doc`, `status`, and `policy` fields across the brief, index, cache, recall, docs, warehouse, admission, observability, vps, host, clients, and harness planes. It exports `registeredNames()`, `unregisteredSettings(env)`, `flagByName(name)`, `policyFlags()`, and `findUnregistered(reads)`. The `readBy` fields name consumers such as `mcp-server/config.ts`, `mcp-server/planning/config.ts`, `observability/config.ts`, `mcp-server/cache.ts`, `host/main.ts`, `collectors/spool.ts`, and `scripts/verify.ts`; no direct callers of the exported functions are shown.
- `packages/mcp-server/src/fsm-contract-gate.ts`: exports `FSM_MODES`, `FsmMode`, `FSM_MAX_BINDINGS` (`100`), `DEFAULT_CONTRACT_ID` (`"loop-contract"`), `parseFsmMode`, `FsmBinding`, `parseFsmBindings`, `parseTableVersion`, `compareVersions`, `VersionRefusal`, `versionPolicy`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, `publicationStatus`, `isAllowedToRun`, `ClaimDecision`, and `claimDecision`. No callers are shown.
- `packages/mcp-server/src/gate-precedent.ts`: exports `PRECEDENT_APPLIED_ACTION`, `PRECEDENT_SESSION_PREFIX`, `PRECEDENT_MIN_SCORE` (`0.6`), `PRECEDENT_MAX_AGE_DAYS` (`180`), `PRECEDENT_MAX_MATCHES` (`5`), `PRECEDENT_MAX_RULINGS` (`5`), `gatePrecedentFromEnv`, `PrecedentRow`, `PrecedentQuery`, `contentWords`, `jaccard`, `Ruling`, `PrecedentMatch`, `PrecedentResult`, and `findPrecedents`. No callers are shown.
- `packages/mcp-server/src/git.ts`: exports `GitTip`, `isReadableCheckout`, `readGitTip`, `checkoutKnowsCommit`, and `checkoutHead`. No callers are shown.

## Contracts

- In `packages/mcp-server/src/flag-registry.ts`, `registeredNames()` returns a `Set` of every flag `name` plus every `FLAG_FAMILIES` member. `unregisteredSettings(env)` returns only keys starting with `SUBSTRATE_` that are in neither that set nor `REGISTRY_EXEMPT`. `flagByName` looks up `FLAG_INDEX`. `policyFlags()` returns flags with `policy !== undefined` in array order. `findUnregistered(reads)` drops exempt names, checks `template` reads against family prefixes, and checks other reads against registered names.
- In `packages/mcp-server/src/fsm-contract-gate.ts`, `parseFsmMode` returns `shadow` or `enforce` only for those values after trim/lowercase, otherwise `off`. `parseFsmBindings` returns `{ok:false, problem}` for invalid JSON, a non-object/array top level, more than 100 entries, an empty repository key, a non-object value, keys other than `project`/`table_name`/`contract_id`, or values failing `/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/`; on success it keys the map by trimmed, lowercased repository and defaults `contract_id` to `DEFAULT_CONTRACT_ID`. `parseTableVersion` accepts only 1–4 dot-separated groups of 1–6 digits. `versionPolicy` returns `version_invalid` for an unparsable next version, `version_immutable` for the same version with a different digest, `version_not_forward` for an older version, and allows a same-version/same-digest republish. `publicationStatus` checks in order: no pin → `unpublished`; stale contract major → `contract-stale`; no submission matching the pin version and digest → `unverified-pin`; matching submission with no verdict → `unevaluated`; verdict corpus older than the newest corpus → `corpus-stale`; otherwise `conformant` for `pass` and `non-conformant` for `fail`. `isAllowedToRun` is true only for `conformant`. `claimDecision` proceeds for `conformant`, refuses with the status in `enforce`, and proceeds with an advisory in `shadow`.
- In `packages/mcp-server/src/gate-precedent.ts`, `gatePrecedentFromEnv` is true only for exactly `on` after trim/lowercase. `contentWords` lowercases, splits on non-alphanumerics, drops words shorter than 3 characters and stop words, and truncates each word to 5 characters. `jaccard` returns `0` if either set is empty. `findPrecedents` groups rows by `fingerprint`, treats an equal fingerprint as `exact` with score `1`, otherwise requires Jaccard score at least `minScore` (default `PRECEDENT_MIN_SCORE`); it caps rulings per match at `PRECEDENT_MAX_RULINGS` newest-first and matches at `PRECEDENT_MAX_MATCHES`. A match is `binding` only when it is exact, has at least 2 rulings, has agreement `1`, its latest ruling is within `maxAgeDays` (default `PRECEDENT_MAX_AGE_DAYS`), and its top answer is applicable to the offered options (always applicable when no options are offered). `recommendation` is `answer-from-precedent` only when a binding match exists, otherwise `ask`.
- In `packages/mcp-server/src/git.ts`, `isReadableCheckout` requires a string starting with `/`, containing no `\0`, where both the path and `join(path, ".git")` exist. The internal `git` helper runs `Bun.spawnSync(["git", "-C", path, ...args])` with a 3000 ms timeout and returns `null` on non-zero exit or empty output. `readGitTip` returns all-null fields plus `unavailable` when the checkout is unreadable or `git log -1` fails. `checkoutKnowsCommit` returns `null` for an unreadable checkout or a sha not matching 7–40 hex characters, `true` on exit 0, `false` on exit 1 or 128, and `null` otherwise. `checkoutHead` returns the sha only when it matches 40 or 64 hex characters, otherwise `null`.

## Connections

- `packages/mcp-server/src/flag-registry.ts` visible code references `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, `FLAG_INDEX`, `FlagSpec`, and `EnvRead`, whose definitions are not in the visible part.
- `packages/mcp-server/src/fsm-contract-gate.ts` imports the `ParseOutcome` type from `./repo-scope.ts`.
- `packages/mcp-server/src/gate-precedent.ts` imports `htilShapeFingerprint` from `./loop-htil-bus.ts`.
- `packages/mcp-server/src/git.ts` imports `existsSync` from `node:fs` and `join` from `node:path`, and invokes the `git` executable via `Bun.spawnSync`.

## Review notes

- For `packages/mcp-server/src/flag-registry.ts`, check that new names are added to the flag array or a family, that `REGISTRY_EXEMPT` is not widened to hide drift, and that the template-prefix branch in `findUnregistered` still matches how callers compose names.
- For `packages/mcp-server/src/fsm-contract-gate.ts`, check the precedence order in `publicationStatus` and `versionPolicy`, the strictness of `parseFsmBindings` (extra keys, the name regex, the 100-entry cap), and that `claimDecision` still refuses only in `enforce`.
- For `packages/mcp-server/src/gate-precedent.ts`, check the binding conditions in `findPrecedents`, the sort order (exact before similar, then score, agreement, count, recency), and the caps on matches and rulings.
- For `packages/mcp-server/src/git.ts`, check that argv remains a fixed array with no shell, that the timeout and null-on-failure behaviour are preserved, and that `checkoutKnowsCommit` still distinguishes exit 1/128 (`false`) from other non-zero exits (`null`).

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
- `packages/mcp-server/src/git.ts`
