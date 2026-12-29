<!-- openwiki:v1 {"module":"packages/mcp-server/src/skills","sourcesHash":"a35f29c9091316fc90dcde587ee0a5403021f9fc61e657c67221a783d4b8ef65","sourceSha":"5ad399a8319c1974d16cc7914802628fdca3cfda","sources":["packages/mcp-server/src/skills/frontmatter.ts","packages/mcp-server/src/skills/propose.ts","packages/mcp-server/src/skills/registry.ts","packages/mcp-server/src/skills/request.ts"]} -->
# packages/mcp-server/src/skills

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module validates skill proposals, publishes them as GitHub pull requests against a configured skills library, and governs which merged pull requests count as approved skills.

## Interface

- `packages/mcp-server/src/skills/frontmatter.ts` exports `parseFrontmatter(text)`, returning a YAML mapping or `null`; `packages/mcp-server/src/skills/propose.ts` calls it from `validateProposal`, including on redacted text.
- `packages/mcp-server/src/skills/propose.ts` exports constants `LIBRARY_REPO`, `LIBRARY_URL`, `SKILLS_STATE`, `MIRROR`, `LEDGER`, `DEFAULT_LIBRARY`, `SKILL_NAME_RE`, `ROUTE_MAX_BYTES`, `PROPOSE_BATCH_MAX`, `DIFF_PATCH_MAX_BYTES`, `PR_TITLE_MAX`, `PR_BODY_MAX`, `RATIONALE_MAX`, `LIBRARY_BASE`; types `SkillsLibrary`, `TreeMode`, `ProposeInput`, `ProposeGate`, `ProposeOptions`, `ProposeStatus`, `ProposeResult`, `ProposeBatchStatus`, `ProposeBatchItem`, `ValidatedProposal`, `SkillProposer`, `RunResult`, `Runner`; classes `ProposeRefused`, `ProposeFailed`; and functions `validateProposal`, `legacyContentSha256`, `writeTree`, `branchName`, `boundedPatch`, `acquireLock`, `missingMirrorMessage`, `proposeSkill`, `proposeSkillsBatch`, `createSkillProposer`, `childEnv`, `childBinary`, `createExecFileRunner`, `originMatches`, `mirrorOriginUrl`, `prUrlOf`, `prTitle`, `prBody`, plus argv builders `fetchArgv`, `cloneArgv`, `setUrlArgv`, `checkoutArgv`, `addArgv`, `stagedArgv`, `diffQuietArgv`, `nameStatusArgv`, `patchArgv`, `commitArgv`, `originUrlArgv`, `pushArgv`, `prViewArgv`, `prListHeadArgv`, `prCreateArgv`. Within the supplied code `createSkillProposer` binds `run`, `library`, `stateDir` and forwards per-call options to `proposeSkill` and `proposeSkillsBatch`.
- `packages/mcp-server/src/skills/registry.ts` exports state and decision vocabularies `SKILL_STATES`, `SKILL_DECISIONS`, `SKILL_LIST_STATES`, `APPROVAL_RULES`, constants `REASON_MAX`, `LIST_MAX`, `GH_FILES_LIMIT`, error classes `SkillApprovalDenied`, `SkillApprovalRefused`, `SkillApprovalFailed`, and functions `approvalFailure`, `approvalBodyProblem`, `toApprovalRequest`, `validateApproval`, `transition`, `prApprovalViewArgv`, `fetchPrView`, `prUrlMatches`, `proposalBranchSurface`, `prBindsToSkill`, `prRefusal`, `refusalMessage`, `toListEntry`.
- `packages/mcp-server/src/skills/request.ts` exports `proposalBodyProblem`, `proposalBodySizeProblem`, `isProposalBatch`, `proposalBatchProblem`, `proposalBatchSizeProblem`, `toProposalRequests`, `toProposalShared`, `toProposalRequest`, `proposalFailure`, sharing body-shape and failure mapping between the REST route and MCP tool doors.

## Contracts

