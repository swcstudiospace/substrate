<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/ultrathink (1/2)","sourcesHash":"abe24fce1530123154392c83ee1fd8f301dab55348bb351186de31e364330606","sourceSha":"c0aafe5d623813460325189925f91d6ee60c285f","sources":["packages/mcp-server/src/dataplane/features/ultrathink/amendment.ts","packages/mcp-server/src/dataplane/features/ultrathink/assumption.ts","packages/mcp-server/src/dataplane/features/ultrathink/coordination.ts","packages/mcp-server/src/dataplane/features/ultrathink/drift.ts","packages/mcp-server/src/dataplane/features/ultrathink/evidence.ts","packages/mcp-server/src/dataplane/features/ultrathink/gate.ts","packages/mcp-server/src/dataplane/features/ultrathink/index.ts","packages/mcp-server/src/dataplane/features/ultrathink/judging.ts","packages/mcp-server/src/dataplane/features/ultrathink/queue.ts","packages/mcp-server/src/dataplane/features/ultrathink/review.ts","packages/mcp-server/src/dataplane/features/ultrathink/shared.ts","packages/mcp-server/src/dataplane/features/ultrathink/test-support.ts"]} -->
# packages/mcp-server/src/dataplane/features/ultrathink (1/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the ultrathink dataplane features that coordinate amendments, execution, review, and evidence for a running plan graph.

## Interface

- `packages/mcp-server/src/dataplane/features/ultrathink/index.ts` exports `ULTRATHINK_MODULES`, an ordered `FeatureModule[]` assembled from the other files; it also imports `erasureModule` and `trackerModule`, whose definitions are not in the given source.
- `packages/mcp-server/src/dataplane/features/ultrathink/amendment.ts` exports `AmendmentData` and `amendmentModule` (`CF-ULTRATHINK-01`); `packages/mcp-server/src/dataplane/features/ultrathink/assumption.ts` exports `AssumptionData`/`assumptionModule` (`CF-ULTRATHINK-03`) and `FollowUpData`/`followUpModule` (`CF-ULTRATHINK-18`); `packages/mcp-server/src/dataplane/features/ultrathink/coordination.ts` exports `OverlapData`/`overlapModule` (`CF-ULTRATHINK-06`) and `HandoffData`/`handoffModule` (`CF-ULTRATHINK-12`).
- `packages/mcp-server/src/dataplane/features/ultrathink/drift.ts` exports `SpecData`/`specModule` (`CF-ULTRATHINK-08`) and `TouchedNode`/`DriftData`/`driftModule` (`CF-ULTRATHINK-10`); `packages/mcp-server/src/dataplane/features/ultrathink/evidence.ts` exports `EvidenceData`/`evidenceModule` (`CF-ULTRATHINK-15`); `packages/mcp-server/src/dataplane/features/ultrathink/gate.ts` exports `GateData`/`waveGateModule` (`CF-ULTRATHINK-02`) and `SideEffect`/`CompensationData`/`compensationModule` (`CF-ULTRATHINK-17`).
- `packages/mcp-server/src/dataplane/features/ultrathink/judging.ts` exports `LABELS_PER_RUBRIC` (5), `Candidate`/`ContestData`/`contestModule` (`CF-ULTRATHINK-07`), and `CalibrationData`/`calibrationModule` (`CF-ULTRATHINK-11`); `packages/mcp-server/src/dataplane/features/ultrathink/queue.ts` exports `PromptData`/`answerProblems`/`promptQueueModule` (`CF-ULTRATHINK-04`) and `CeilingData`/`ceilingModule` (`CF-ULTRATHINK-05`); `packages/mcp-server/src/dataplane/features/ultrathink/review.ts` exports `FindingData`/`findingModule` (`CF-ULTRATHINK-13`) and `ConstraintData`/`constraintModule` (`CF-ULTRATHINK-14`).
- `packages/mcp-server/src/dataplane/features/ultrathink/shared.ts` exports the schemas, `recordKey`, `digest`/`shortDigest`, `loadGraph`, `actionOf`, `payloadString(s)`, `facts`, `reporter`, `ownerFacts`, `participants`, `participantFacts`, `allRecords`, `ownerRefusal`, `planOwnerRefusal`, `boundRefusal`, `nodeRefusal`, `repoRefusal`, `isLive`/`isTerminal`/`isStarted`, `waveOf`/`waveNodes`, `AMENDMENT`, `appliedAmendments`, `reworkLanded`, `proposeAmendment`, `planHead`, and `claimRevision`. `packages/mcp-server/src/dataplane/features/ultrathink/test-support.ts` exports `OWNER`/`EXECUTOR`/`REVIEWER`/`OPERATOR`, `PLAN`, `REPO`, `node`, `world`, `record`, and `stateOf` for tests. The engine invokes each feature's `create`, `actions`, `queries`, `observe`, and `sweep`; features also call each other via `context.features.create/act/get/list`.

