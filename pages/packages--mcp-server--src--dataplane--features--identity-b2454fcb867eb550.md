<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/identity","sourcesHash":"0d61d240c4404528351e860b4e74be3d7fb0c16be0d107d28a87364e019d2879","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/identity/anonymous.ts","packages/mcp-server/src/dataplane/features/identity/attribution.ts","packages/mcp-server/src/dataplane/features/identity/audit-gaps.ts","packages/mcp-server/src/dataplane/features/identity/exposures.ts","packages/mcp-server/src/dataplane/features/identity/grants.ts","packages/mcp-server/src/dataplane/features/identity/holders.ts","packages/mcp-server/src/dataplane/features/identity/index.ts","packages/mcp-server/src/dataplane/features/identity/lockout.ts","packages/mcp-server/src/dataplane/features/identity/revocation.ts","packages/mcp-server/src/dataplane/features/identity/rotation.ts","packages/mcp-server/src/dataplane/features/identity/runtime-rules.ts","packages/mcp-server/src/dataplane/features/identity/screening.ts","packages/mcp-server/src/dataplane/features/identity/seats.ts","packages/mcp-server/src/dataplane/features/identity/shared.ts","packages/mcp-server/src/dataplane/features/identity/shares.ts","packages/mcp-server/src/dataplane/features/identity/tenants.ts","packages/mcp-server/src/dataplane/features/identity/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/identity

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the data plane identity features CF-IDENTITY-01 through CF-IDENTITY-16 as engine state machines plus in-process gates used with a `ServerContext`.

## Interface

`packages/mcp-server/src/dataplane/features/identity/index.ts` exports `createIdentity(ports)`, `IDENTITY`, `IDENTITY_MODULES`, and `IdentityPorts` (`registry`, `audit`, `purge`, `screen`). It instantiates the gate objects — `Attributions`, `Revocations`, `CredentialUses`, `AnonymousCalls`, `AuthFailures`, `Budgets`, `Seats`, `Exposures`, `RuntimeRules`, `AuditGaps` — and 16 feature modules, and re-exports `elevationAllows`, `leaseGrants`, `noteGrantUse`, `screenMessages`, `activeShare`, `mayUseSharedRoom`, `shareHistory`, `meter`, and `storedInIndex`.

Gate entry points called outside the feature definitions include `Attributions.record`, `Revocations.refuses`, `CredentialUses.accepted`/`flush` and `lastUse`, `AnonymousCalls.seen`/`flush`, `AuthFailures.refused`/`admit`, `Exposures.report`/`scrub`, `Seats.refuses`, `AuditGaps.unwritten`/`flush`, `Budgets.limitFor`/`decided`/`effect`, and `RuntimeRules.refresh`/`apply` in `packages/mcp-server/src/dataplane/features/identity/attribution.ts`, `revocation.ts`, `holders.ts`, `anonymous.ts`, `lockout.ts`, `exposures.ts`, `seats.ts`, `audit-gaps.ts`, `grants.ts`, and `runtime-rules.ts`. Each `*Module()` function returns a `FeatureModule` with `create`, `actions`, optional `queries`, `read`, and often a periodic `sweep`.

`packages/mcp-server/src/dataplane/features/identity/shared.ts` exports validation schemas (`DIGEST`, `SHORT`, `NOTE`, `WHEN`, `NO_INPUT`, `BEAT`), `digestOf`, `message`, `ownOrOperator`, `configuredOperator`, `configuredSurface`, `newest`, `note`, `beat`, `covered`, and `keyOfBeat`. `packages/mcp-server/src/dataplane/features/identity/testkit.ts` exports test actors, `TOKENS`, `digest`, `world`, `ok`, `read`, and `refused`.

## Contracts

Creations are mostly `role: "server"`; approvals and lifts typically require `configuredOperator`, which accepts the server actor or a configured operator surface and does not count temporary elevation. Attribution in `attribution.ts` derives `authPath` and fabric principal/credential from `CallAttribution`, and `attribute` requires a fabric principal and credential while `unattribute` requires their absence. Dispute and restore compare principal status and credential revocation against the injected registry view and fail when that view is `null`.

Anonymous retirement in `anonymous.ts` moves `observing → blocked/quiet → approved → retired`, with `retire` also requiring `allowAnonymous` to be false. `quiet` and `approve` require the quiet window to have elapsed, no sighting inside it, and complete beat coverage via `covered`; sightings after `quietSince` or `approvedAt` regress the gate to `blocked`. Revocation in `revocation.ts` enforces sequential generations per digest, rejects digests matching no configured token, prevents approving a revocation that would leave no accepted operator credential, and blocks `lift` while an open exposure names the digest. Rotation in `rotation.ts` requires both digests configured for the surface, forbids a second active rotation for the old digest, and `complete` requires the old digest to be unconfigured or revoked and unused after cutover.

