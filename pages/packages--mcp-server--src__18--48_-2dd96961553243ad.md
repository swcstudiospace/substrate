<!-- openwiki:v1 {"module":"packages/mcp-server/src (18/48)","sourcesHash":"a3ba6904df8a5cc685cc68cdd52bc55f2d29c06c8ccf4f6c132a81fc20ae44d2","sourceSha":"974b60ddfae85b5e65b36df515cd24bfec36c633","sources":["packages/mcp-server/src/flag-registry.ts","packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts"]} -->
# packages/mcp-server/src (18/48)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part registers environment-flag metadata and provides pure FSM-contract gating, gate-precedent matching, and read-only local git inspection helpers.

## Interface

`packages/mcp-server/src/flag-registry.ts` — seen portion only (part 2 of 2) lists flag rows spanning index, server, brief, cache, recall, docs, warehouse, admission, observability, vps, host, clients, and harness planes, and exports `registeredNames()`, `unregisteredSettings(env)`, `flagByName(name)`, `policyFlags()`, and `findUnregistered(reads)`. Each row records `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and `documented`, with optional `doc`, `status`, and `policy` (with `safe`, `enforcing`, `step`, `rollback`, `evidence`, and `manual` fields).

`packages/mcp-server/src/fsm-contract-gate.ts` exports `FSM_MODES`, `FsmMode`, `FSM_MAX_BINDINGS`, `DEFAULT_CONTRACT_ID`, `parseFsmMode(raw)`, `parseFsmBindings(raw)`, `parseTableVersion(raw)`, `compareVersions(a, b)`, `versionPolicy(current, next)`, `publicationStatus(input)`, `isAllowedToRun`, `claimDecision(mode, status)`, and the `FsmBinding`, `PinFacts`, `SubmissionFacts`, `PublicationStatus`, `VersionRefusal`, and `ClaimDecision` types. No call sites for these exports are shown in the given source.

`packages/mcp-server/src/gate-precedent.ts` exports `PRECEDENT_APPLIED_ACTION`, `PRECEDENT_SESSION_PREFIX`, `PRECEDENT_MIN_SCORE`, `PRECEDENT_MAX_AGE_DAYS`, `PRECEDENT_MAX_MATCHES`, `PRECEDENT_MAX_RULINGS`, `gatePrecedentFromEnv(raw)`, `contentWords(text)`, `jaccard(a, b)`, `findPrecedents(query, rows, nowMs, policy?)`, and the `PrecedentRow`, `PrecedentQuery`, `Ruling`, `PrecedentMatch`, and `PrecedentResult` types. No call sites are shown.

`packages/mcp-server/src/git.ts` exports `GitTip`, `isReadableCheckout(path)`, `readGitTip(path)`, `checkoutKnowsCommit(path, sha)`, and `checkoutHead(path)`. No call sites are shown.

## Contracts

In `packages/mcp-server/src/flag-registry.ts`, `registeredNames()` unions all `FLAGS` row names with all `FLAG_FAMILIES` members. `unregisteredSettings()` returns only names starting with `SUBSTRATE_` that are neither registered nor matched by `REGISTRY_EXEMPT`, and returns names without values. `flagByName()` looks up a prebuilt `Map` from `FLAGS`. `policyFlags()` returns rows where `policy !== undefined`, in registry order. `findUnregistered()` treats a `template` read as registered only if its name is a known family prefix, and any other read only if its exact name is registered; exempt names are always excluded.

In `packages/mcp-server/src/fsm-contract-gate.ts`, `parseFsmMode()` returns `shadow` or `enforce` only for trimmed, lowercased matches, otherwise `off`. `parseFsmBindings()` returns `{ ok: false, problem }` for invalid JSON, a non-object or array, more than 100 entries, an empty repository key, a non-object value, keys other than `project`/`table_name`/`contract_id`, or any of those fields failing `NAME` (`/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/`); it defaults `contract_id` to `loop-contract` and stores keys trimmed and lowercased. `parseTableVersion()` accepts only 1–4 dot-separated numeric parts of 1–6 digits. `versionPolicy()` returns `version_invalid` for an unparseable next version, `version_immutable` when the same parsed version has a different digest, `version_not_forward` when the next version compares lower, and allows a same-version same-digest republish. `publicationStatus()` checks, in order: no pin → `unpublished`; pin `contract_major` below the newest → `contract-stale`; no submission matching both version and digest → `unverified-pin`; matching submission with no verdict → `unevaluated`; verdict corpus older than the newest corpus → `corpus-stale`; otherwise `conformant` on `pass` and `non-conformant` on `fail`. `isAllowedToRun` is true only for `conformant`. `claimDecision()` proceeds for `conformant`, refuses with the status under `enforce`, and proceeds with an `advisory` carrying the status under `shadow`.

In `packages/mcp-server/src/gate-precedent.ts`, `gatePrecedentFromEnv()` is true only for the exact trimmed lowercase value `on`. `contentWords()` lowercases, splits on non-alphanumerics, drops words under three characters and stop words, and truncates each word to five characters. `jaccard()` returns 0 when either set is empty. `findPrecedents()` groups rows by `fingerprint`, scores an exact fingerprint match as 1 and otherwise uses Jaccard similarity, discards non-exact groups below the threshold (default 0.6), tallies answers by normalized answer text, and marks a match `binding` only when it is exact, has at least two rulings, has agreement 1, its latest ruling parses and is within the age limit (default 180 days), and its top answer is applicable to the offered options (always applicable when no options are offered). It returns at most 5 matches and at most 5 rulings per match, sorted exact-before-similar then by score, agreement, count, and recency. `recommendation` is `answer-from-precedent` only when a binding match is among the kept matches; `best` is the first binding match or null.

In `packages/mcp-server/src/git.ts`, `isReadableCheckout()` requires a string starting with `/`, containing no NUL, that exists and contains a `.git` entry. `readGitTip()` returns null fields plus an `unavailable` reason when the checkout is unreadable or a single `git log -1` call returns empty; otherwise it splits that one call's NUL-separated output into sha, short sha, commit time, and subject, and reads the branch in a second call. `checkoutKnowsCommit()` returns null for an unreadable checkout or a sha not matching 7–40 hex characters; it returns true on exit 0, false on exit 1 or 128, and null on any other exit code. `checkoutHead()` returns the `HEAD^{commit}` value only when it matches 40 or 64 hex characters, otherwise null. All git invocations use `Bun.spawnSync` with a fixed argv beginning `git -C <​path>` and a 3000 ms timeout, and the internal `git()` helper returns null on a nonzero exit or empty output.

## Connections

`packages/mcp-server/src/flag-registry.ts` seen code references `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, `FlagSpec`, and `EnvRead`, which are not defined in the seen portion. Its rows name readers across the codebase in their `readBy` fields (for example `mcp-server/config.ts`, `observability/config.ts`, `mcp-server/planning/config.ts`) and documentation files in their `doc` fields.

