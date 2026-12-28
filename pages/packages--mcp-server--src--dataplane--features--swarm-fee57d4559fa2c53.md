<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/swarm","sourcesHash":"38946912836897a9ad1f3f0b5359089d9eefb36c4c45c1432eeb6be2a8037f4e","sourceSha":"9b097148c709f1a02b5623f67d0b5259e12d346a","sources":["packages/mcp-server/src/dataplane/features/swarm/admission.ts","packages/mcp-server/src/dataplane/features/swarm/contract.ts","packages/mcp-server/src/dataplane/features/swarm/export.ts","packages/mcp-server/src/dataplane/features/swarm/handover.ts","packages/mcp-server/src/dataplane/features/swarm/hitl.ts","packages/mcp-server/src/dataplane/features/swarm/index.ts","packages/mcp-server/src/dataplane/features/swarm/migration.ts","packages/mcp-server/src/dataplane/features/swarm/priorgraph.ts","packages/mcp-server/src/dataplane/features/swarm/regions.ts","packages/mcp-server/src/dataplane/features/swarm/runroot.ts","packages/mcp-server/src/dataplane/features/swarm/shared.ts","packages/mcp-server/src/dataplane/features/swarm/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/swarm

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This module implements the swarm fleet-coordination features as data-plane feature records with server-driven sweeps, actions, queries, and ledger/SQL side effects.

## Interface

`packages/mcp-server/src/dataplane/features/swarm/index.ts` exports `SWARM_MODULES`, ordered as `transitionExport`, `priorGraph`, `hitlRelay`, `contractPin`, `runRoot`, `contextHandover`, `regionLease`, and `fairShare`.

`packages/mcp-server/src/dataplane/features/swarm/admission.ts` exports `fairShare` (`CF-SWARM-22`), `DEFAULT_CEILING` (`8`), and `TicketData`, with actions `grant`, `refuse`, `reopen`, `return`, `expire`, query `share`, and a 10s sweep. `packages/mcp-server/src/dataplane/features/swarm/contract.ts` exports `contractPin` (`CF-SWARM-12`) and `ContractData`, with actions `verify`, `conform`, `drift`, `adopt`, queries `published` and `status`, and a 60s sweep. `packages/mcp-server/src/dataplane/features/swarm/export.ts` exports `transitionExport` (`CF-SWARM-03`) and `TransitionData`, with actions `take`, `commit`, `defer`, `reject`, query `cursor`, and a 15s sweep. `packages/mcp-server/src/dataplane/features/swarm/handover.ts` exports `handoverModule`, `contextHandover` (`CF-SWARM-18`), `HandoverData`, and `Completeness`, with actions `offer`, `accept`, `expire`, `rebuild`, query `window`, a claim-event observer, and a 300s sweep. `packages/mcp-server/src/dataplane/features/swarm/hitl.ts` exports `hitlRelay` (`CF-SWARM-11`) and `HitlData`, with actions `relay`, `answer-at-terminal`, `answer`, `resolve`, `expire`, query `submit`, an HTIL-answer observer, and a 30s sweep.

`packages/mcp-server/src/dataplane/features/swarm/priorgraph.ts` exports `priorGraph` (`CF-SWARM-10`) and `PriorGraphData`, with actions `plan`, `ask-again`, `serve`, `degrade`, and a 30s sweep. `packages/mcp-server/src/dataplane/features/swarm/regions.ts` exports `regionLease` (`CF-SWARM-20`) and `RegionData`, with actions `grant`, `contend`, `promote`, `release`, `expire`, and a 15s sweep. `packages/mcp-server/src/dataplane/features/swarm/runroot.ts` exports `runRoot` (`CF-SWARM-13`), `RunRootData`, and `Leaf`, with actions `seal`, `submit`, `reject`, `confirm`, queries `preview`, `proof`, `verify`, an anchor observer, `observedEvents: ["ledger.anchor.sent"]`, and a 300s sweep. `packages/mcp-server/src/dataplane/features/swarm/migration.ts` exports `SWARM_TRANSITIONS_TABLE_SQL` and `SWARM_TRANSITIONS_TABLE_DOWN_SQL`. `packages/mcp-server/src/dataplane/features/swarm/shared.ts` exports `sha256Hex`, `reason`, `byAge`, and `everyRecord`. `packages/mcp-server/src/dataplane/features/swarm/testkit.ts` exports `agent`, `operator`, `T0`, `clock`, and `ledgerEvent`.

