# 170-01 summary: data mesh registry and Continuum rules

## Landed

- Tool: `mesh_describe` (optional `product` id), read-only, registered in `packages/mcp-server/src/mcp.ts`.
- Policy entries: `admission.ts`, `route-policy.ts`, `tool-names.ts` (`packages/mcp-server/src`) and
  `packages/audit/src/policy.ts`.
- Docs: `docs/data-mesh/README.md` names the tool.
- Registry reused from ADR 0037 (substrate#674): `packages/mcp-server/src/mesh/products.ts`, `products.test.ts`.
- Flags: none added.
- Commits: `32997114` (phases 170-171), `77a0ebf4` (adopt the ADR 0037 registry, event-driven work drift).

## After verification (uncommitted)

- `DataProduct` has `datasets` and `topics`: `agent-activity` owns `memory_tool_events` and `fabric-telemetry.tool`;
  `memory-recall` owns `memory_recall_events`, `memory_plane_spans` and `fabric-telemetry.recall`.
- `mesh/products.test.ts` requires exactly one owner for every non-warehouse Superset dataset and telemetry topic.
- `docs/data-mesh/README.md` updated.

## Open

- Owner: deploy, then call `mesh_describe` on the live server.
