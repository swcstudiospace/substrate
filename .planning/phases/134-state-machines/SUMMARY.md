# Phase 134 — State machines: scoped XState + FSM interop (XFD-51…60) — SUMMARY

- **Date:** 2026-12-22
- **Phase issue:** SWC-676 (v1.19 XFD parent SWC-670)
- **Branch:** `gsd/v119-p134-state-machines` → `main`
- **Scope rule:** implement only the unblocked subset scout-verified on main
  15b0b2b7. There is no UI package in this repo and `xstate` appears only in
  planning docs — never in code, `package.json`, or `bun.lock`.
  `scripts/dashboards.ts` builds Grafana JSON only. Catalogue HITL Q5
  (owner confirms XState scope / whether an ops UI should exist in this
  repo) is still open, so every UI-resident item is parked below; no UI
  package was invented and no `xstate` dependency was added.

## Implemented

| Item | Evidence |
|---|---|
| XFD-51 — ADR: core FSM stays F22 contracts; XState UI-only | `docs/adr/0025-core-fsm-stays-f22-xstate-ui-only.md`, indexed in `docs/adr/README.md`. Core surface cited and left unchanged: `FSM_MODES`/`parseFsmMode`, `parseFsmBindings`, `versionPolicy` (immutable, forward-only), `publicationStatus`, `isAllowedToRun`/`claimDecision` in `packages/mcp-server/src/fsm-contract-gate.ts`; loop replay/order (`loop-replay.ts`, `loop-event-order.ts`) unchanged. No file under `packages/mcp-server/src/` was touched, so loops, claims and phase gates provably keep their F22 contracts. |
| XFD-58 (server-import ban half) — fitness rule R4 | `scripts/architecture-fitness.test.ts` rule R4: (a) import scan — any statically known `xstate`/`xstate/*`/`@xstate/*` specifier (static import, re-export, dynamic `import()`, unshadowed `require`/aliases, direct `createRequire(…)(…)` (bare or imported directly from `node:module`/`module`; re-exported `createRequire` is not tracked), URL-encoded (repeatedly decoded), or `node_modules`-relative) in any `.ts`/`.tsx`/`.mts`/`.cts`/`.js`/`.jsx`/`.mjs`/`.cjs`/`.d.ts` source anywhere in the tree (test files and hidden directories included, except `node_modules/` and VCS metadata) fails unless the path is under the future `packages/ui/**`; parameter-derived, reassigned, or computed specifiers are not resolved (documented gate limit); (b) dependency scan — `xstate`/`@xstate/*` in any dependency field (`dependencies`, `devDependencies`, `peerDependencies`, `optionalDependencies`, `bundledDependencies`, `bundleDependencies`, `overrides`, `pnpm.overrides`, `resolutions`, `catalog`, `catalogs`, `workspaces.catalog(s)`) of any `package.json`, or in `catalog`/`catalogs`/`overrides` of any `pnpm-workspace.yaml`, outside `packages/ui/` fails. Empty allowlist (ratchet style of R1–R3). Planted-violation tests in the same file prove both halves fail on planted violations (server package, CLI, script, and root manifest) and pass for a `packages/ui/**` import/dependency and for clean entries; real-tree tests prove the current tree is clean. |

## Parked (no home today — await HITL Q5)

| Item | Reason parked |
|---|---|
| XFD-52 — loop-run lifecycle machine for the ops UI | UI-absent: no ops UI package exists to host the machine. |
| XFD-53 — plane-status machine mirroring fabric enums | UI-absent, **plus a catalogue discrepancy**: XFD-53 names five status rows `unknown/ok/degraded/unavailable/unconfigured`, but `FabricState` in `packages/mcp-server/src/fabric/types.ts:50` is `"ok" \| "degraded" \| "unavailable" \| "unconfigured"` — there is no fifth member. `unknown` exists only as a local widening on specific row types in `fabric/status.ts` (`NatsRowState`, `OutboxRowState`, `ArchiveRowState` = `"unknown" \| FabricState`). A future exhaustiveness test must pin against the enum source, not the catalogue prose; whether the UI surface should render the row-level `unknown` is a Q5-era decision. |
| XFD-54 — F22 contract → XState skeleton codegen (test-only) | Parked deliberately: adding an `xstate` dependency for test-only codegen while no consumer (UI package) exists would violate the smallest-change rule and ADR 0025. Revisit only when a UI package is created under Q5. |
| XFD-55 — machine graph snapshots diff-gated in CI | UI-absent: there are no machines to snapshot. |
| XFD-56 — actor lifecycle bound to component lifetime | UI-absent: no components or actors exist. |
| XFD-57 — aria-live status announcements | UI-absent: no rendered UI, no live regions. |
| XFD-58 (bundle-budget half) — bundle size under recorded budget | UI-absent: no UI bundle exists to budget. The dependency-pin half is satisfied vacuously and permanently by R4 until a UI package exists: there is no `xstate` pin anywhere because there is no `xstate` dependency anywhere. |
| XFD-59 — UI replay from server event sequence | UI-absent: no client exists to replay into. Server-side replay/order (`loop-replay.ts`, `loop-event-order.ts`) is unchanged. |

## XFD-60 exit-criteria verdict (checklist item, dated 2026-12-22)

- [x] **No shipped UI surface consumes a machine.** Verified on main
  15b0b2b7: no UI package (`packages/ui/**` does not exist), `xstate` absent
  from all code, manifests and lockfile; `scripts/dashboards.ts` emits
  Grafana JSON only.
- [x] **Verdict: rejected-with-record.** Per XFD-60's own exit logic, the
  machine features (XFD-52…57, XFD-59, and the bundle-budget half of XFD-58)
  close as rejected-with-record unless/until a Q5 answer creates a UI
  package in this repo. They are recorded here and in ADR 0025 rather than
  implemented speculatively.
- [x] **Dependency removed, not kept.** Trivially satisfied and now enforced:
  no `xstate` dependency exists, and R4 fails CI if one appears outside a
  future `packages/ui/**`. If a UI package is later created and then
  abandons its machines, the same verdict applies: delete the machines and
  the dependency (ADR 0025 decision 3).

## Proof commands

Run in the phase clone (results recorded on the PR):

- `bunx tsc --noEmit`
- `bun test scripts/architecture-fitness.test.ts` (incl. R4 planted violations)
- `bun test scripts/code-ratchet.test.ts`
- `bunx biome lint scripts/architecture-fitness.test.ts docs/adr/0025-core-fsm-stays-f22-xstate-ui-only.md docs/adr/README.md`
- `bun run check:phase-close` and `bun run docs:golden` if applicable (see PR body)
