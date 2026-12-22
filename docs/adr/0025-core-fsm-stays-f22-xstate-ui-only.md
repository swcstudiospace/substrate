# ADR 0025: core FSM stays F22 contracts; XState is UI-only

- **Status:** Accepted (decision recorded; this phase adds no XState dependency and no UI package — the ban in fitness rule R4 is the enforcement)
- **Date:** 2026-12-22
- **Tickets:** Phase 134 (v1.19 XFD-51…60, SWC-676), XFD-51 and the server-import/dependency-ban half of XFD-58
- **Affects:** `packages/mcp-server/src/fsm-contract-gate.ts` (unchanged by this ADR), `scripts/architecture-fitness.test.ts` rule R4, and any future UI package under `packages/ui/**` (does not exist today)
- **Builds on:** ADR 0024 (ledger fold stays the authority; XState, if ever used, is a reducer over ledger/server events, never a second authority), ADR 0021 (durable event plane), the F22 FSM contract registry (`SUBSTRATE_FSM_CONTRACT`)

## Context

The catalogue's Phase 134 asked where XState machines belong. Scout evidence on
main (15b0b2b7): there is no UI package in this repo and `xstate` appears only
in planning docs — never in code, `package.json`, or `bun.lock`.
`scripts/dashboards.ts` builds Grafana JSON only. So there is no shipped UI
surface that could consume a machine today, and catalogue HITL Q5 (whether an
ops UI should exist in this repo, and whether XState is in scope for it) is
still open.

What does exist, and already governs every server-side state transition that
matters, is the F22 FSM contract surface in
`packages/mcp-server/src/fsm-contract-gate.ts`:

- `FSM_MODES = ["off", "shadow", "enforce"]` (`FsmMode`, via `parseFsmMode`) —
  the `SUBSTRATE_FSM_CONTRACT` mode, off by default;
- `parseFsmBindings` — the `SUBSTRATE_FSM_CONTRACT_BINDINGS` repository →
  `{project, table_name, contract_id?}` bindings the run gate checks;
- `versionPolicy` — a published table version is immutable
  (`version_immutable`) and versions only move forward
  (`version_not_forward`, `version_invalid`);
- `publicationStatus` — `unpublished | contract-stale | unverified-pin |
  unevaluated | corpus-stale | non-conformant | conformant`, joined from the
  pin and the evidence behind it;
- `isAllowedToRun` / `claimDecision` — only `conformant` may run; under
  `shadow` a non-conformant bound claim proceeds with an advisory, under
  `enforce` it is refused before the lease is taken.

Around it, loop replay and ordering (`loop-replay.ts`, `loop-event-order.ts`)
and the contract registry / conformance store (`loop-contract-registry.ts`,
`loop-conformance.ts`) already define how loop events are sequenced and
checked on the server. Phase gates and claims consume this surface, not a
client-side statechart library.

## Decision

1. **Core FSM stays F22 contracts.** Backend loops, claims and phase gates
   keep the F22 contracts above, provably unchanged: this phase touches no
   file under `packages/mcp-server/src/`, and fitness rule R4 (below) proves
   `xstate` appears in no server package's dependency graph. The server truth
   for any future UI is the F22 publication status, the loop event sequence,
   and the fabric status enums — read, never re-decided, by a client machine.
2. **XState is UI-only.** Any future use of `xstate` (including `@xstate/*`
   packages) lives in a UI package at `packages/ui/**` and nowhere else:
   never in `packages/mcp-server`, `packages/cli`, any other server package,
   `scripts/**`, `tools/**`, repo-root, or any other top-level-package
   source, and never in any `package.json` dependency field
   (`dependencies`, `devDependencies`, `peerDependencies`,
   `optionalDependencies`, `bundledDependencies`, `bundleDependencies`,
   `overrides`, `pnpm.overrides`, `resolutions`, `catalog`, `catalogs`,
   `workspaces.catalog(s)`) or `pnpm-workspace.yaml`
   `catalog`/`catalogs`/`overrides` outside `packages/ui/**`. This is
   enforced by architecture-fitness rule R4 in
   `scripts/architecture-fitness.test.ts` (import scan over every
   `.ts`/`.tsx`/`.mts`/`.cts`/`.js`/`.jsx`/`.mjs`/`.cjs`/`.d.ts` file in
   the tree, test files and hidden directories included, except
   `node_modules/` and VCS metadata, plus the manifest scans above), with
   an empty allowlist: today, and until a UI package is deliberately
   created under HITL Q5, the only compliant count is zero. R4 resolves
   statically known specifiers — literals, concatenations and templates,
   `const`/never-reassigned-`let`/`var` holders, unshadowed `require` and
   its aliases, and direct `createRequire(…)(…)` calls (bare, or imported
   directly from `node:module`/`module`; a `createRequire` re-exported
   through another module is not tracked), including URL-encoded
   (repeatedly decoded) and `node_modules`-relative forms; a shadowed
   local `require` is not treated as CommonJS. Parameter-derived,
   reassigned, or otherwise computed/member-expression specifiers are not
   resolved, so R4 gates statically resolvable forms rather than proving
   out deliberately obfuscated dynamic loading.
3. **Removable per XFD-60.** A UI machine is a view over server events, so it
   must be deletable without touching server truth. If no shipped UI surface
   consumes a machine by a phase audit, its features close as
   rejected-with-record and the dependency is removed, not kept (XFD-60).
   Dated verdict for this phase is in
   `.planning/phases/134-state-machines/SUMMARY.md`.

## Refuses

- Importing `xstate` (or `@xstate/*`) in any server package or script, even
  test-only: test-only consumers (XFD-54 codegen, XFD-55 snapshots) are
  parked until a UI consumer exists, rather than adding a dependency for
  test-only codegen with no consumer.
- A second state authority: a client machine never invents transitions the
  server did not emit (ADR 0024's "ledger fold stays the authority" rule,
  applied to loop and claim state).
- Inventing a UI package to house machines before HITL Q5 is answered.

## Costs and consequences

- A future UI package must be created deliberately, pin its `xstate`
  dependency there, and record a bundle budget (the bundle-budget half of
  XFD-58, parked with the UI); R4's `packages/ui/**` carve-out is the only
  place the ban lifts.
- UI machines must mirror server enums exactly. One discrepancy is already
  recorded: catalogue XFD-53 names a fifth fabric state `unknown`, but
  `FabricState` in `packages/mcp-server/src/fabric/types.ts` is
  `"ok" | "degraded" | "unavailable" | "unconfigured"` — `unknown` exists
  only as a local widening on specific row types in `fabric/status.ts`
  (`NatsRowState`, `OutboxRowState`, `ArchiveRowState`). A future XFD-53
  exhaustiveness test must pin against the enum source, not the catalogue
  prose.
- `scripts/dashboards.ts` (Grafana JSON) is not a UI surface for this ADR and
  stays `xstate`-free.
