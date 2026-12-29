<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/planning (1/2)","sourcesHash":"53af4fad6c830e00df338617fb6e7ea51c53b140c4d83760b30b86f38d8e0bca","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/planning/blockers.ts","packages/mcp-server/src/dataplane/features/planning/changesets.ts","packages/mcp-server/src/dataplane/features/planning/checkpoints.ts","packages/mcp-server/src/dataplane/features/planning/diff3.ts","packages/mcp-server/src/dataplane/features/planning/divergence.ts","packages/mcp-server/src/dataplane/features/planning/documents.ts","packages/mcp-server/src/dataplane/features/planning/findings.ts","packages/mcp-server/src/dataplane/features/planning/gates.ts","packages/mcp-server/src/dataplane/features/planning/holds.ts","packages/mcp-server/src/dataplane/features/planning/index.ts","packages/mcp-server/src/dataplane/features/planning/merge.ts","packages/mcp-server/src/dataplane/features/planning/policy.ts","packages/mcp-server/src/dataplane/features/planning/position.ts","packages/mcp-server/src/dataplane/features/planning/programme.ts","packages/mcp-server/src/dataplane/features/planning/remote.ts","packages/mcp-server/src/dataplane/features/planning/seals.ts","packages/mcp-server/src/dataplane/features/planning/shared.ts"]} -->
# packages/mcp-server/src/dataplane/features/planning (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase implements the planning dataplane features CF-PLANNING-01 to CF-PLANNING-17, including checkpoints, holds, merges, blockers, policies, and programme gates.

## Interface

`packages/mcp-server/src/dataplane/features/planning/index.ts` exports `PLANNING_MODULES`, the ordered list of all feature modules, and re-exports `planningWriteGate`, `planningLandingRefusal`, `programmeHeld`, and `planningSealRefusal` for callers outside the directory.

Each feature file exports its module and record types: `checkpoints`/`CheckpointData` in `packages/mcp-server/src/dataplane/features/planning/checkpoints.ts`, `holds`/`HOLD_ID`/`HoldData`/`phasesNamed`/`openConflicts`/`signatureOf` in `packages/mcp-server/src/dataplane/features/planning/holds.ts`, `remoteCheckouts`/`RemoteData` in `packages/mcp-server/src/dataplane/features/planning/remote.ts`, `positionJournal`/`PositionData`/`isRegression`/`recordPosition`/`observePositions` in `packages/mcp-server/src/dataplane/features/planning/position.ts`, `mergeSessions`/`MergeData` in `packages/mcp-server/src/dataplane/features/planning/merge.ts`, `changeSets`/`ChangeSetData`/`WITHDRAWN`/`driveChangeSet` in `packages/mcp-server/src/dataplane/features/planning/changesets.ts`, `sectionSeals`/`SealData` in `packages/mcp-server/src/dataplane/features/planning/seals.ts`, `programmeGates`/`programmeBaselines`/`ProgrammeGateData`/`BaselineData`/`reconcileProgramme` in `packages/mcp-server/src/dataplane/features/planning/programme.ts`, `blockerHolds`/`BlockerData`/`Blocker`/`outstandingBlockers`/`syncBlockers` in `packages/mcp-server/src/dataplane/features/planning/blockers.ts`, `verdictFindings`/`FindingData` in `packages/mcp-server/src/dataplane/features/planning/findings.ts`, `receiptPolicies`/`PolicyData`/`Landing`/`planningReceiptRefusal` in `packages/mcp-server/src/dataplane/features/planning/policy.ts`, `divergenceCases`/`DivergenceData`/`ContinuumRepairPort`/`reconcileDivergence` in `packages/mcp-server/src/dataplane/features/planning/divergence.ts`, `gateQuestions`/`GateData`/`openGate`/`observeGate` in `packages/mcp-server/src/dataplane/features/planning/gates.ts`, and `graphDocuments`/`DocumentData`/`DocumentIssue`/`judgeDocument` in `packages/mcp-server/src/dataplane/features/planning/documents.ts`.

