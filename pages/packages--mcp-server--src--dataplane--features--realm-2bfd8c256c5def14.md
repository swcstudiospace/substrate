<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/realm","sourcesHash":"e2e613e2b5fe59e304f2513ed035e12cd17ac815803a7fd1004e50ab8761a03f","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/realm/artefacts.ts","packages/mcp-server/src/dataplane/features/realm/audit-repair.ts","packages/mcp-server/src/dataplane/features/realm/budgets.ts","packages/mcp-server/src/dataplane/features/realm/effects.ts","packages/mcp-server/src/dataplane/features/realm/egress.ts","packages/mcp-server/src/dataplane/features/realm/exec-control.ts","packages/mcp-server/src/dataplane/features/realm/fork-race.ts","packages/mcp-server/src/dataplane/features/realm/held-writes.ts","packages/mcp-server/src/dataplane/features/realm/index.ts","packages/mcp-server/src/dataplane/features/realm/path-intents.ts","packages/mcp-server/src/dataplane/features/realm/policy-epochs.ts","packages/mcp-server/src/dataplane/features/realm/secret-leases.ts","packages/mcp-server/src/dataplane/features/realm/services.ts","packages/mcp-server/src/dataplane/features/realm/shared.ts","packages/mcp-server/src/dataplane/features/realm/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/realm

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the realm dataplane features that govern held writes, execution, policy, network, secrets, services, path claims, audit repair, effect undo, budgets, fork races, and artefact release.

## Interface

- `packages/mcp-server/src/dataplane/features/realm/index.ts` exports `REALM_MODULES`, an ordered list of twelve features: `heldWrites` (`CF-REALM-01`), `execControl` (`CF-REALM-02`), `policyEpochs` (`CF-REALM-03`), `egressTickets` (`CF-REALM-04`), `secretLeases` (`CF-REALM-05`), `services` (`CF-REALM-06`), `pathIntents` (`CF-REALM-07`), `auditRepair` (`CF-REALM-08`), `effects` (`CF-REALM-09`), `budgetRaises` (`CF-REALM-10`), `forkRaces` (`CF-REALM-11`), and `artefacts` (`CF-REALM-12`).
- Each feature exports a data interface (for example `HeldWriteData`, `PolicyEpochData`, `ArtefactData`) and defines creation input, record key derivation, actions with `from`/`to` states and roles, and optionally queries, observers, and sweeps.
- `packages/mcp-server/src/dataplane/features/realm/policy-epochs.ts` exports `confinementSchema`, `Confinement`, `policyDigestOf`, and `activeConfinement`; `artefacts.ts`, `egress.ts`, and `secret-leases.ts` call `activeConfinement` in guards.
- `packages/mcp-server/src/dataplane/features/realm/budgets.ts` exports `hostSession`, used internally to locate host capacity observations.
- Queries exposed: `heldWrites.approved`, `egressTickets.enforce`, `policyEpochs.pending` and `admits`, `secretLeases.usable`, `services.status`, `effects.plan`, and `forkRaces.losers`.
- `packages/mcp-server/src/dataplane/features/realm/testkit.ts` exports test actors (`daemon`, `reviewer`, `scanner`, `operator`), `rig()`, `record`, `create`, `move`, `stateOf`, `refused`, and `activate`, and builds its harness from `REALM_MODULES`.

## Contracts

- Creation keys derive from `keyOf` in `packages/mcp-server/src/dataplane/features/realm/shared.ts` (readable head plus `sha256` of the JSON tuple), so retries with the same tuple target the same record; `policyEpochs` instead keys on `epoch:<​n>` and rejects a different digest for an existing epoch, and `auditRepair` adds `sessionId` to the key only when `headDigest` is the all-zero genesis value.
- Guards return a refusal string or `null`; examples: `heldWrites` refuses self-review and unknown-writer review by non-operators, `artefacts.release` requires the scanned digest to equal the stored digest, empty findings, and a destination equal to or under an allowed release root with no `..` segment, and `execControl` requires strictly increasing `seq` values and all-`T` process states to reach `paused`.
- State progressions are closed: actions only fire from their listed `from` states, and terminal outcomes such as `destroyed`, `resealed`, `refused`, `applied`, `adopted`, `discarded`, `exhausted`, and `failed` have no outgoing actions in the shown code.
- Time-based exits are driven by sweeps and `passed` comparisons against `decideBy`, `deadline`, `retainUntil`, `until`, `expiresAt`, or `waitUntil`; `egressTickets.enforce` additionally filters out grants whose `until` has passed at query time.
- Cross-record checks include `budgetRaises` summing `granted`/`applied` raises against the latest host capacity observation under a per-host/resource lock, `pathIntents` refusing conflicting segment-overlapping claims and deadlock cycles under a per-crew lock, and `forkRaces.adopt` requiring a passed fork and an unchanged origin digest with no intervening `file.edit` ledger entries.
- `secretLeases.redeem` only succeeds when prior distinct `useId` observations count at least `maxUses - 1`; earlier uses remain observations rather than state transitions.

## Connections

- All features depend on `../../engine/types.ts` for `feature`, `action`, `creation`, `query`, `walkLedger`, `walkRecords`, `writerOf`, and context types, and on `zod` for strict input schemas.
- `packages/mcp-server/src/dataplane/features/realm/shared.ts` depends on `node:crypto` and provides `sessionIdSchema`, `digestSchema`, `textSchema`, `surfaceSchema`, `sha256`, `keyOf`, `isoIn`, `passed`, `actionOf`, `observations`, and `sweepDue`.
- Several features read ledger or note observations through `observations` and `walkLedger`, filtered by session, action name, and writer; observers react to `session.end` events and to named note actions such as `realm.fork.bound` and `realm.epoch.applied`.

## Review notes

- Check any change to key derivation, since it changes record identity and deduplication for existing callers.
- Check guard ordering and actor checks (`role`, `actor.surface`, `record.owner`, `isOperator`) together, especially where a guard compares against `record.data.reviewer`, `judge`, `scanner`, or `by`.
- Check list limits (`limit: 500` or `100`) in sweeps, `capacityRefusal`, `intentsOf`, and queries, since records beyond the limit are not examined.
- Check prefix and overlap logic (`covers`, `overlaps`, destination root matching) for segment-boundary and `..` cases.
- Check that new observation-based guards filter by writer and `since: record.createdAt` where neighbouring features do, and that sweep intervals and `passed` boundary behaviour (`>=`) remain consistent.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/realm/artefacts.ts`
- `packages/mcp-server/src/dataplane/features/realm/audit-repair.ts`
- `packages/mcp-server/src/dataplane/features/realm/budgets.ts`
- `packages/mcp-server/src/dataplane/features/realm/effects.ts`
- `packages/mcp-server/src/dataplane/features/realm/egress.ts`
- `packages/mcp-server/src/dataplane/features/realm/exec-control.ts`
- `packages/mcp-server/src/dataplane/features/realm/fork-race.ts`
- `packages/mcp-server/src/dataplane/features/realm/held-writes.ts`
- `packages/mcp-server/src/dataplane/features/realm/index.ts`
- `packages/mcp-server/src/dataplane/features/realm/path-intents.ts`
- `packages/mcp-server/src/dataplane/features/realm/policy-epochs.ts`
- `packages/mcp-server/src/dataplane/features/realm/secret-leases.ts`
- `packages/mcp-server/src/dataplane/features/realm/services.ts`
- `packages/mcp-server/src/dataplane/features/realm/shared.ts`
- `packages/mcp-server/src/dataplane/features/realm/testkit.ts`
