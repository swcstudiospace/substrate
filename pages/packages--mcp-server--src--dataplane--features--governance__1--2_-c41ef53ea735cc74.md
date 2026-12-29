<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/governance (1/2)","sourcesHash":"6ec9ac8ecbe5540b60224842d9f15b2baba1bc0f8e7b05c379a3bf06d82aec79","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/governance/artefact.ts","packages/mcp-server/src/dataplane/features/governance/board.ts","packages/mcp-server/src/dataplane/features/governance/cards.ts","packages/mcp-server/src/dataplane/features/governance/common.ts","packages/mcp-server/src/dataplane/features/governance/completion.ts","packages/mcp-server/src/dataplane/features/governance/court.ts","packages/mcp-server/src/dataplane/features/governance/fixes.ts","packages/mcp-server/src/dataplane/features/governance/gates.ts","packages/mcp-server/src/dataplane/features/governance/handoff.ts","packages/mcp-server/src/dataplane/features/governance/index.ts","packages/mcp-server/src/dataplane/features/governance/questions.ts"]} -->
# packages/mcp-server/src/dataplane/features/governance (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the CF-GOVERNANCE-01 to CF-GOVERNANCE-16 governance features as stateful dataplane feature modules with creations, guarded actions, queries, observers, and periodic sweeps.

## Interface

- `packages/mcp-server/src/dataplane/features/governance/index.ts`: `governanceModules(options)` composes all submodules, resolving HTIL access via `questionsOf`; `GOVERNANCE_MODULES` is its no-options result.
- `packages/mcp-server/src/dataplane/features/governance/common.ts`: exports `GovernancePorts`, `ArtefactRow`, `GatedRetryInput`, `GatedRetry`, `MirrorRepairInput`, `Service`, `service`, `GovernanceOptions`, `Questions`, `questionsOf`, `question`, validation schemas `Id`, `Scope`, `Reason`, `SurfaceName`, `Empty`, and helpers `sha256`, `past`, `after`, `stash`, `readerOf`, `scopeAllows`, `isTerminal`, `graphOf`, `nodeOf`, `holds`, `holdsIn`, `graphEnded`, `memoryEntries`, `events`, `records`, `attempt`, `parties`.
- `packages/mcp-server/src/dataplane/features/governance/artefact.ts`: exports `RETENTION_SECONDS` (90 days), `NOTICE_SECONDS` (7 days), `HoldData`, `artefactModules` (CF-GOVERNANCE-14).
- `packages/mcp-server/src/dataplane/features/governance/board.ts`: exports `TODO_REPORT_ACTION`, `CloseoutData`, `TodoData`, `boardModules` (07, 08).
- `packages/mcp-server/src/dataplane/features/governance/cards.ts`: exports `CardData`, `ReviewedCard`, `reviewedCard` (also used by the internal `card` query), `cardModules` (16).
- `packages/mcp-server/src/dataplane/features/governance/completion.ts`: exports `ForcedData`, `ApprovalData`, `MirrorData`, `completionModules` (11, 12, 13).
- `packages/mcp-server/src/dataplane/features/governance/court.ts`: exports `FollowData`, `AppealData`, `reservedCourtSubject`, `rulingDigestOf`, `overruledEntries`, `underAppeal`, `courtModules` (01, 02).
- `packages/mcp-server/src/dataplane/features/governance/fixes.ts`: exports `FixData`, `fixModules` (15). `packages/mcp-server/src/dataplane/features/governance/gates.ts`: exports `Attestation`, `RatifyData`, `WithdrawData`, `answerDigestOf`, `withdrawnQuestions`, `gatePrecedent`, `WITHDRAWAL_DISPOSITION_ACTION`, `gateModules(questions)` (03, 04).
- `packages/mcp-server/src/dataplane/features/governance/handoff.ts`: exports `DOD_JUDGEMENT_ACTION`, `DodData`, `StrandedData`, `handoffModules` (09, 10). `packages/mcp-server/src/dataplane/features/governance/questions.ts`: exports `DeliveryData`, `ExpiredData`, `questionModules(questions)` (05, 06).
- Within the sources, sweeps and observers call `context.features.create`/`act` and the `attempt` helper; external callers are not shown except through the engine `feature`/`creation`/`action`/`query` registrations.