## Contracts

- Amendments refuse when `baseRevision` differs from `planHead`, when a completed node is invalidated without `ownerOverride`, or when live holders have not sent `ultrathink.plan.amend.ack`; `apply` then calls `claimRevision`, which returns false on a versioned-subject conflict and throws when the claim is neither accepted-and-persisted nor a conflict. Applied amendments supersede older `awaiting_ack` amendments and void `proven` evidence records.
- `ownerRefusal` admits server, operator, graph surface, or a surface named in an owner-written `ultrathink.plan.delegate` fact; `planOwnerRefusal` admits only server, operator, or the graph surface. `repoRefusal` refuses when the graph's repo differs from the supplied repo. Several helpers throw `plan … cannot be read` when `loadGraph` returns null after a null check, while `detect` in `packages/mcp-server/src/dataplane/features/ultrathink/coordination.ts` catches errors, increments module-level `misses`, and continues.
- Follow-ups assign `seq` under a per-plan lock as max existing + 1 and refuse application while an earlier follow-up is `queued` or `classified`. Overlap `sequence`/`split` require the caller to own one side and the other owner to have written a matching `ultrathink.overlap.accept` fact. Handoff creation refuses a fence not newer than all earlier fences or any still-open handoff; `fence` query allows only the latest transferred record's fence and `toHost`.
- Evidence `prove` requires receipts found by walking `tool.call` ledger events where `writerOf(event) === event.surface`, with matching `session_id`, `claimedBy`, and `outcome === "ok"`; claimant and verifier must differ. Gate `dispatch` returns `allowed: false, basis: "unknown-node"` for unknown nodes, and `gateStatus` catches record-read errors, falling back to the in-process `knownHolds` set or `assumed-open`. Ceiling `grant` is serialized by the `ultrathink:budget` lock and refuses when no qualifying daily-remainder fact exists or the grant exceeds remainder minus pledged grants.

## Connections

- All features depend on `feature`, `action`, `creation`, `query`, and related types from `packages/mcp-server/src/dataplane/features/ultrathink/shared.ts`'s imported engine types, on `zod` schemas for input validation, and on `Surface` and substrate graph/ledger access through `loadGraph`, `facts`, `walkLedger`, and `walkRecords`.
- `packages/mcp-server/src/dataplane/features/ultrathink/shared.ts` uses `planWaves` for wave derivation, `Bun.CryptoHasher` for digests, and `deps.substrate.writeMemory` with `versionedSubjects: ["planning-doc:"]` for revision claims. `packages/mcp-server/src/dataplane/features/ultrathink/evidence.ts` uses `buildToolCallReceipt` and `ToolCallReceipt`; `packages/mcp-server/src/dataplane/features/ultrathink/amendment.ts` and `packages/mcp-server/src/dataplane/features/ultrathink/assumption.ts` import types from the catalogue.

## Review notes

- Check any change to `planHead`, `claimRevision`, or `recordKey` against every feature that keys records by plan, wave, node, or revision, since key prefixes drive `allRecords` lookups and supersede/void scans.
- Check guard changes separately for owner, delegate, operator, server, participant, and live-lease-holder actors; the files use different refusal helpers for different actions.
- Check `observe` and `sweep` changes for repeated `features.act` calls on records whose guards will refuse, and for the 15–120 second sweep intervals declared per feature.
- Check ledger-fact trust: many guards filter by `reporter`, `writerOf`, `participants`, or `trustedRunner`, and receipt, verdict, acknowledgement, and candidate handling each apply different writer checks.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/ultrathink/amendment.ts`
- `packages/mcp-server/src/dataplane/features/ultrathink/assumption.ts`
- `packages/mcp-server/src/dataplane/features/ultrathink/coordination.ts`
- `packages/mcp-server/src/dataplane/features/ultrathink/drift.ts`
- `packages/mcp-server/src/dataplane/features/ultrathink/evidence.ts`
- `packages/mcp-server/src/dataplane/features/ultrathink/gate.ts`
- `packages/mcp-server/src/dataplane/features/ultrathink/index.ts`
- `packages/mcp-server/src/dataplane/features/ultrathink/judging.ts`
- `packages/mcp-server/src/dataplane/features/ultrathink/queue.ts`
- `packages/mcp-server/src/dataplane/features/ultrathink/review.ts`
- `packages/mcp-server/src/dataplane/features/ultrathink/shared.ts`
- `packages/mcp-server/src/dataplane/features/ultrathink/test-support.ts`
