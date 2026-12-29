# Phase 166: Substrate subsystem enhancements

Milestone v1.23 Continuum data plane v2. Wave 2 of the catalogued data plane features: the second 200. See 166-01-PLAN.md and 166-01-SUMMARY.md.

## Goal

Add 200 features on 12 further surfaces to the typed catalogue and serve them through the phase 165 feature engine.

## Context

Surface counts: loops 17, planning 17, corpus 17, recall 17, sessions 17, skills 17, collectors 17, planes 17, insights 16, identity 16, governance 16, operations 16. With the 200 of phase 165 the catalogue holds 400.

Priorities of the 200: 43 P0, 110 P1, 47 P2.

## Contracts

### Entry type (dataplane/catalogue/spec.ts)

`FeatureSpec<Types>` as in phase 165. This phase adds the 12 surface names to `FEATURE_SURFACES` and `166: "Substrate subsystem enhancements"` to `FEATURE_PHASES`.

## Requirements and acceptance

### CDP-166-01: Complete typed catalogue

200 new entries, `CF-<SURFACE>-01` upwards per surface, unique ids, each type name exported by its module.

- Given the catalogue, When counted, Then each surface matches FEATURE_SURFACES and the total is 400

```bash
bun test packages/mcp-server/src/dataplane/catalogue
```

### CDP-166-02: One module per feature

Every new entry is a registered module with the catalogue's transitions and events, and every acceptance line is a test title.

- Given a module whose transitions differ from its entry, When the conformance test runs, Then it fails

```bash
bun test packages/mcp-server/src/dataplane/engine/conformance.test.ts
```

### CDP-166-03: Holds and gates are opt-in

The claim holds and planning gates take `off`, `shadow` or `enforce`, and default to `off`.

- Given a gate in shadow, When it would refuse, Then the refusal is reported and the call is applied

```bash
SUBSTRATE_LOOP_RETRY_HOLD, SUBSTRATE_LOOP_BUDGET_HOLD, SUBSTRATE_PLANNING_WRITE_GATE, SUBSTRATE_PLANNING_LANDING_GATE
```

### CDP-166-04: Host jobs fail open

Deploy, backup, release gate and doctor reporting never change the job's outcome. Only `SUBSTRATE_DEPLOY_FREEZE=enforce` with an active freeze refuses a deploy.

- Given a server that does not answer, When a deploy runs, Then the deploy is not refused for it

```bash
infra/vps/deploy-release.sh
```

## Dependencies

phase 165

## Operator-gated steps

- Turning on the data plane, its holds and gates, and the deploy freeze
- Installing the alert unit and the `40-on-failure.conf` drop-ins

## Out of scope

- Turning the data plane on in production without the owner's switches

## Rules

Flags default off and off means unchanged behaviour. Derived writes never block or fail a request; queues are bounded with counted drops; content is redacted before it leaves the authoritative store.
