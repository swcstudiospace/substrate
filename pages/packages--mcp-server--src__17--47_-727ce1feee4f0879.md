<!-- openwiki:v1 {"module":"packages/mcp-server/src (17/47)","sourcesHash":"5148d6561f04267015a2545c873eac9134b4570369542af876b4f4b6b588fa3e","sourceSha":"cc0434d147a8ff7badc3478a45aa8331e0d129ca","sources":["packages/mcp-server/src/flag-registry.ts","packages/mcp-server/src/fsm-contract-gate.ts","packages/mcp-server/src/gate-precedent.ts","packages/mcp-server/src/git.ts"]} -->
# packages/mcp-server/src (17/47)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of `packages/mcp-server/src` holds a slice of the environment-flag registry plus pure helpers for FSM-contract gating, gate-precedent matching, and read-only local git inspection.

## Interface

- `packages/mcp-server/src/flag-registry.ts` (part 2 of 2 only): a long continuation of registry rows with fields `name`, `kind`, `plane`, `default`, `allowed`, `unset`, `readBy`, and optionally `documented`, `doc`, `status`, and `policy`. Exports `registeredNames()`, `unregisteredSettings(env)`, `flagByName(name)`, `policyFlags()`, and `findUnregistered(reads)`.
- `packages/mcp-server/src/fsm-contract-gate.ts`: exports `FSM_MODES`, `FsmMode`, `FSM_MAX_BINDINGS`, `DEFAULT_CONTRACT_ID`, `parseFsmMode(raw)`, `parseFsmBindings(raw)`, `parseTableVersion(raw)`, `compareVersions(a, b)`, `versionPolicy(current, next)`, `publicationStatus(input)`, `isAllowedToRun`, and `claimDecision(mode, status)`, plus the `FsmBinding`, `VersionRefusal`, `PublicationStatus`, `PinFacts`, `SubmissionFacts`, and `ClaimDecision` types.
- `packages/mcp-server/src/gate-precedent.ts`: exports `PRECEDENT_APPLIED_ACTION`, `PRECEDENT_SESSION_PREFIX`, `PRECEDENT_MIN_SCORE`, `PRECEDENT_MAX_AGE_DAYS`, `PRECEDENT_MAX_MATCHES`, `PRECEDENT_MAX_RULINGS`, `gatePrecedentFromEnv(raw)`, `contentWords(text)`, `jaccard(a, b)`, and `findPrecedents(query, rows, nowMs, policy)`, plus related row/match/result types.
- `packages/mcp-server/src/git.ts`: exports `GitTip`, `isReadableCheckout(path)`, `readGitTip(path)`, `checkoutKnowsCommit(path, sha)`, and `checkoutHead(path)`. No external callers are shown in the given source; `readBy` values inside registry rows are recorded strings in that data.

## Contracts

- In `packages/mcp-server/src/flag-registry.ts`, `registeredNames()` unions row names and family members; `unregisteredSettings()` returns only `SUBSTRATE_`-prefixed keys absent from that set and from `REGISTRY_EXEMPT`; `flagByName()` looks up the `FLAG_INDEX` map; `policyFlags()` returns rows where `policy !== undefined` in registry order. `findUnregistered()` treats `form === "template"` reads against family prefixes and other reads against exact names, with exemptions applied first.
- In `packages/mcp-server/src/fsm-contract-gate.ts`, `parseFsmMode()` returns `shadow` or `enforce` only for those trimmed, lowercased values, otherwise `off`. `parseFsmBindings()` returns `{ ok: false, problem }` for invalid JSON, non-object top level, more than 100 entries, empty repository keys, non-object values, unexpected fields, or `project`/`table_name`/`contract_id` failing the name pattern; it defaults `contract_id` to `loop-contract` and stores keys trimmed and lowercased. `versionPolicy()` returns `version_invalid` for an unparsable next version, `version_immutable` for the same version with a different digest, `version_not_forward` for an older version, and allows the same version with the same digest as a republish. `publicationStatus()` checks, in order, `unpublished`, `contract-stale`, `unverified-pin`, `unevaluated`, `corpus-stale`, then `conformant` or `non-conformant`; `isAllowedToRun` is true only for `conformant`; `claimDecision()` proceeds in shadow with an advisory for non-conformant status and refuses in enforce.
- In `packages/mcp-server/src/gate-precedent.ts`, `gatePrecedentFromEnv()` is true only for trimmed, lowercased `on`. `findPrecedents()` groups rows by `fingerprint`, scores exact matches 1 and others by `jaccard()` over `contentWords()` (lowercased, at least three characters, stop words removed, truncated to five characters), drops non-exact matches below the minimum score (default 0.6), caps matches at 5 and rulings per match at 5, and marks a match `binding` only when it is exact, has at least two rulings, agreement is 1, the latest ruling is within the maximum age (default 180 days), and the top answer is applicable to the offered options. `recommendation` is `answer-from-precedent` only when a binding match exists, otherwise `ask`.
- In `packages/mcp-server/src/git.ts`, `isReadableCheckout()` requires a string starting with `/`, no NUL byte, and an existing `.git` entry. Internal `git()` uses `Bun.spawnSync` with a fixed argv array and a 3000 ms timeout, returning `null` on non-zero exit or empty output. `readGitTip()` returns null fields plus `unavailable` instead of throwing when the checkout or log read fails. `checkoutKnowsCommit()` returns `null` for an unreadable checkout or invalid SHA, `false` for exit codes 1 or 128, `true` for exit code 0, and `null` otherwise. `checkoutHead()` accepts only 40- or 64-hex-digit results.

## Connections

- `packages/mcp-server/src/fsm-contract-gate.ts` imports the `ParseOutcome` type from `./repo-scope.ts`.
- `packages/mcp-server/src/gate-precedent.ts` imports `htilShapeFingerprint` from `./loop-htil-bus.ts` and calls it inside `findPrecedents()`.
- `packages/mcp-server/src/git.ts` imports `existsSync` from `node:fs` and `join` from `node:path`, and invokes the `git` binary via `Bun.spawnSync`.
- `packages/mcp-server/src/flag-registry.ts` as shown references `FLAGS`, `FLAG_FAMILIES`, `REGISTRY_EXEMPT`, `FlagSpec`, and `EnvRead`, whose definitions are not in the given part.

## Review notes

- Registry changes: check that new `SUBSTRATE_` reads gain a row, family member, or exemption, since `unregisteredSettings()` and `findUnregistered()` are the drift checks shown; verify `readBy` strings only as recorded data.
- FSM changes: check the binding parser still rejects rather than skips malformed entries, version comparison stays forward-only, and the `publicationStatus()` precedence order is unchanged before relaxing `isAllowedToRun` or `claimDecision()`.
- Precedent changes: check any change to stop words, stemming, score, age, or the binding conditions, since each directly weakens or strengthens when `answer-from-precedent` is returned.
- Git changes: check exit-code mapping in `checkoutKnowsCommit()`, SHA validation, the absolute-path and NUL checks, and that failure paths still return `null` or `unavailable` rather than throwing.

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