## Contracts

- Guards return a refusal string to block a transition or `null` to allow it; several helpers throw instead — `manifests` and `references` in `artefact.ts` when ports or `sql` are missing, `graph` in `fixes.ts` when the verdict chain cannot be read, `memoryEntries` on a degraded page — aborting that call.
- Inputs are `z.strictObject` schemas; digests must match `/^[0-9a-f]{64}$/` where required. Record keys are deterministic composites of scope, identifiers, digests, and epochs.
- Self-action is barred in several places: authors cannot endorse or decline their own teachable, a fixer cannot claim its own fix review, a forcing surface cannot ratify its own forced completion, appellants cannot admit or rehear their own appeal, the sole answerer cannot ratify its own precedent shape, and a DoD receiver cannot judge its own lines.
- Artefact reclaim requires zero references (port references plus a direct `memory_entries` scan, capped at 20), expiry by retention age or scope bytes above 80% of `quotaBytes` (cached 60 seconds per scope), a passed notice window, and a per-digest lock; `reclaim` failing to return bytes blocks the move.
- Card `publish` blocks when no signing key yields a signature; revisions are computed under a per-surface lock from currently live teachables. Board `complete` blocks unless every planned promotion writes with `verified_persisted` and no unplanned entry arrived. Completion retries cap at 6 attempts with exponential backoff (`backoff`, capped at 1800 seconds) and require the lease holder and epoch still to hold. `reviewedCard` serves the in-memory last result with `stale: true`, or an empty stale result, when record reads throw.

## Connections

- All files depend on `../../engine/types.ts` (`feature`, `creation`, `action`, `query`, `walkLedger`, `walkRecords`) and on catalogue types in `../../catalogue/governance.ts`.
- `common.ts` casts `context.deps.substrate` to `Substrate & GovernancePorts`; optional ports (`trackerIssueState`, `retryGatedCompletion`, `repairMirror`, `artefactReferences`, `artefactManifests`, `artefactReclaim`) may be undefined. It also uses `deps.sql` (including a raw query in `artefact.ts`), `deps.config` (memory scope registry, operator surfaces, artefact quota, handoff keys, repo scope, `memoryCourt`), and `deps.now` for all time checks.
- Domain dependencies: `../../../court.ts`, `../../../blackboard.ts` (`distil`, `CLOSED_SUBJECT`), `../../../agent-card.ts`, `../../../handoff.ts` (`signHandoff`), `../../../verdict-graph.ts`, `../../../gate-precedent.ts`, `../../../loop-htil-bus.ts`, `../../../memory-scope.ts`, `../../../memory-policy.ts`, and `../../../config.ts`.

## Review notes

- Check every `from`/`to` pair, `role`, and lock key when states change; `stash` values are set in `guard` and consumed in `data` on the same context, so reordering breaks them.
- Check sweep intervals and `attempt` action ordering, observer filters, and that effects calling `context.features.act` cannot loop unboundedly.
- Check time logic against `deps.now`, pagination limits in `memoryEntries` (20 pages of 100), the 20-reference and other caps, and missing-port branches that must refuse rather than report success.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/governance/artefact.ts`
- `packages/mcp-server/src/dataplane/features/governance/board.ts`
- `packages/mcp-server/src/dataplane/features/governance/cards.ts`
- `packages/mcp-server/src/dataplane/features/governance/common.ts`
- `packages/mcp-server/src/dataplane/features/governance/completion.ts`
- `packages/mcp-server/src/dataplane/features/governance/court.ts`
- `packages/mcp-server/src/dataplane/features/governance/fixes.ts`
- `packages/mcp-server/src/dataplane/features/governance/gates.ts`
- `packages/mcp-server/src/dataplane/features/governance/handoff.ts`
- `packages/mcp-server/src/dataplane/features/governance/index.ts`
- `packages/mcp-server/src/dataplane/features/governance/questions.ts`