`packages/mcp-server/src/fsm-contract-gate.ts` imports only the `ParseOutcome` type from `packages/mcp-server/src/repo-scope.ts`.

`packages/mcp-server/src/gate-precedent.ts` imports `htilShapeFingerprint` from `packages/mcp-server/src/loop-htil-bus.ts` and computes the query fingerprint with it inside `findPrecedents()`.

`packages/mcp-server/src/git.ts` imports `existsSync` from `node:fs` and `join` from `node:path`, and invokes the `git` binary through the global `Bun.spawnSync`; it performs no writes in the given source.

## Review notes

For `packages/mcp-server/src/flag-registry.ts`, check that any new flag row follows the existing field shape, that `policy` is present only where a promotion policy is intended (since `policyFlags()` selects on it), and that `readBy`/`documented`/`doc`/`status` stay consistent with the row's `name`. Remember only part 2 was seen: do not assume anything about rows or definitions in part 1.

For `packages/mcp-server/src/fsm-contract-gate.ts`, check changes to the ordered checks in `publicationStatus()` and to `versionPolicy()`'s refusal precedence, since reordering changes which status or refusal a given input produces. Check any change to `NAME`, `FSM_MAX_BINDINGS`, or the binding field allowlist against `parseFsmBindings()`'s all-problems-reported behaviour.

For `packages/mcp-server/src/gate-precedent.ts`, check the binding conditions in `findPrecedents()` as a set (exactness, count, agreement, recency, applicability); weakening any one changes when `answer-from-precedent` is returned. Also check `contentWords()` stemming and stop-word handling, which affect every similarity score, and the caps `PRECEDENT_MAX_MATCHES` and `PRECEDENT_MAX_RULINGS`.

For `packages/mcp-server/src/git.ts`, check that `isReadableCheckout()`'s absolute-path and NUL checks stay ahead of every spawn, that the exit-code mapping in `checkoutKnowsCommit()` (0/1/128/other) is preserved, and that `readGitTip()` keeps its single-call fetch of sha, short sha, time, and subject.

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
