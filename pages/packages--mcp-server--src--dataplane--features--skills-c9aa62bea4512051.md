<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/skills","sourcesHash":"5a82467b57360f3c6091d0df0b877712c386689673b9c333a95a4d956fc5f3fb","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/skills/fleet.ts","packages/mcp-server/src/dataplane/features/skills/index.ts","packages/mcp-server/src/dataplane/features/skills/intake.ts","packages/mcp-server/src/dataplane/features/skills/lending.ts","packages/mcp-server/src/dataplane/features/skills/lessons.ts","packages/mcp-server/src/dataplane/features/skills/mining.ts","packages/mcp-server/src/dataplane/features/skills/proposals.ts","packages/mcp-server/src/dataplane/features/skills/review.ts","packages/mcp-server/src/dataplane/features/skills/shared.ts","packages/mcp-server/src/dataplane/features/skills/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/skills

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the skills surface of the data plane as seventeen state-machine features, `CF-SKILLS-01` to `CF-SKILLS-17`, covering proposal review through lending, withdrawal, rollout, and lesson follow-through.

## Interface

`packages/mcp-server/src/dataplane/features/skills/index.ts` exports `skillsModules(library, embedder)`, which assembles all features in order, `SKILLS_MODULES` bound to `liveLibrary` and `liveEmbedder`, and re-exports `recalledLoanLines` and `withLendGrants` from `packages/mcp-server/src/dataplane/features/skills/lending.ts`. Feature factories are `proposalModules` in `packages/mcp-server/src/dataplane/features/skills/proposals.ts` (`CONTEST`, `SIMILARITY`, `REFERENCE`), `intakeModules` in `packages/mcp-server/src/dataplane/features/skills/intake.ts` (`REFUSED`, `DECLINE`, `HELD`), `reviewModules` in `packages/mcp-server/src/dataplane/features/skills/review.ts` (`REVIEW`, `BACKFILL`, `ATTESTATION`, plus `latestApproved`, imported by fleet code), `fleetModules` in `packages/mcp-server/src/dataplane/features/skills/fleet.ts` (`WITHDRAWAL`, `ROLLOUT`, with `OBSERVED_ACTION`, `RECEIPT_ACTION`, and `ROLLOUT_DEADLINE_MS`), `miningModule` in `packages/mcp-server/src/dataplane/features/skills/mining.ts` (`MINING`, `CLAIM_LEASE_MS`), `lendingModules` in `packages/mcp-server/src/dataplane/features/skills/lending.ts` (`GRANT`, `LOAN`, plus `lendGrantOf` and `activeLendGrants`), and `lessonModules` in `packages/mcp-server/src/dataplane/features/skills/lessons.ts` (`LANE`, `CITATION`, `TEACHABLE`, `CITATION_DUE_DAYS`). `packages/mcp-server/src/dataplane/features/skills/shared.ts` exports shared validators (`NONE`, `SkillName`, `Slug`, `Note`, `Sha`, `PrNumber`, `Library`), `registryRows`, `written`, `wrongLibrary`, `sha256`, `digests`, `divergence`, `isSurfaceActor`, the `SkillLibrary`/`LibraryPort` types, `gitLibrary`, and `liveLibrary`. `packages/mcp-server/src/dataplane/features/skills/proposals.ts` also exports `brokenReferences` and `SIMILARITY_THRESHOLD`. Callers inside the given source are the engine's `feature`/`creation`/`action`/`query` registrations, each module's own `sweep` and `observe` handlers, and cross-module calls through `context.features.act`, `create`, and `get`.

## Contracts

Records are keyed deterministically, typically from library, name, and a merge SHA, PR number, timestamp, or content hash, so re-creation replays onto the same record. Guards enforce role separation: proposers cannot take their own review, rule on their own similarity case, or accept their own lane lesson; only the borrower acknowledges a loan, only the owner or an operator revokes a grant, and self-lending is refused. Withdrawal creation requires a retired registry row whose `decided_at` matches the input and no approved row; rollout creation requires an approved row for the exact merge SHA. Time bounds are fixed constants: review deadline 72 hours, rollout deadline one hour, mining and refused-draft leases, and retention windows of 14, 30, and 90 days in the respective modules. Failure behaviour is explicit: `registryRows` throws when no index is configured, `SkillLibrary` methods throw rather than return guesses, malformed projector payloads are skipped by `safeParse` checks, a similarity scoring failure returns a guard refusal leaving the record pending, a reference check stays queued when the tree lacks `SKILL.md` or the mirror read throws, a held-write transport failure leaves the record `approved` for the sweep, and `recallCause` and `teachables` throw when the index is absent. Several sweeps catch registry read failures and abort or skip rather than acting on an empty result.

## Connections

All modules depend on `../../engine/types.ts` for `feature`, `action`, `creation`, `query`, `walkRecords`, `walkLedger`, and `writerOf`, and on `../../catalogue/skills.ts` for record data types. `packages/mcp-server/src/dataplane/features/skills/shared.ts` reaches the substrate index for registry rows and ledger events, and implements the library port over `gh pr view` and a locked local git mirror. Modules additionally call substrate methods `proposeSkill`, `approveSkill`, `writeMemory`, `memoryForget`, `teachablesForSurface`, `getGraph`, and `emit`; similarity uses a TEI embedder from `packages/mcp-server/src/dataplane/features/skills/proposals.ts`, and intake and lessons use redaction, skill-file scanning, memory-subject normalization, and teachable classification helpers.

## Review notes

Check the `WeakMap` coupling between guards and `data` functions in fleet, proposals, review, and lessons modules: stored guard results such as receipts, judgements, scores, and comparisons are only populated when the guard ran on the same action context. Check writer filtering on ledger reads, since several paths trust only `substrate`- or `server`-written events and silently drop others. Check sweep idempotence around record keys and replayed events, lock names around lending and teachable confirmation, and any change to time constants or `deps.now()` usage, which guards compare directly for leases, deadlines, and retention.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/skills/fleet.ts`
- `packages/mcp-server/src/dataplane/features/skills/index.ts`
- `packages/mcp-server/src/dataplane/features/skills/intake.ts`
- `packages/mcp-server/src/dataplane/features/skills/lending.ts`
- `packages/mcp-server/src/dataplane/features/skills/lessons.ts`
- `packages/mcp-server/src/dataplane/features/skills/mining.ts`
- `packages/mcp-server/src/dataplane/features/skills/proposals.ts`
- `packages/mcp-server/src/dataplane/features/skills/review.ts`
- `packages/mcp-server/src/dataplane/features/skills/shared.ts`
- `packages/mcp-server/src/dataplane/features/skills/testkit.ts`