`packages/mcp-server/src/dataplane/features/planning/diff3.ts` exports pure functions `merge3` and `render` plus types `Segment` and `Merge`, called by `merge.ts`. `packages/mcp-server/src/dataplane/features/planning/shared.ts` exports schemas `Id`, `Short`, `RepoName`, `Sha256Hex`, `Empty`, `Scope`, `DocId`, `SectionText`, helpers `sha256`, `digestOf`, `isoAfter`, `isPast`, `allRecords`, `graphIndex`, `graphView`, `TERMINAL`, `allTerminal`, `repoGranted`, `graphGranted`, `holdsClaim`, `scopeAccess`, `readSection`, `writeSection`, `field`, `actionOf`, `announce`, `importChain`, and constant `FINDINGS_ID`.

Internal callers visible here: `changesets.ts` and section writes call `planningSealRefusal`; `findings.ts` calls `syncBlockers`; `policy.ts` composes `planningBlockerRefusal` then `planningReceiptRefusal` into `planningLandingRefusal`; feature `create.effect`, `observe.handle`, and `sweep.run` handlers call the exported reconciler functions.

## Contracts

Record keys are composite strings built in each `creation.key`, typically joining graph, node, document, or digest parts with `|`; `Id` in `shared.ts` excludes `|` by regex. State changes only occur through declared `action` entries with `from`, `to`, `role`, and `guard`; a guard returning a string prevents that move.

`blockers.ts`: `outstandingBlockers` selects findings for one graph whose severity is `critical` or `high` and whose state is neither `verified` nor `dismissed`, and attaches `fixers` from fix records targeting them. `planningBlockerRefusal` creates the hold before reading findings, and in `enforce` mode returns a refusal for unwaived blockers or for any thrown error; in `shadow` mode both cases return `null`. `waive` requires graph grant, refuses claim holders who are not operators, refuses when nothing is outstanding, and refuses a surface listed in any blocker's `fixers`.

`findings.ts`: a fix or re-review moves a finding only when the answering record exists, has the matching `node_kind`, targets the finding, matches the required `outcome`, and is not already in the finding's `consumed` list. A re-review by a surface that wrote a fix of the same finding is refused in both the creation guard and the action guard; a fix older than `reopenedAt` cannot move a `reopened` finding. Creation refuses non-server inputs carrying `by` or `at`.

`changesets.ts`: input requires 1–32 edits with distinct sections, each text trimmed, redacted, and re-validated through `SectionText`. `driveChangeSet` writes only when the standing version equals `expectedVersion` and `planningSealRefusal` returns `null`; a write result of `null` stops for retry, and any other failure moves the set to `compensating`, which restores only sections still matching `landed` for that set, using `previousText` or `WITHDRAWN`.

`holds.ts`: `planningWriteGate` returns allow when no phase is named or no open conflict matches; when presence is unreadable it returns refusal in `enforce` and allow in `shadow`. An unexpired `overridden` hold for the same conflict signature allows the write.

`policy.ts`: `planningReceiptRefusal` reads all standing policies in one `policiesOf` call; a receipt qualifies only when its stored event exists, its action is in `acceptedActions`, its writer is authenticated, it is not written by the landing surface when `independentSurface` is set, and it does not report failure. If policies cannot be read it falls back to a `WeakMap` memo keyed by `context.features`, defaulting to the caller's `unknown` mode.

`diff3.ts`: `merge3` splits on `\n`, aligns base to each side by longest common subsequence, emits unchanged or one-side-changed chunks directly, splits equal-length multi-line chunks line by line, and otherwise records a hunk with `resolution: null`. `render` throws when a referenced hunk is missing or unresolved.

`documents.ts`: `judgeDocument` caps errors at 20, computes `contentHash` from the cleaned document when valid and from canonical JSON without `meta` when invalid. Creation keys revisions by graph and content hash and assigns `revision` as the count of existing revisions plus one under a per-graph lock.

