<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/governance (2/2)","sourcesHash":"7dc5f05a4d40706b449ff5ca6820f3239f96f389777deea657e6bd78dda5f593","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/governance/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/governance (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase provides an in-memory test harness for the governance features in `packages/mcp-server/src/dataplane/features/governance/testkit.ts`.

## Interface

`packages/mcp-server/src/dataplane/features/governance/testkit.ts` exports predefined `Actor` values created by `actor(surface, isOperator = false)`: `omp`, `codex`, `claude`, `operator` (cursor), and `operator2` (muse), all with `isServer: false`. The separately defined `server` actor has surface `substrate`, `isOperator: false`, and `isServer: true`. `START` is the parsed timestamp for `2026-01-10T00:00:00.000Z`.

`node(graphId, nodeId, over)` builds a `GraphNode` with `state: "started"`, null linear/claim/lease fields, and `lease_epoch: 1`, with `over` spread last. `ledgerEvent(fields)` builds a `SubstrateEvent` with an incrementing `evt-gov-*` id, zero hash, and defaults for surface, kind, and timestamp.

`world(options)` builds the full fixture and returns `harness`, `bus`, `memory`, `teachables`, `ledger`, `faults`, `hooks`, `write`, `setGraph`, `setState`, `ask`, `answer`, `context`, `now`, and `advance(seconds)`. `stateOf(w, feature, key)` returns the state string, or `undefined`, from `w.harness.features.get(feature, key)`. No callers outside this file are shown.

## Contracts

`world` keeps graphs in a `Map` and `memory`, `teachables`, and `ledger` in mutable arrays returned directly to the caller. The stubbed `write` helper supersedes an existing memory entry only when the new entry has a defined `subject` matching an unsuperseded entry in the same scope, then prepends the new entry with default kind `fact`, trust `observed`, and TTL `permanent`.

The stubbed `sql` returns only unsuperseded memory entries whose `text` or `subject` contains the supplied digest, mapped to `{ id }`. `searchMemoryPage` filters by scope, subject prefix, substring query, and superseded status unless `include_superseded` is true. `writeMemory` returns `{ outcome: "denied", reason: "gate", verified_persisted: false }` when `faults.memory` is set; otherwise it reuses an entry with the same defined `idempotency_key` or writes a new one, invokes `hooks.onWrite`, and returns an accepted result. `emit` always constructs an event but only appends it to `ledger` when `faults.emit` is false, reporting `stored` accordingly. `answer` is a no-op when the question does not exist on the bus; `ask` inserts a default open blocking question, falling back to `updateQuestion` when insertion returns false.

## Connections

The file imports types and `loadConfig` from `packages/mcp-server/src/config.ts`, `InMemoryHtilBusDriver` from `packages/mcp-server/src/loop-htil-bus.ts`, `Substrate` from `packages/mcp-server/src/service.ts`, `stub` from `packages/mcp-server/src/test-support.ts`, and shared types from `packages/mcp-server/src/types.ts`. It wires `governanceModules({ htil: () => bus })` from `packages/mcp-server/src/dataplane/features/governance/index.ts` through `testHarness` from `packages/mcp-server/src/dataplane/engine/testing.ts`, using `WRITER_FIELD`, `Actor`, and `ServerContext` from `packages/mcp-server/src/dataplane/engine/types.ts` and `GovernancePorts` from `packages/mcp-server/src/dataplane/features/governance/common.ts`. Options spread `ports` and `substrate` overrides after the defaults, and `context.deps` combines `loadConfig({})` with any supplied config while setting `sql: null`.

## Review notes

Check the module-level `sequence` counter, which is shared across `ledgerEvent` and `write` calls and across worlds, so generated ids and default timestamps depend on prior calls. Check the ordering of spreads in `node`, `world` options, `substrate`, and `context.deps.config`, since later values override earlier defaults. Check that the in-memory substrate stubs only implement the query shapes used here, particularly the digest-only `sql` stub and substring memory search. Check changes to `faults.memory` and `faults.emit`, since they alter return values and ledger contents differently, and to `ask`/`answer`, since missing questions and insert failures are handled silently.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/governance/testkit.ts`
