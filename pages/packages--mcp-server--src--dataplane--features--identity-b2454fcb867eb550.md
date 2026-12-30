<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/identity","sourcesHash":"70ab38b53982932e8452d7c0b76a89e07bc7596cf23fdf520aba30f782776c03","sourceSha":"afc0f5e2d2dca2d98d2289ff5f7b68c9a8e5f140","sources":["packages/mcp-server/src/dataplane/features/identity/anonymous.ts","packages/mcp-server/src/dataplane/features/identity/attribution.ts","packages/mcp-server/src/dataplane/features/identity/audit-gaps.ts","packages/mcp-server/src/dataplane/features/identity/exposures.ts","packages/mcp-server/src/dataplane/features/identity/grants.ts","packages/mcp-server/src/dataplane/features/identity/holders.ts","packages/mcp-server/src/dataplane/features/identity/index.ts","packages/mcp-server/src/dataplane/features/identity/lockout.ts","packages/mcp-server/src/dataplane/features/identity/revocation.ts","packages/mcp-server/src/dataplane/features/identity/rotation.ts","packages/mcp-server/src/dataplane/features/identity/runtime-rules.ts","packages/mcp-server/src/dataplane/features/identity/screening.ts","packages/mcp-server/src/dataplane/features/identity/seats.ts","packages/mcp-server/src/dataplane/features/identity/shared.ts","packages/mcp-server/src/dataplane/features/identity/shares.ts","packages/mcp-server/src/dataplane/features/identity/tenants.ts","packages/mcp-server/src/dataplane/features/identity/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/identity

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This directory implements the identity dataplane features `CF-IDENTITY-01` to `CF-IDENTITY-16` as engine feature modules plus in-process gate objects assembled by `packages/mcp-server/src/dataplane/features/identity/index.ts`.

## Interface

- `packages/mcp-server/src/dataplane/features/identity/index.ts` exports `createIdentity(ports)`, `IDENTITY`, and `IDENTITY_MODULES`; `createIdentity` constructs `Attributions`, `Revocations`, `CredentialUses`, `AnonymousCalls`, `AuthFailures`, `Budgets`, `Seats`, `Exposures`, `RuntimeRules`, and `AuditGaps` and returns them with 16 modules built by the per-file factories. It re-exports `elevationAllows`, `leaseGrants`, `noteGrantUse`, `screenMessages`, `activeShare`, `mayUseSharedRoom`, `shareHistory`, `meter`, and `storedInIndex`.
- Gate classes called directly from other code in this source set: `AnonymousCalls.seen/flush` in `packages/mcp-server/src/dataplane/features/identity/anonymous.ts`, `Attributions.record` in `packages/mcp-server/src/dataplane/features/identity/attribution.ts`, `AuditGaps.unwritten/flush` in `packages/mcp-server/src/dataplane/features/identity/audit-gaps.ts`, `Exposures.report/scrub` in `packages/mcp-server/src/dataplane/features/identity/exposures.ts`, `CredentialUses.accepted/flush` and `lastUse` in `packages/mcp-server/src/dataplane/features/identity/holders.ts`, `AuthFailures.refused/admit/lifted/lastAt/forget/listed` in `packages/mcp-server/src/dataplane/features/identity/lockout.ts`, `Revocations.has/refresh/refuses` in `packages/mcp-server/src/dataplane/features/identity/revocation.ts`, `Budgets.limitFor/decided/effect` plus `elevationAllows/leaseGrants/noteGrantUse` in `packages/mcp-server/src/dataplane/features/identity/grants.ts`, `RuntimeRules.refresh/apply` and `backtrackingRisk` in `packages/mcp-server/src/dataplane/features/identity/runtime-rules.ts`, `defaultScreen/screenMessages` in `packages/mcp-server/src/dataplane/features/identity/screening.ts`, `Seats.refuses/forgetSeat` in `packages/mcp-server/src/dataplane/features/identity/seats.ts`, and `meter/storedInIndex` in `packages/mcp-server/src/dataplane/features/identity/tenants.ts`.
- Engine-facing surface is each factory's `feature({id, read, create, actions, queries, sweep})`; named queries shown are `blockers`, `activity`, `incident`, `register`, `token_age`, `refusals`, `review`, and `usage`.

