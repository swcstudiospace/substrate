# Phase 170: Data mesh registry and Continuum rules

Agents can discover the data mesh; new work reacts to events instead of polling.

The registry, ownership test and interval-timer ceiling were delivered concurrently by ADR 0037 (substrate#674,
`packages/mcp-server/src/mesh/products.ts`). This phase keeps that one convention and closes its discovery gap.

## Requirements

- **MS-170-01** `mesh_describe(product?)` returns the ADR 0037 registry.
- **MS-170-02** Code added by this milestone adds no interval timer: work drift is evaluated on events (nudge requests and tool calls).
