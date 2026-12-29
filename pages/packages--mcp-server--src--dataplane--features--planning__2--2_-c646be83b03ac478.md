<!-- openwiki:v1 {"module":"packages/mcp-server/src/dataplane/features/planning (2/2)","sourcesHash":"4c232b079034ced305183a8fc52c24b06db8c01f1fed12593331c76fef0162eb","sourceSha":"a41410f2be2970f3a86090972111dca6a08fac3c","sources":["packages/mcp-server/src/dataplane/features/planning/templates.ts","packages/mcp-server/src/dataplane/features/planning/testkit.ts"]} -->
# packages/mcp-server/src/dataplane/features/planning (2/2)

> Written by a model from the files listed below. Whoever can change those files can influence this text: check a claim in the code before relying on it.

This part of the codebase publishes versioned subgraph templates captured from existing graphs, tracks each template instantiation's lineage and outcome, and provides fakes for testing the planning features.

## Interface

`packages/mcp-server/src/dataplane/features/planning/templates.ts` exports `TemplateData`, `templateRevisions`, `LineageData`, and `templateInstantiations`. `TemplateData` extends `PlanningTemplateRevision` with `nodes`, `steps`, `edges`, and an optional `review`. `templateRevisions` is a feature module with ID `CF-PLANNING-10`, exposing `digest` as a query and `activate`, `reject`, `supersede`, `rollback`, and `withdraw` as actions, plus a creation flow for publishing. `LineageData` extends `PlanningTemplateInstantiation` with a nullable `repo`. `templateInstantiations` has ID `CF-PLANNING-11`, exposes the `scorecard` query and `start`, `land`, `fail`, `cancel`, and `abandon` actions, observes `loop.transition` events, and runs a sweep.

`packages/mcp-server/src/dataplane/features/planning/testkit.ts` exports `agent`, `operator`, `SectionRow`, `GraphSeed`, and `world`. `world(modules)` builds a test harness from the given feature modules and returns the harness, fake state, sections, graphs, ledger, event driver, substrate fake, `record`, `config`, `setGraph`, `writeSection`, `sectionText`, `advance`, and `emittedActions`.

## Contracts

In `packages/mcp-server/src/dataplane/features/planning/templates.ts`, publishing requires source-graph access, a known graph, a matching repository, a non-empty graph within `SUBGRAPH_NODES_MAX` and `SUBGRAPH_EDGES_MAX`, and a client digest equal to `digestOf(contentOf(view))`; `contentOf` strips the `${graph_id}/` prefix from node, step, and edge identifiers and sorts each list before hashing. Records are keyed `${name}|${digest}` under a per-name lock, revision is the existing revision count plus one, and creation immediately attempts `activate`. Activation refuses when the ledger walk for `loop.transition` throws, reaches `WALK_MAX`, or folds to a convergence other than `converged`, using `foldLoopHealth` over `stampedTransitions`. For a name with a standing revision — the active one, else the highest-revisioned among `active`, `superseded`, and `withdrawn` — activation refuses server actors and the record owner, and otherwise requires the standing owner or an operator when owners differ; for a new name it requires the publisher, the server, or an operator. `reject` is peer-only from `proposed` and stores a `review` on the data. `supersede` is server-only from `active` and refuses unless another revision of the name is active. `rollback` from `superseded` and `withdraw` from `active` or `superseded` both require `governs`, which passes for the server, an operator, or the surface owning the active revision, falling back to the record owner; activation and rollback supersede any other active revision of the name. A sweep every 300 seconds attempts activation of every `proposed` revision.

Instantiation is keyed by `graphId` under a per-graph lock. `revisionFor` resolves the active revision by default, or an explicit revision that must be `active` or `superseded`. The create guard refuses a non-server `instantiatedBy`, requires `repo` when the template has one, checks `scopedRepoRefusal` for non-server repo use, and refuses a non-server caller when the graph ID already exists with a different `template:${name}@​${revision}:${surface}` status marker. When the graph does not exist, `data` calls `instantiateTemplate` and `registerGraph` with that marker as the graph status. `start` requires a node state outside `backlog`, `unstarted`, and null; `land` requires all nodes terminal, no `canceled` node, and status other than `canceled`; `fail` requires a `canceled` node, every node in `TERMINAL`, and status other than `canceled`; `cancel` requires status `canceled`; `abandon` requires the record to be older than `IDLE_SECONDS` (14 days) with no node moved. `scorecard` counts `landed`, `failed`, and open — every state except `landed`, `failed`, and `abandoned` — across all lineage records for the name and revision. The lineage sweep every 120 seconds backfills missing records from graphs seen in the last `BACKFILL_SECONDS` (30 days, up to 500) whose status matches the marker pattern, then attempts `advance` on `instantiated` and `running` records; `advance` tries `start`, `land`, `fail`, `cancel`, and `abandon` in that order.

In `packages/mcp-server/src/dataplane/features/planning/testkit.ts`, `world` fixes time at 2027-03-01, chains ledger events by session head, versions planning sections per scope and subject, returns 404 or 409 from the section fakes as the version dictates, and supports single-shot write failure via `failWrite` and a throw after graph registration via `dieAfterRegister`.

## Connections

`packages/mcp-server/src/dataplane/features/planning/templates.ts` depends on `zod`, `foldLoopHealth` from `loop-health.ts`, `stampedTransitions` from `loop-state-as-of.ts`, `instantiateTemplate`, `NAME_RE`, and the subgraph limits and types from `subgraph-library.ts`, `GraphView` and `Surface` from `types.ts`, catalogue planning types, the engine's `feature`, `action`, `creation`, `query`, `walkLedger`, and `WALK_MAX`, and helpers from `./shared.ts` including `allRecords`, `digestOf`, `graphGranted`, `graphView`, `graphIndex`, and `TERMINAL`. `packages/mcp-server/src/dataplane/features/planning/testkit.ts` depends on the HTIL bus, `redact`, the `Substrate` type, `stub`, engine testing and writer helpers, and engine `Actor` and `FeatureModule` types.

## Review notes

Check any change to `contentOf` or `digestOf` input ordering against the publish guard and the `digest` query, since both must hash the same content. Preserve symmetry between the `marker` writer and the `MARKER` pattern used by backfill, including the `NAME_RE` shape. Review activation changes against the standing-revision selection, the server and owner refusals, and the convergence walk's cap and error handling. Confirm `supersede`'s guard still sees the sibling `active` record that `supersedeActive` relies on, and that `governs` still falls back from the active owner to the record owner. For lineage, verify terminal-state predicates against `TERMINAL` and `allTerminal`, the 14-day idle window, and that `scorecard` still counts every repository's records without naming one. In `packages/mcp-server/src/dataplane/features/planning/testkit.ts`, check fake behaviour against the real call sites it stands in for, especially section versioning, ledger chaining, and the throw points controlled by `failWrite` and `dieAfterRegister`.

<!-- openwiki:generated -->

## Used by

- `packages/mcp-server/src/dataplane/engine/registry.ts`

## Files

- `packages/mcp-server/src/dataplane/features/planning/templates.ts`
- `packages/mcp-server/src/dataplane/features/planning/testkit.ts`