`gates.ts`: `operatorAnswer` returns a decision only when HTIL routing is enabled, the row is answered, and `answered_by` is in `operatorSurfaces`; `approve` and `reject` additionally require the node still to be in the recorded gate sequence. `divergence.ts`: `reconcileDivergence` skips nodes with verdict `unknown`, creates cases only for `diverged`, and throws when the continuum reply is not status 200. `programme.ts`: a node is `landed` only when it has registered members and every member graph exists and is `allTerminal`; `programmeHeld` returns `unreadable` with empty nodes when the chain or programme cannot be read. `checkpoints.ts`: `viewOf` takes steps from the latest revision by `createdAt` when one exists; `settle` moves `open` to `partial`, `partial` to `complete`, and `complete` back to `partial` according to `planResume` output.

Sweeps re-drive unfinished work on fixed intervals: changesets every 30 seconds, gates every 30 seconds, blockers, holds, position, and remote every 60 seconds, checkpoints, programme, divergence, documents, and seals every 120 seconds, findings and merges every 300 seconds.

## Connections

All feature modules depend on `feature`, `creation`, `action`, and where present `query` from `packages/mcp-server/src/dataplane/features/planning/../../engine/types.ts` as imported in each file, on record types from `../../catalogue/planning.ts`, and on `shared.ts` for section reads and writes through `deps.substrate.planningSectionRead` and `planningSectionWrite`, graph views through `deps.substrate.index.getGraph`, and ledger walks through `walkLedger` and `walkRecords`.

Specific dependencies: `blockers.ts`, `findings.ts`, and `shared.ts` use `verdict-graph.ts` folding and `importChain`; `documents.ts` uses `graph-model/canonical.ts`, `graph-model/diff.ts`, and `graph-model/validate.ts`; `checkpoints.ts` uses `planning/checkpoint.ts` (`completionKey`, `planResume`); `gates.ts` uses `gpc/machine.ts` and `loop-htil-bus.ts`; `programme.ts` uses `programme-graph.ts` and `event.ts`; `changesets.ts` uses `redact.ts`; `holds.ts`, `merge.ts`, and `seals.ts` use `memory-scope.ts` through `shared.ts`.

## Review notes

Check key construction and `keyPrefix` filters together: several reconciles select records by prefix, so a changed separator or digest length silently changes which records are seen. Check that any new severity, outcome, or node kind is handled in `outstandingBlockers`, the `answer` factory in `findings.ts`, and the creation guard, since the three encode overlapping rules separately.

Check `shadow` versus `enforce` branches in `planningWriteGate`, `planningBlockerRefusal`, and `planningReceiptRefusal` as a set, including the `WeakMap` fallback in `policy.ts`, which is keyed on `context.features` identity. Check waiver and override expiry comparisons against `isPast` and `isoAfter`, and that `waive` in `blockers.ts` still excludes every surface in `fixers`.

Check idempotency inputs: changeset writes derive keys from record key, section, and step; merge applies derive keys from record key and `currentVersion`; remote publishes use the report sequence. A change to any of these alters replay behaviour. Check `render` callers for unresolved hunks, since `merge.ts` stores `merged` during `resolve.data`, where a throw aborts the action.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/planning/blockers.ts`
- `packages/mcp-server/src/dataplane/features/planning/changesets.ts`
- `packages/mcp-server/src/dataplane/features/planning/checkpoints.ts`
- `packages/mcp-server/src/dataplane/features/planning/diff3.ts`
- `packages/mcp-server/src/dataplane/features/planning/divergence.ts`
- `packages/mcp-server/src/dataplane/features/planning/documents.ts`
- `packages/mcp-server/src/dataplane/features/planning/findings.ts`
- `packages/mcp-server/src/dataplane/features/planning/gates.ts`
- `packages/mcp-server/src/dataplane/features/planning/holds.ts`
- `packages/mcp-server/src/dataplane/features/planning/index.ts`
- `packages/mcp-server/src/dataplane/features/planning/merge.ts`
- `packages/mcp-server/src/dataplane/features/planning/policy.ts`
- `packages/mcp-server/src/dataplane/features/planning/position.ts`
- `packages/mcp-server/src/dataplane/features/planning/programme.ts`
- `packages/mcp-server/src/dataplane/features/planning/remote.ts`
- `packages/mcp-server/src/dataplane/features/planning/seals.ts`
- `packages/mcp-server/src/dataplane/features/planning/shared.ts`
