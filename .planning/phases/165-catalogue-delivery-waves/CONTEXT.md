# Phase 165: Catalogue delivery waves

Milestone v1.23 Continuum data plane v2. Wave 4. Run scope: all 200 built (owner, 2026-12-28); see 165-01-PLAN.md and 165-01-SUMMARY.md.

## Goal

A typed catalogue of 200 features, delivered in waves; this run ships the catalogue and pilots, not all 200.

## Context

Surface counts: ultrathink 18, swarm 22, substrate 12, realm 12, core 16, memory 28, threads 24, steering 18, ledger 16, events 10, observability 12, lakehouse 12.

## Contracts

### Entry type (dataplane/catalogue/spec.ts)

```ts
interface FeatureSpec<Types> {
  id: `CF-${Uppercase<FeatureSurface>}-${string}`; surface: FeatureSurface; name: string; problem: string;
  types: readonly [keyof Types & string, ...(keyof Types & string)[]];
  states: readonly [string, string, string, ...string[]]; transitions: readonly [string, string, ...string[]];
  store: string; derived: readonly string[]; idempotencyKey: string; events: readonly [string, ...string[]];
  authz: string; degradation: string; acceptance: readonly [string, string, ...string[]];
  dependsOn: readonly string[]; phase: FeaturePhase; priority: "P0" | "P1" | "P2";
  status: "catalogued" | "specified" | "built" | "verified";
}
```

## Requirements and acceptance

### CDP-165-01: Complete typed catalogue

200 entries, unique ids, each type name exported by its module.

- Given the catalogue, When counted, Then each surface matches FEATURE_SURFACES and the total is 200

```bash
bun test packages/mcp-server/src/dataplane/catalogue
```

### CDP-165-02: Dependency-ordered waves

P0 before P1 before P2; dependsOn is acyclic.

- Given a dependency cycle, When waves are planned, Then it is reported

```ts
planWaves(features: readonly FeatureSpec<unknown>[]): string[][]
```

### CDP-165-03: Status honesty

built needs code; verified needs a named test or live proof.

- Given an entry marked verified without evidence, When audited, Then it fails

```ts
type Evidence = { feature: string; test?: string; proof?: string };
```

### CDP-165-04: Plane projection per wave

Issues are created per wave when the wave starts, keyed by feature id.

- Given a repeated sync, When run, Then no duplicate issue is created

```bash
key: cdp-v123-<feature-id>
```

## Dependencies

phase 156, phase 157, phase 158, phase 160, phase 161, phase 162

## Operator-gated steps

- Owner approves each delivery wave

## Out of scope

- Turning the data plane on in production without the owner's switches

## Rules

Flags default off and off means unchanged behaviour. Derived writes never block or fail a request; queues are bounded with counted drops; content is redacted before it leaves the authoritative store.