## Contracts

Admission rejects `policy:`/`host:` ticket ids, requires `ttlSeconds` 30–86400, weight 0.1–100, and ceiling 1–10000. Policy and claim records are created in `returned` state. Non-operator/non-server callers cannot submit policy; only the server can submit a claim. Admission grants only the record selected by weighted ratio, last-grant time, then age, subject to provider and per-project ceilings. `grant` resets expiry from grant time. `refuse` requires the provider ceiling to be reached; `reopen` requires capacity; `expire` requires expiry.

Contract pins require version `\d{1,6}\.\d{1,6}` and a 64-hex digest. `conform` and `drift` both reject unverified registry results, missing publications, and unreachable registries. `adopt` accepts only a candidate matching the current published pin. Export rows are keyed by `host/store/seq`; ordering, field validity, state change, parseable time, and a five-minute future-skew limit are enforced by `take`/`commit`/`reject`. `commit` succeeds only after SQL insertion, using `on conflict do nothing`.

Handover creation requires a readable graph node whose current lease epoch equals the input epoch and whose holder is the actor or the server. Acceptance and window reads require the actor surface to match the lease-derived successor. `complete` requires all packaged item ids present, `dropped === 0`, and `source === "stream"`; zero kept items yields `note-only`. HITL answers from the bus are accepted only when routing is enabled and `answered_by` is an operator surface. A later HITL answer is ledger-recorded as late when the record is already settled.

Region overlap requires at least one write mode and prefix containment after cleaning. Grant epochs are `max(now_ms, highest overlapping epoch in the newest 500 records + 1)`. Held-region expiry requires heartbeat age to exceed TTL; ledger read failure blocks expiry. Run-root sealing requires a terminal run, at least one gate leaf, at most 100000 run events, and a Merkle root matching sorted gate leaves. `verify` rehashes current ledger events and rechecks the anchored hour.

## Connections

All features depend on `packages/mcp-server/src/dataplane/features/swarm/shared.ts` helpers and on the engine constructors in `../../engine/types.ts`. They use catalogue types from `../../catalogue/swarm.ts`, `deps.now`, `deps.ledger`, `deps.substrate.index`, `deps.substrate.emit`, and per-feature locks where shown. Admission and regions read sibling records through `features.list` and `everyRecord`. Contract uses `canonicalContractJson` and `contractArtefactDigest`. Export uses `deps.sql` and the migration table. Handover uses context-window assembly/storage/tool modules and substrate graph claims. HITL uses the HTIL bus and `operatorSurfaces`. Prior-graph uses repo-scope checks, ledger summaries, graph teachables, and a 3s timeout. Run-root uses `@​substrate/ledger`, `eventHash`, `walkLedger`, and `writerOf`.

## Review notes

Check lock scope and record ordering in admission `fill` and region `arbitrate`/`promoteWaiters`, because fairness and non-overlap depend on age order, blocker filtering, and per-provider/per-repo locking. Check every fixed page limit: admission returned records (200), contract/export/HITL bounded lists (500), prior-graph recent/candidate limits (200/50), and region epoch scan (500). Check guard/data pairs that recompute external state, especially contract `drift`, HITL `resolve`, prior-graph `serve`, and run-root `seal`/`confirm`; the `WeakMap` handoffs in HITL `relay` and run-root `confirm` require the same record object between guard and data. Check expiry paths against `deps.now`, TTL resets, heartbeat reads, and sweep intervals.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`
- `packages/mcp-server/src/index-migrations.ts`

## Files

- `packages/mcp-server/src/dataplane/features/swarm/admission.ts`
- `packages/mcp-server/src/dataplane/features/swarm/contract.ts`
- `packages/mcp-server/src/dataplane/features/swarm/export.ts`
- `packages/mcp-server/src/dataplane/features/swarm/handover.ts`
- `packages/mcp-server/src/dataplane/features/swarm/hitl.ts`
- `packages/mcp-server/src/dataplane/features/swarm/index.ts`
- `packages/mcp-server/src/dataplane/features/swarm/migration.ts`
- `packages/mcp-server/src/dataplane/features/swarm/priorgraph.ts`
- `packages/mcp-server/src/dataplane/features/swarm/regions.ts`
- `packages/mcp-server/src/dataplane/features/swarm/runroot.ts`
- `packages/mcp-server/src/dataplane/features/swarm/shared.ts`
- `packages/mcp-server/src/dataplane/features/swarm/testkit.ts`