Lockout in `lockout.ts` throttles above 30 refusals and locks above 100 for 15 minutes per source digest and reason; `admit` returns `null` immediately for non-guest surfaces. Elevation, write grants, and budgets in `grants.ts` require configured-operator approval, expire by sweep, exclude guest/swarm/`substrate` surfaces from elevation, exclude `dataplane_*` operations, forbid grantee self-approval, and cap budget overrides at 10× the configured class limit. Tenant metering in `tenants.ts` applies only to guest surfaces mapped to a tenant, enforces per-day class limits and `maxStoredItems`, and suspends after more than 50 refusals in a day.

Buffers are bounded or restored on failure: `AnonymousCalls` caps distinct pending keys at 200 and restores unstored rows without writing a beat; `CredentialUses.flush` does the same; `AuditGaps` caps its queue at 1,000 and emits an overflow record, skips `fail-closed` tools, and uses `gapMarker` checks before appending late records. Several readers fail closed on storage errors — `elevationAllows` returns `false`, `leaseGrants` returns `[]`, `activeShare` returns `null`, `Budgets.limitFor` returns `null`, and `screenMessages` substitutes `HELD_TEXT` — while `Revocations` and `RuntimeRules` retain their last successfully loaded sets and `meter` admits reads but not writes when metering throws.

## Connections

All modules depend on `action`, `creation`, `feature`, `query`, and `walkRecords` from `packages/mcp-server/src/dataplane/features/identity/../../engine/types.ts` (as imported), on `zod` schemas for inputs, and on catalogue types from `../../catalogue/identity.ts`. Configuration comes from `SubstrateConfig`: configured tokens, operator surfaces, `allowAnonymous`, admission classes, and guest tenant mappings. Cross-feature references include holders and seats checking `CF-IDENTITY-02`, exposures linking `CF-IDENTITY-02` revocations and `CF-IDENTITY-03` rotations, seats creating `CF-MEMORY-10` forget jobs through `forgetSeat`, and shares checking seats from `CF-IDENTITY-10`. External collaborators are the fabric registry view, the audit sink and `auditMode`, the redactor in `redact.ts`, governed-forget helpers, and SQL access to `memory_entries` for seat purging and tenant stored counts.

## Review notes

Check any change to role or guard predicates first, especially `configuredOperator` versus `actor.isOperator`, writer/owner self-approval exclusions, and guest-surface exclusions. Verify key derivation and generation counters in `revocation.ts`, `rotation.ts`, `seats.ts`, and `tenants.ts`, since records are located by digest-, tenant-, day-, and countdown-encoded keys.

Review time logic carefully: many guards compare ISO strings lexicographically while others use `Date.parse` or millisecond arithmetic, and quiet, dormancy, shadow, retry, and recheck windows all depend on `deps.now()`. Check sweep ordering and first-success behaviour, notably the anonymous gate's ordered action attempts, rotation's `open`/`withdraw`, `abort`/`cutover`, and `complete` fallbacks, and exposure `resolve` falling back to `unlink`. For flush and refresh paths, confirm failed creates restore or retain prior state, single-flight promises clear after completion, and no coverage beat is written for a partially failed flush.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/dataplane/features/corpus/refusal-rescan.ts`
- `packages/mcp-server/src/dataplane/hooks/identity.ts`
- `packages/mcp-server/src/index.ts`
- `packages/mcp-server/src/mcp-http.ts`
- `packages/mcp-server/src/server.ts`

## Files

- `packages/mcp-server/src/dataplane/features/identity/anonymous.ts`
- `packages/mcp-server/src/dataplane/features/identity/attribution.ts`
- `packages/mcp-server/src/dataplane/features/identity/audit-gaps.ts`
- `packages/mcp-server/src/dataplane/features/identity/exposures.ts`
- `packages/mcp-server/src/dataplane/features/identity/grants.ts`
- `packages/mcp-server/src/dataplane/features/identity/holders.ts`
- `packages/mcp-server/src/dataplane/features/identity/index.ts`
- `packages/mcp-server/src/dataplane/features/identity/lockout.ts`
- `packages/mcp-server/src/dataplane/features/identity/revocation.ts`
- `packages/mcp-server/src/dataplane/features/identity/rotation.ts`
- `packages/mcp-server/src/dataplane/features/identity/runtime-rules.ts`
- `packages/mcp-server/src/dataplane/features/identity/screening.ts`
- `packages/mcp-server/src/dataplane/features/identity/seats.ts`
- `packages/mcp-server/src/dataplane/features/identity/shared.ts`
- `packages/mcp-server/src/dataplane/features/identity/shares.ts`
- `packages/mcp-server/src/dataplane/features/identity/tenants.ts`
- `packages/mcp-server/src/dataplane/features/identity/testkit.ts`
