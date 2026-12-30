# ADR 0037: the data mesh and its event currents

- **Status:** Accepted (the registry and its tests are in the repository; the gaps listed in the spec are not built)
- **Date:** 2026-12-29
- **Deciders:** Owner request, 2026-12-29: a proper spec for the Data Mesh and Event Current design patterns, on the continuum, without loops
- **Spec:** [`docs/data-mesh/README.md`](../data-mesh/README.md)
- **Builds on:** ADR 0021 (NATS JetStream), ADR 0024 and 0033 (one authoritative writer per dataset), ADR 0028 (Graph Phase Continuum)

## Context

The estate already has the parts: one bus, one warehouse, a subject registry, warehouse views and Superset assets. Nothing
said which domain owns which subject or view, so a new one could appear with no owner, no consumer and no dashboard. "Data
Mesh" and "Event Current" were used as names without a definition a test could hold anyone to.

## Decision

1. **A data product** is a domain's answer to a question, with one authoritative writer, the event currents it publishes and
   the warehouse views that serve it. Products are declared in `packages/mcp-server/src/mesh/products.ts`.
2. **An event current** is a registered fabric subject or subject family: named, owned, classed `authoritative` or
   `derived`, delivered at least once to durable consumers with a dead letter.
3. **Nothing joins unowned.** `mesh/products.test.ts` fails on a subject, view or Superset dataset with no owner.
4. **Consumers are pushed, not polled.** New code reacts to a current. The number of interval timers may fall and never
   rise; the same test holds the ceiling.
5. **Change follows the continuum.** A product or current change is a phase node: `proposed`, `active`, `gated`, `held`,
   `landed`, and it lands only with a receipt.

## Refuses

- A second authoritative copy. Views and dashboards are derived and rebuildable.
- Payload content on a current. Fabric messages carry ids and counts (ADR 0021).
- A mesh that decides anything. The registry is governance metadata; it grants no access and reads no store.

## Costs and consequences

- A new subject or view outside every namespace needs a registry line in the same change.
- The interval ceiling is one total of textual call sites, not behaviour. A change that removes one timer and adds another
  passes it, as does a loop written another way; review still matters.
- Ownership is by module path, not by a person or team.
