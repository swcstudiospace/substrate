# 165-01 summary: the 200 catalogued data plane features

Status: **BUILT, not live-verified** (2026-12-28). Everything is behind `SUBSTRATE_DATAPLANE` (default off).

## Landed

- Feature engine with migrations 75 to 78 (opt-ins `dataplane`, `steering-audit`), the MCP tools
  `dataplane_describe|get|act|query`, and a conformance lock: 186 registered modules (the 14 sqlite
  CF-SWARM features live in swarm).
- Server hooks for memory recall, rooms, steering delivery, dispatch and ultrathink enforcement, the
  SpacetimeDB control-plane tables and reducers, and the Groth16 and EVM registry sources for CF-LEDGER-11/12.
- Client halves: swarm (swcstudiospace/swarm#269), ultrathink, realm and harness hooks.
- Two adversarial review rounds plus a residual check; every blocker and major fixed.

## Verified

- `tsc --noEmit` on the merged tree: 0 diagnostics. Biome: 0 errors. No new value import cycle.
- The repository lock tests (redaction, ratchet, architecture fitness, subjects, store lock, flag
  registry): 193 pass. The test files the change touches, with a scratch Postgres 16: 2772 pass, 2 fail;
  both also fail on the base commit in the same sandbox. CI runs the whole suite.
- `infra/spacetime-control-plane`: typecheck clean, 32 module tests pass.

## Not done (operator steps)

- Turn on `SUBSTRATE_DATAPLANE`; list CI, scanner and daemon surfaces in `SUBSTRATE_DATAPLANE_RUNNERS`
  (the artefact scanner needs its own surface), then the client flags (`SWARM_DATAPLANE_REMOTE`,
  `ULTRATHINK_DATAPLANE`, `REALM_SUBSTRATE_DATAPLANE`, `SUBSTRATE_CAPTURE_TOOLS`).
- CF-LEDGER-11 needs the SNARK toolchain and an approved devnet program deploy; CF-LEDGER-12 needs an
  approved EVM `RootRegistry` deploy (`tools/ledger-snark/README.md`, `tools/ledger-registry/README.md`).
- Publishing the SpacetimeDB module is the owner's step.
- No host was checked; nothing here is live.