- `parseFrontmatter` accepts only an optional BOM, a leading `---` fence, parseable YAML that is a non-array object, and a closing fence; otherwise it returns `null`.
- `validateProposal` throws `ProposeRefused` before git work for invalid name or surface, non-string rationale, NUL in rationale, session or graph IDs, paths that are absolute, empty, backslashed, NUL-bearing, dot-prefixed, `__pycache__`, or `.pyc`, file/directory path conflicts, missing `SKILL.md`, unparseable frontmatter, frontmatter `name` mismatching the proposal name, empty `description`, total file bytes over `maxBytes`, `SKILL.md` in `remove`, paths present in both `files` and `remove`, secret-like path or ID text, or any scanner finding. It re-parses redacted `SKILL.md` and re-checks name and description. Its hash is SHA-256 over mode, sorted tagged file entries, then sorted tagged deletions; `legacyContentSha256` reproduces the older untagged scheme for ledger lookup only.
- `writeTree` confines targets under `<​cloneDir>/<​name>/`, refuses symlink skill dirs and ancestor symlinks, removes named removals before writing, refuses file/directory clashes as `ProposeRefused`, and in `replace` mode deletes the skill dir first; `overlay` keeps unnamed files.
- `proposeSkill` refuses an over-`PR_BODY_MAX` PR body before git work, throws `ProposeFailed` when the mirror `HEAD` is missing or the mirror origin names another library, takes a per-content lock unless dry-running, replays the ledger (open PR gives `existing`, owner-closed gives `declined` unless `reopen`, pushed-without-PR resumes PR creation, merged records `mergedPrUrl`), invokes `beforeWork`, fetches under a mirror lock, clones shared with no checkout, resets origin, checks out a fresh branch from `origin/main`, writes the tree, adds only the skill pathspec, verifies every proposed file was staged, and returns `dry_run` with counted name-status and bounded patch, `unchanged` on an empty staged diff, or throws the gate error when a gate exists and the diff is non-empty. It checks clone origin before pushing, asserts ledger writability before pushing, appends `pushed` then `opened` ledger lines, and always removes the clone and releases the content lock.
- `proposeSkillsBatch` refuses empty batches, batches over `PROPOSE_BATCH_MAX`, and batches over `ROUTE_MAX_BYTES * PROPOSE_BATCH_MAX` JSON bytes as a whole; a per-item oversize or `ProposeRefused`/`ProposeFailed` becomes that item's `refused` or `failed` entry without aborting siblings.
- `registry.ts` allows `proposed` or missing rows to move to `approved` or `declined`, allows only `approved` to retire, treats re-asking for the current state as `exists` (except re-approving with a different merge SHA), and refuses all other moves with `bad_transition` or `no_approved_row`; `declined` and `retired` have no outgoing apply transitions. `prRefusal` refuses wrong repo URL, non-`main` base, a PR not bound by proposal branch name or exact `<​name>/SKILL.md` file entry, approving an open or unmerged-closed PR, approving a merged PR with no merge commit, or declining an open or merged PR. `fetchPrView` throws `SkillApprovalFailed(502)` on non-zero exit, non-JSON, non-object, or missing or malformed state, URL, head, base, merge OID, or file paths.

## Connections

- `packages/mcp-server/src/skills/propose.ts` depends on `Bun.YAML` via `packages/mcp-server/src/skills/frontmatter.ts`, Node `node:child_process`, `node:crypto`, `node:fs`, `node:path`, `redact`, `redactSkillContent`, `scanSkillFiles` from `../redact.ts`, and `SURFACES`, `Surface` from `../types.ts`. All git and `gh` execution goes through the injected `Runner`; `createExecFileRunner` spawns with an allowlisted environment, 120-second timeout, and 4 MiB buffer.
- `packages/mcp-server/src/skills/registry.ts` depends on `redact` from `../redact.ts` and `LIBRARY_BASE`, `SKILL_NAME_RE`, `Runner` from `packages/mcp-server/src/skills/propose.ts`; its store and caller are not in the supplied code.
- `packages/mcp-server/src/skills/request.ts` depends on `redact` from `../redact.ts`, `SkillProposalDenied`, `SkillProposalStale`, `SkillProposalRequest` from `../service.ts`, `SURFACES` from `../types.ts`, and the proposal constants and error classes above.

## Review notes

- Check any change to argv builders, `childEnv`, `childBinary`, `prBody`, `prTitle`, or `commitMessage` for new flags, refspecs, or unredacted values reaching `git`/`gh` arguments, and for redaction still preceding truncation.
- Check hash inputs, ledger line shape, `ledgerRepo`, and the legacy-hash fallback together; a mismatch strands or duplicates proposals.
- Check lock changes against stale-PID takeover, PID-file ownership on release, and the ledger-writable-before-push ordering.
- Check frontmatter, path, symlink, and tree-clash validation as one surface; weakening one check reopens writes outside the skill dir.
- Check `prBindsToSkill` and `fetchPrView` together: binding relies on exact path matching against a file list capped at `GH_FILES_LIMIT`, and malformed `gh` output must stay a 502, never a guess.

<!-- openwiki:generated -->

## Used by

- `packages/cli/src/skills.ts`
- `packages/mcp-server/src/agent-card.ts`
- `packages/mcp-server/src/dataplane/features/skills/intake.ts`
- `packages/mcp-server/src/dataplane/features/skills/proposals.ts`
- `packages/mcp-server/src/dataplane/features/skills/review.ts`
- `packages/mcp-server/src/dataplane/features/skills/shared.ts`
- `packages/mcp-server/src/dataplane/features/skills/testkit.ts`
- `packages/mcp-server/src/docs-ingest.ts`
- `packages/mcp-server/src/docs-migrate.ts`
- `packages/mcp-server/src/index-row-mappers.ts`
- `packages/mcp-server/src/index-store.ts`
- `packages/mcp-server/src/mcp.ts`
- `packages/mcp-server/src/planning/index.ts`
- `packages/mcp-server/src/planning/position.ts`
- `packages/mcp-server/src/server.ts`
- `packages/projector/src/skills-governance.ts`
- `packages/projector/src/skills.ts`

## Files

- `packages/mcp-server/src/skills/frontmatter.ts`
- `packages/mcp-server/src/skills/propose.ts`
- `packages/mcp-server/src/skills/registry.ts`
- `packages/mcp-server/src/skills/request.ts`