## Contracts

- Shared validation in `packages/mcp-server/src/dataplane/features/identity/shared.ts`: `DIGEST` is 64 lowercase hex, `SHORT` is 1–128 chars, `NOTE` is 1–500, `WHEN` is ISO datetime with offset; `configuredOperator` is `actor.isServer` or membership in `operatorSurfaces(config)`, and `ownOrOperator` is operator or matching `actor.surface`.
- State moves are guarded by `from` states, `role`, and guard strings returned as refusals; e.g. in `packages/mcp-server/src/dataplane/features/identity/anonymous.ts` `quiet` and `approve` require the window to have passed, no sightings since its start, and `covered()` true, `retire` requires `!deps.config.allowAnonymous`, and `restart` from `blocked` requires no sightings for `RESTART_MS`.
- Recorder flushes swap the pending map first, then create records and call `beat`; on failure they restore or merge unstored counts, write to `stderr`, and return `false` (`AnonymousCalls.flush`, `CredentialUses.flush`). `Attributions.record` catches, increments `lost`, and returns `false`; `Exposures.report` increments `missed` and returns `null`.
- Buffers are capped in code: anonymous pending keys fold to a fallback key at 200, audit queue holds `QUEUE_MAX = 1_000` then counts `overflow`, lockout sources cap at 10,000, and holder routes cap at 20 per digest.
- Read-side fail-closed branches: `elevationAllows` returns `false` on walk error, `leaseGrants` returns `[]`, `Budgets.limitFor` returns `null`, `activeShare` returns `null`, and `meter` admits guest reads but returns `unavailable` for other classes on error.

## Connections

- All modules depend on `action/creation/feature/query/walkRecords` (and `walkLedger` in `packages/mcp-server/src/dataplane/features/identity/runtime-rules.ts`) from `../../engine/types.ts`, on `SubstrateConfig`, `Surface`/`SURFACES`, guest/swarm helpers, and catalogue types from `../../catalogue/identity.ts`.
- Cross-feature lookups use literal IDs: `packages/mcp-server/src/dataplane/features/identity/exposures.ts` reads `CF-IDENTITY-02` and `CF-IDENTITY-03`; `packages/mcp-server/src/dataplane/features/identity/holders.ts` and `packages/mcp-server/src/dataplane/features/identity/rotation.ts` list `CF-IDENTITY-02`; `packages/mcp-server/src/dataplane/features/identity/seats.ts` creates/acts on `CF-IDENTITY-02` and `CF-MEMORY-10`; `packages/mcp-server/src/dataplane/features/identity/shares.ts` walks `SEAT` (`CF-IDENTITY-10`).
- External helpers used: `redact/redactKnown/redactSkillContent`, `startedFabricViewCache`, `auditMode` from `@​substrate/audit`, `sha256Hex` via `digestOf` in `packages/mcp-server/src/dataplane/features/identity/shared.ts`, `planDigest/planEntry/isForgetMarker` in seats, and `mayUseGraphRoom` in shares.

## Review notes

- Check key construction and generation counting when changing any `creation.key`: revocation requires `generation === count + 1` under the `identity:revocations` lock, rotation locks on `identity:rotation:${oldDigest}`, tenant unit keys encode `TOP - n`, and seat creation keys on `${seat}:1` with a `conflict` check.
- Check that new actions keep both the `from` list and the guard: several guards duplicate role checks inside the guard (dismiss, link, resolve, lift), so changing `role` alone changes behaviour.
- Check flush ordering against `covered()` in `packages/mcp-server/src/dataplane/features/identity/shared.ts`: `beat` is only written after successful creates, and `covered` ignores the first and current partial buckets.
- Check time sources: most code uses `context.deps.now()`, but `windowOf` in `packages/mcp-server/src/dataplane/features/identity/grants.ts` uses `Date.now()` directly.
- Check read predicates per record kind: `holderModule` excludes `beat` rows from `ownOrOperator`, `screeningModule` reads are operator-only, and `lockoutModule`/`tenantModule` reads are operator-only.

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
