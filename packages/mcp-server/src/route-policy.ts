/**
 * Phase 72: the declarations that decide which routes and MCP tools a scoped caller may reach.
 *
 * Default deny. When scoping is enforced (`SUBSTRATE_REPO_SCOPES` set), a route or tool that is not declared here is refused for
 * every caller, and a route added later is refused until someone declares it. A declaration is one of two things:
 *
 * - `repo-gated`: the handler checks the caller's grant before it reads or writes, and names the check that does so.
 * - `global`: the handler reads or writes no repository data, and the reason says why.
 *
 * The declarations are checked against the handlers by tests, which request each one as a scoped caller. Every name below is a
 * route path (`server.ts`) or a registered tool name (`mcp.ts`), and nothing here is a prefix match except
 * `/insights/<id>`, which shares one declaration; `/steering/` is not declared at all.
 */

import { routeKey } from "./insights/route.ts";

export type Declaration = { kind: "repo-gated"; by: string } | { kind: "global"; reason: string };

const GATED = (by: string): Declaration => ({ kind: "repo-gated", by });
const GLOBAL = (reason: string): Declaration => ({ kind: "global", reason });

/** REST routes, by path. The method is not part of the declaration: each path's handler gates every method it serves. */
export const REST_ROUTE_POLICY: Readonly<Record<string, Declaration>> = {
	"/brief": GATED("scopedBriefRefusal: the named repository, and a named graph's repository, must be granted"),
	"/memory/recall": GATED("scopedRepoRefusal: the named repository must be granted"),
	"/session/context": GATED("scopedRepoRefusal: the named repository must be granted"),
	"/handoff": GATED("scopedWriteRefusal: the named repository and any named graph's repository must be granted and agree"),
	"/handoffs": GATED("scopedGraphRefusal: the graph's repository must be granted before its packets are read"),
	"/drift": GATED("scopedDriftScan: the repository and any path must be granted"),
	"/worktrees": GATED("listWorktrees: a named repository must be granted; otherwise the store reads granted rows only"),
	"/corpus/root": GATED("corpusRootReply: a scoped caller receives the root and count of granted repositories only; a caller granted none is refused"),
	"/corpus/proof": GATED("corpusProofReply: the named repository must be granted before the tree is read"),
	"/corpus/plan": GATED("corpusPlanReply: every repository the plan reads must be granted"),
	"/corpus/ingest": GATED("corpusIngestReply: every repository the ingest writes must be granted"),
	"/corpus/status": GATED("corpusStatusReply: refused to a scoped caller unless every repository the status counts is granted, since the status spans every repository"),
	"/corpus/reconcile": GATED("corpusReconcileReply: refused to a scoped caller, since it reads and writes every repository"),
	"/cross-repo/fanout": GATED("crossRepoFanoutReply: every repository the operation names must be granted to the caller's surface and listed in its session allowlist"),
	"/cross-repo/status": GATED("crossRepoStatusReply: the operation is returned only when every repository it names is granted to the caller's surface and session"),
	"/cross-repo/compensate": GATED("compensateBranchFanout: operator only, refused to a non-operator before the store is read; every repository the operation names must be granted to the caller's surface and listed in its session allowlist"),
	"/repo-scope/status": GATED("repoScopeStatus: operator only, refused to a non-operator before anything is described; the reply names registries, grants and allowlist presence only"),
	"/events": GATED("scopedWriteRefusal: the named repository, or the named graph's repository, must be granted"),
	"/events/query": GATED("queryEventsFor: a named repository must be granted, and only granted rows are returned"),
	"/docs/search": GATED("scopedDocsRefusal: refused to a caller granted only some repositories, since the docs corpus spans every repository"),
	"/docs/lightrag/query": GATED("scopedDocsRefusal: refused to a caller granted only some repositories, since the LightRAG corpus spans every repository"),
	// insights:begin
	"/insights": GLOBAL("the insight catalogue: ids, titles and source names; it reads no repository data"),
	"/insights/:id": GATED("runInsight: authority first, a named repository must be granted, and each source port reads under the caller's own repository and memory-scope grants"),
	// insights:end
	"/.well-known/agent-card.json": GLOBAL("the public capability card; it names no repository"),
	"/healthz": GLOBAL("liveness of the process; it reads no repository data"),
	"/livez": GLOBAL("liveness of the process; it reads no repository data"),
	"/metrics": GLOBAL("process counters; they carry no repository content"),
	"/slo": GLOBAL("service-level aggregates across every surface; they carry no repository content"),
	"/superset/alert": GLOBAL("one fired Superset alert, published as counts; it names no repository"),
	"/superset/view": GLOBAL("an ops dashboard over aggregate warehouse views; they carry no repository content"),
	"/slo/history": GLOBAL("service-level aggregates over time; they carry no repository content"),
	"/rag/state": GLOBAL("the RAG state machine snapshot; it names no repository"),
	"/context/append": GLOBAL("writes only the caller's own surface and session context window; it names no repository"),
	"/presence/publish": GATED("presencePublish: the named repository must be granted to the caller's surface; the entry is keyed by the authenticated surface"),
	"/nudges": GATED("nextAction: the named repository must be granted to the caller's surface before any signal is read"),
	"/mcp": GLOBAL("the MCP transport; each tool it carries is checked against MCP_TOOL_POLICY before it runs"),
};

/** MCP tools, by registered name. Every tool not listed here is refused to a scoped caller. */
export const MCP_TOOL_POLICY: Readonly<Record<string, Declaration>> = {
	memory_brief: GATED("scopedBriefRefusal: the named repository, and a named graph's repository, must be granted"),
	memory_recall: GATED("scopedRepoRefusal: the named repository must be granted"),
	recall_phase_scoped: GATED("scopedRepoRefusal: the named repository must be granted"),
	memory_search: GATED("scopedRepoRefusal for a named repository; memoryReplyInGrant filters the entries before the reply (derived hits are not yet filtered, RS-07)"),
	memory_verify: GATED("memoryVerify: the reader's repository must be granted before the index is read"),
	memory_feedback: GATED("recordRecallFeedback: the writer must hold a memory write grant, and the recall id must have been issued to that writer; any other id answers unknown-recall"),
	memory_bank_link: GATED("linkBanks: a memory write grant and ownership of from_bank; refused before anything is written"),
	memory_bank_list: GATED("listTopology: a memory write grant; a non-operator sees only banks it owns or may read"),
	memory_receipt_verify: GATED("memoryReceiptVerify: the entry's repository must be granted to the reader (canRead) before its content or receipt verdict is returned"),
	session_context: GATED("scopedRepoRefusal: the named repository must be granted"),
	context_append: GLOBAL("writes only the caller's own surface and session context window; it names no repository"),
	context_window: GLOBAL("reads only the caller's own surface and session context window; it names no repository"),
	context_peek: GATED("followAccess: the target must be live in the caller's own repository-scoped registry view and shadow-granted; every refusal answers the same not-found"),
	next_action: GATED("nextAction: the named repository must be granted to the caller's surface before any signal is read"),
	mesh_describe: GLOBAL("static data product metadata; it holds no repository data"),
	memory_space_describe: GLOBAL("the memory-space registry file beside the server and the bank/space names the code derives from it; configuration metadata, it holds no repository data"),
	registered_clients_describe: GLOBAL("the client registry file (infra/identity/clients.json): ids, surfaces, verbatim states and delivery kinds; configuration metadata, it holds no repository data"),
	dataplane_describe: GLOBAL("the data plane's feature descriptions and input schemas; they hold no repository data"),
	dataplane_get: GATED("FeatureEngine.get and list: a record's repository, and a repository named by the filter, must be granted; a listing is narrowed to granted repositories"),
	dataplane_act: GATED("FeatureEngine.create and act: the record's repository must be granted before anything runs"),
	dataplane_query: GATED("FeatureEngine.query: a repository the input names must be granted, and records and events are narrowed to granted repositories"),
	events_emit: GATED("scopedWriteRefusal: the named repository, or the named graph's repository, must be granted"),
	// phase-G16:begin
	events_emit_batch: GATED("scopedWriteRefusal on every event of the batch: each named repository, or named graph's repository, must be granted, or the whole batch is refused naming the event"),
	// phase-G16:end
	// phase-G12:begin
	// phase-G11:begin
	events_schemas: GATED("describeSchemas: the registry's ids, versions, digests and JSON Schemas; no event content"),
	// phase-G11:end
	events_attest: GATED("attestEvents: every event must exist and, under scoping, its repository must be granted; any refusal about an id answers the same not-found and signs nothing"),
	// phase-G12:end
	// phase-G1:begin
	// phase-G18:begin
	retention_plan: GATED("retentionPlanReply: operators only; counts and ages per event kind, never an event; plan-only, nothing is moved or deleted"),
	// phase-G18:end
	// phase-G8:begin
	events_stream_read: GATED("readEventStream: each ring entry is an id; the event is resolved through the ledger and an event whose repository the caller may not see is dropped from the answer"),
	// phase-G8:end
	events_outbox_status: GATED("eventOutboxStats: counters and ids only, never an event"),
	events_outbox_reconcile: GATED("reconcileEventOutbox: operators only; it announces event ids and nothing else"),
	// phase-G1:end
	// phase-G14:begin
	events_ack: GATED("ackEvent: the acknowledged event must exist and, under scoping, its repository must be granted; every refusal about the event answers the same not-found"),
	events_acks: GATED("eventAcks: the event must exist and, under scoping, its repository must be granted; every refusal answers the same not-found"),
	// phase-G14:end
	// phase-G6:begin
	// phase-J4:begin
	verdict_record: GATED("verdictRecordReply: a node naming a graph or a PR needs that graph's or PR's repository granted; attributed to the caller's surface"),
	verdict_trace: GATED("verdictTraceReply: nodes of a repository the caller is not granted are left out of the trace"),
	// phase-J4:end
	// phase-J5:begin
	gate_precedent: GATED("gatePrecedentReply: only rulings of a graph whose repository the caller is granted are considered"),
	gate_precedent_record: GATED("gatePrecedentRecordReply: the graph's repository must be granted and every cited ruling visible to the caller"),
	// phase-J5:end
	// phase-J6:begin
	diff_risk_record: GATED("diffRiskRecordReply: a repository named must be granted; attributed to the caller's surface"),
	diff_risk: GATED("diffRiskReply: only observations of granted repositories (or of none) are counted"),
	// phase-J6:end
	// phase-J7:begin
	failure_record: GATED("failureRecordReply: a graph named must have its repository granted; attributed to the caller's surface"),
	failure_preflight: GATED("failurePreflightReply: records of a graph the caller is not granted are left out"),
	failure_library: GATED("failureLibraryReply: records of a graph the caller is not granted are left out"),
	// phase-J7:end
	// phase-J8:begin
	phase_entry: GATED("phaseEntryReply: the graph's repository must be granted; similar phases and failure patterns of graphs the caller is not granted are left out"),
	// phase-J8:end
	// phase-J10:begin
	programme_member: GATED("programmeMemberReply: both graphs' repositories must be granted"),
	programme_frontier: GATED("programmeFrontierReply: the programme's repository must be granted; members the caller is not granted are counted, not named"),
	// phase-J10:end
	// phase-J9:begin
	loop_dependency_declare: GATED("loopDependencyDeclareReply: both loops' repositories must be granted"),
	loop_dependencies: GATED("loopDependenciesReply: the loop's repository must be granted; dependencies on loops the caller is not granted are counted, not named"),
	// phase-J9:end
	// phase-J11:begin
	subgraph_publish: GATED("subgraphPublishReply: the graph's repository must be granted; only a converged loop publishes"),
	subgraph_list: GATED("subgraphListReply: entries of repositories the caller is not granted are counted, not named"),
	subgraph_get: GATED("subgraphGetReply: an entry of a repository the caller is not granted reads as not found"),
	subgraph_instantiate: GATED("subgraphInstantiateReply: the target repository must be granted"),
	// phase-J11:end
	// phase-J2:begin
	loop_budget_set: GATED("loopBudgetSetReply: the graph's repository must be granted; the note is attributed to the caller's surface"),
	loop_budget: GATED("loopBudgetReply: the graph's repository must be granted before its spend is read"),
	// phase-J2:end
	// phase-J3:begin
	loop_replay: GATED("loopReplayReply: the graph's repository must be granted before its transitions are read"),
	// phase-J3:end
	// phase-J1:begin
	loop_health: GATED("loopHealthReply: the graph's repository must be granted before its events are read"),
	loop_observatory: GATED("loopObservatoryReply: only loops of a repository the caller is granted are counted"),
	// phase-J1:end
	// phase-G15:begin
	aggregate_lease: GATED("aggregateLeaseReply: the holder is the authenticated surface; a lease is taken and kept only by that surface, and expires on its own"),
	// phase-G15:end
	consumer_register: GATED("registerConsumer: the programme must be a registered programme board scope and the caller its owner, a surface granted on its board, or an operator"),
	consumer_retire: GATED("retireConsumer: the consumer's own surface, or an operator naming it; any other caller gets not-found"),
	consumer_list: GATED("listConsumers: names, programmes and purposes only, never an event"),
	// phase-G6:end
	// phase-G17:begin
	consumer_lag: GATED("consumerLagReply: the consumer's own surface, or an operator for any; names and counts only, never an event"),
	// phase-G17:end
	// phase-G19:begin
	drill_status: GATED("drillStatus: drill names, counts and refs (node, session and consumer names) only, never an event"),
	drill_run: GATED("runDrills: operators only; a drill reads derived state against the ledger and writes at most a divergence warning"),
	// phase-G19:end
	// phase-G7:begin
	consumer_checkpoint: GATED("checkpointConsumer: only the consumer's own surface, and only for a registered, active consumer"),
	consumer_resume: GATED("resumeConsumer: the consumer's own surface, or an operator naming it; any other caller gets not-found"),
	consumer_reset: GATED("resetConsumer: operators only"),
	// phase-G7:end
	// phase-G10:begin
	consumer_onboard: GATED("onboardConsumer: the consumer's own surface for a registered, active consumer; the graph's repository must be granted before its state is read"),
	// phase-G10:end
	events_query: GATED("queryEventsFor: a named repository must be granted, and only granted rows are returned"),
	graph_get: GATED("scopedGraphRefusal: the graph's repository must be granted before its content is read"),
	graph_register: GATED("scopedWriteRefusal: the named repository must be granted, and an existing graph must belong to it"),
	graph_bind: GATED("scopedGraphRefusal: the graph's repository must be granted before the binding is written"),
	graph_claim: GATED("scopedGraphRefusal: the graph's repository must be granted before the lease is taken"),
	graph_heartbeat: GATED("scopedGraphRefusal: the graph's repository must be granted before the lease is renewed"),
	graph_release: GATED("scopedGraphRefusal: the graph's repository must be granted before the lease is released"),
	graph_complete: GATED("scopedGraphRefusal: the graph's repository must be granted before the node is completed"),
	docs_search: GATED("scopedDocsRefusal: refused to a caller granted only some repositories, since the docs corpus spans every repository"),
	docs_lightrag_query: GATED("scopedDocsRefusal: refused to a caller granted only some repositories, since the LightRAG corpus spans every repository"),
	worktree_list: GATED("listWorktrees: a named repository must be granted; otherwise the store reads granted rows only"),
	// phase-F1:begin
	presence_publish: GATED("presencePublish: the named repository must be granted to the caller's surface; the entry is keyed by the authenticated surface"),
	presence_who: GATED("presenceWho: a named repository must be granted; otherwise granted repositories only"),
	// phase-F1:end
	session_registry: GATED("sessionRegistrySnapshot: a named repository must be granted; otherwise granted rows only"),
	coord_drift_scan: GATED("scopedDriftScan: the repository and any path must be granted"),
	coord_handoff: GATED("scopedWriteRefusal: the named repository and any named graph's repository must be granted and agree"),
	coord_handoff_list: GATED("scopedGraphRefusal: the graph's repository must be granted before its packets are read"),
	coord_reap_leases: GATED("reapExpiredLeases: reaps granted repositories only; an unnamed reap reaps each granted one in turn"),
	corpus_status: GATED("corpusStatusReply: refused to a scoped caller unless every repository the status counts is granted, since the status spans every repository"),
	corpus_ingest: GATED("corpusIngestReply: every repository the ingest writes must be granted"),
	cross_repo_fanout: GATED("crossRepoFanoutReply: every repository the operation names must be granted to the caller's surface and listed in its session allowlist"),
	cross_repo_status: GATED("crossRepoStatusReply: the operation is returned only when every repository it names is granted to the caller's surface and session"),
	cross_repo_compensate: GATED("crossRepoCompensateReply: operator only, refused to a non-operator before the store is read; every repository the operation names must be granted to the caller's surface and listed in its session allowlist"),
	repo_scope_status: GATED("repoScopeStatus: operator only, refused to a non-operator before anything is described; the reply names registries, grants and allowlist presence only"),
	// phase-F15:begin
	memory_subscribe: GATED("memorySubscribe: a surface acts only on its own subscriptions; a repo: scope needs the repository granted, and any registered scope needs read access under the memory-scope registry"),
	// phase-F15:end
	// phase-F13:begin
	session_shadow_grant: GATED("sessionShadowGrant: operator only, refused to a non-operator before anything is written"),
	session_shadow_read: GATED("sessionShadowRead: the target must be live in the caller's own repository-scoped registry view and shadow-granted; every refusal answers the same not-found"),
	// phase-F13:end
	// phase-F11:begin
	steering_message: GATED("steeringMessage: the sender's own session must be live in a repository granted to its surface, and the target live in that same repository; every refusal about the target answers the same not-found"),
	steering_mark_read: GATED("steeringMarkRead: the recipient proves its own session binding; the directive must be an agent message queued to that session"),
	steering_receipts: GATED("steeringReceipts: the sender (proved by its own session binding) or an operator only; any other caller gets not-found"),
	// phase-F11:end
	// phase-F24:begin
	steering_phase_queue: GATED("steeringPhaseQueue: an agent author proves its own live session in a granted repository, an operator names a granted repository; the target must be live there and every refusal about the target answers the same not-found; a graph precondition must be in the same repository"),
	steering_phase_seam: GATED("steeringPhaseSeam: only the target session itself, proved by its own session binding, can declare a seam; anyone else gets not-found"),
	steering_phase_list: GATED("steeringPhaseList: only the target session's owner (own binding) or an operator; metadata only, never a body"),
	steering_phase_cancel: GATED("steeringPhaseCancel: the staging author (proved by its own session) or an operator only; any other caller gets not-found"),
	// phase-F24:end
	// phase-F37:begin
	phase_find: GATED("phaseFind: scopedRepoRefusal, the F14 read gate on a named scope, and memoryReplyInGrant on the search; labels never decide access"),
	// phase-F37:end
	// phase-F5:begin
	court_file: GATED("courtFile: the F14 memory-scope gate (write) on the case's scope; every ref must name something the caller may read, else not-found"),
	court_rule: GATED("courtRule: operator-only, refused before anything is read or written; compare-and-set on the case so only one ruling lands"),
	court_cases: GATED("courtCases: the F14 memory-scope gate (read) on the scope the cases live at"),
	// phase-F5:end
	// phase-F2:begin
	blackboard_post: GATED("blackboardPost: the F14 memory-scope gate (write) on a registered programme scope, then the memory write gate; closed boards take no posts"),
	blackboard_read: GATED("blackboardRead: the F14 memory-scope gate (read); an unregistered or non-programme scope is not-found"),
	blackboard_close: GATED("blackboardClose: the board's owner or an operator only, refused before anything is written; the destination write rides the memory gate"),
	// phase-F2:end
	// phase-F6:begin
	capability_route: GATED("capabilityRoute: reads the operator-declared registry only; no repository or scoped data is returned"),
	// phase-F6:end
	// phase-F18:begin
	planning_section_write: GATED("planningSectionWrite: the F14 memory-scope gate (write) plus the memory write gate's RBAC; compare-and-set on the section's version"),
	planning_section_read: GATED("planningSectionRead: the F14 memory-scope gate (read) on the scope the section lives at"),
	// phase-F18:end
	// phase-F21:begin
	graph_resume: GATED("graphResume: the graph's repository must be granted (scopedGraphRefusal); ids, states, phases and transition numbers only"),
	// phase-F21:end
	graph_continuum: GATED("graphContinuum: the graph's repository must be granted (scopedGraphRefusal); node ids, kernel states, refused transitions and store agreement only"),
	graph_continuum_report: GATED("graphContinuumReport: the graph's repository must be granted (scopedGraphRefusal); refusal counts by code and store agreement over a caller-named window only"),
	// phase-F22:begin
	fsm_contract_publish: GATED("fsmContractPublish: operator-only, refused before anything is stored"),
	fsm_contract_status: GATED("fsmContractStatus: ids, digests and counts of a table the operator named or bound; no repository content"),
	// phase-F22:end
	// phase-F34:begin
	crew_status: GATED("crewStatus: the graph's repository must be granted (scopedGraphRefusal); never returns a lease id"),
	crew_declare: GATED("crewDeclare: scopedWriteRefusal on the graph; edges are checked for cycles before anything is written"),
	// phase-F34:end
	// phase-F23:begin
	graph_fence: GATED("graphFence: the graph's repository must be granted (scopedGraphRefusal); a read that never returns a lease id"),
	// phase-F23:end
	// phase-F8:begin
	memory_forget_plan: GATED("memoryForgetPlan: operator-only, refused before any entry is read; read-only"),
	memory_forget_commit: GATED("memoryForgetCommit: operator-only, refused before any entry is read; the plan digest must match or nothing is forgotten"),
	// phase-F8:end
	// phase-F4:begin
	coord_handoff_ack: GATED("handoffAck: after the authentication check, the graph's repository must be granted (scopedGraphRefusal); the packet must verify and name the caller as its receiver (surface, and session when the packet names one), every other case answers not-found"),
	// phase-F4:end
	// phase-F12:begin
	artefact_put: GATED("artefactPut: the F14 memory-scope gate (write) on the target scope before anything is stored"),
	artefact_get: GATED("artefactGet: the F14 memory-scope gate (read); a digest the scope does not hold is not-found whichever scope holds it"),
	artefact_list: GATED("artefactList: the F14 memory-scope gate (read); manifests only, never bytes"),
	// phase-F12:end
	// phase-F16:begin
	skill_lend_grant: GATED("skillLendGrant: operator only, refused to a non-operator before anything is written"),
	skill_lend_status: GATED("skillLendStatus: operator only; names grants and refusal counts, never a skill's text"),
	operator_token_revoke: GATED("operatorTokenRevoke: operator only, refused to a non-operator before anything is written; the store holds digests, no repository data"),
	operator_token_revocations: GATED("operatorTokenRevocations: operator only; digests and metadata only, never a token value"),
	skill_borrow: GATED("skillBorrow: closed until the owner's grant; every refusal about the owner or the skill answers the same not-found"),
	// phase-F16:end
	// phase-F7:begin
	graph_state_as_of: GATED("graph_state_as_of: the graph's repository must be granted to the caller's surface (scopedGraphRefusal), and the ledger read is repository-scoped"),
	// phase-F7:end
	memory_scope_status: GATED("memoryScopeStatus: operator only, refused to a non-operator before anything is described; the reply names registered scopes, owners, banks and grants only"),
	memory_scope_grant: GATED("memoryScopeGrant: operator only, refused to a non-operator before anything is written; a grant for an unregistered scope is refused and writes nothing"),
	railway_cost: GLOBAL("read-only cost of the configured Railway projects; no repository content"),
	railway_list: GLOBAL("read-only list of Railway projects and services; no repository content"),
	railway_monitor: GLOBAL("read-only status of one Railway service; no repository content"),
	fabric_status: GLOBAL("read-only status of the data-plane resources; no repository content"),
	fabric_compliance: GLOBAL("read-only compliance checks of the data plane; no repository content"),
	fabric_optimize: GLOBAL("read-only capacity suggestions; no repository content"),
	warehouse_status: GLOBAL("read-only status of the derived Databend warehouse; no repository content"),
	warehouse_search: GLOBAL("read-only text search of the derived Databend warehouse; no repository content"),
	warehouse_coverage: GLOBAL("read-only coverage counts of the derived Databend warehouse; no repository content"),
	docs_rag_state: GLOBAL("the RAG state machine snapshot; it names no repository"),
	// insights:begin
	insight_list: GLOBAL("the insight catalogue: ids, titles and source names; it reads no repository data"),
	insight_run: GATED("runInsight: authority first, a named repository must be granted, and each source port reads under the caller's own repository and memory-scope grants"),
	// insights:end
	// w7-fr22:begin — declaration completion (FR-22.2): every tool registered in mcp.ts is declared.
	// Tools whose handler gates on the caller's repository grant name that check; the rest read or
	// write no repository data — they work on the caller's own surface, session, queue, room, huddle,
	// steering, skills-registry or hosting state — and are declared global with the reason.
	actions_queue: GLOBAL("the delegation queue's work-order summaries for the caller's own surface; they name no repository content"),
	actions_work_order_open: GATED("scopedWriteRefusal: the named repository, or the named graph's repository, must be granted and agree"),
	actions_work_order_claim: GATED("scopedWriteRefusal: the named repository, or the named graph's repository, must be granted and agree"),
	actions_work_order_complete: GATED("scopedWriteRefusal: the named repository, or the named graph's repository, must be granted and agree"),
	actions_work_order_fail: GATED("scopedWriteRefusal: the named repository, or the named graph's repository, must be granted and agree"),
	checkpoint_verify: GLOBAL("verifies a checkpoint of the caller's own session against the ledger; it reads no repository data"),
	conformance_corpus: GLOBAL("the conformance corpus's aggregate verdict counts; they name no repository"),
	conformance_evaluate: GATED("scopedWriteRefusal: the named repository, or the named graph's repository, must be granted and agree"),
	conformance_submit: GATED("scopedWriteRefusal: the named repository, or the named graph's repository, must be granted and agree"),
	conformance_verdicts: GLOBAL("conformance verdicts by id for the caller's surface; they carry no repository content"),
	contract_registry: GLOBAL("the contract registry's names and versions; configuration metadata, it holds no repository data"),
	coord_handoff_verify: GATED("verifyHandoffPacket: the packet's graph is resolved and read under the caller's own grants; a packet that does not verify answers the same refusal"),
	corpus_graphs: GATED("scopedDocsRefusal: the cross-project corpus spans every repository, so it is refused to a scoped caller before the index is read"),
	corpus_history: GATED("scopedDocsRefusal: the cross-project corpus spans every repository, so it is refused to a scoped caller before the index is read"),
	corpus_rollups: GATED("scopedWriteRefusal: a rollup names its graph, whose repository must be granted"),
	corpus_similar: GATED("scopedGraphRefusal: the named graph's repository must be granted before its structural matches are read"),
	desktop_run: GLOBAL("runs a command on the caller's named desktop surface; it reads and writes no repository data"),
	docs_feedback: GATED("scopedRepoRefusal: the document key names its repository, which must be granted before the verdict is stored"),
	docs_ingest: GATED("ingestDocs: operator only; the ingest writes the docs corpus, which spans every repository, so a scoped non-operator caller is refused before anything is read"),
	docs_steering_session: GLOBAL("opens the caller's own steering session for a docs run; it names no repository"),
	events_dead_letter_list: GATED("listDeadLetters: operators only; event ids and failure classes, never an event's content"),
	events_dead_letter_replay: GATED("replayDeadLetter: operators only; it re-emits an event by id and answers counters only"),
	events_verify: GATED("scopedGraphRefusal: the graph's repository must be granted before its chain is verified"),
	graph_blocked_by: GATED("loopGraphFor: scopedGraphRefusal — the graph's repository must be granted before the graph is read"),
	graph_find: GATED("scopedGraphRefusal on the resolved graph: an ungranted match answers the same found:false as a miss"),
	graph_frontier: GATED("loopGraphFor: scopedGraphRefusal — the graph's repository must be granted before the graph is read"),
	graph_health: GATED("loopGraphFor: scopedGraphRefusal — the graph's repository must be granted before the graph is read"),
	graph_node_history: GATED("loopGraphFor: scopedGraphRefusal — the graph's repository must be granted before the graph is read"),
	graph_node_trace: GATED("loopGraphFor: scopedGraphRefusal — the graph's repository must be granted before the graph is read"),
	graph_replay: GATED("loopGraphFor: scopedGraphRefusal — the graph's repository must be granted before the graph is read"),
	graph_trace: GATED("loopGraphFor: scopedGraphRefusal — the graph's repository must be granted before the graph is read"),
	htil_answer: GATED("scopedWriteRefusal: the named repository, or the named graph's repository, must be granted and agree"),
	htil_ask: GATED("scopedWriteRefusal: the named repository, or the named graph's repository, must be granted and agree"),
	htil_escalate: GATED("scopedWriteRefusal: the named repository, or the named graph's repository, must be granted and agree"),
	htil_queue: GLOBAL("the caller's own human-in-the-loop queue: questions asked of its surface; they name no repository"),
	htil_sweep: GATED("htilSweep: operators only, refused to a non-operator before anything is swept"),
	huddle_close: GLOBAL("closes a huddle the caller's surface is a member of; huddle turns are conversation data, not repository data"),
	huddle_open: GLOBAL("opens a huddle among named surfaces; huddle turns are conversation data, not repository data"),
	huddle_say: GLOBAL("speaks in a huddle the caller's surface is a member of; huddle turns are conversation data, not repository data"),
	huddle_status: GLOBAL("a huddle's membership and turn counts; conversation metadata, not repository data"),
	issue_get: GATED("scopedGraphRefusal: the graph's repository must be granted before its issue text is read"),
	memory_pending: GATED("scopedDocsRefusal: the governance queue spans every scope, so it is refused to a scoped caller before the queue is read"),
	memory_provenance: GATED("memoryProvenance: the entry's repository must be granted to the reader under repoScope before its provenance is returned"),
	memory_write: GATED("scopedWriteRefusal on the entry's named repo or graph before the write; a global-scope write takes scopedDocsRefusal, the all-repos gate"),
	migration_health: GLOBAL("the migration plane's health aggregates; they name no repository"),
	planning_sessions: GATED("planningSessions: operators only for another surface's sessions; a caller reads its own surface's sessions"),
	planning_status: GATED("scopedDocsRefusal: planning status reads every configured checkout's .planning, so it is refused to a scoped caller before anything is read"),
	railway_deploy: GATED("railwayWrite: operator only, with SUBSTRATE_RAILWAY_WRITES on and an approval_ref given, refused before any Railway request; it reads no repository data"),
	railway_scale: GATED("railwayWrite: operator only, with SUBSTRATE_RAILWAY_WRITES on and an approval_ref given, refused before any Railway request; it reads no repository data"),
	railway_scale_suggest: GLOBAL("a scaling suggestion from hosting metrics; it reads no repository data and changes nothing"),
	room_open: GLOBAL("opens a room among named surfaces; room posts are conversation data, not repository data"),
	room_post: GLOBAL("posts in a room the caller's surface is a member of; room posts are conversation data, not repository data"),
	room_read: GLOBAL("reads a room the caller's surface is a member of; room posts are conversation data, not repository data"),
	session_checkpoint: GLOBAL("checkpoints the caller's own live session; it names no repository"),
	session_rollback_commit: GLOBAL("commits a rollback of the caller's own live session; it names no repository"),
	session_rollback_plan: GLOBAL("plans a rollback of the caller's own live session; it names no repository and changes nothing"),
	session_snapshot: GLOBAL("snapshots the caller's own live session; it names no repository"),
	skills_approve: GATED("approveSkill: operators only, refused to a non-operator before anything is recorded; the skills registry holds no repository data"),
	skills_list: GATED("listSkills: unapproved skills are operator-only; the skills registry holds no repository data"),
	skills_propose: GLOBAL("proposes a skill to the registry under the caller's own surface; the registry holds no repository data"),
	steering_acknowledge: GLOBAL("acknowledges a steering directive queued to the caller's own session; it names no repository"),
	steering_list: GLOBAL("lists the steering directives queued to the caller's own session; it names no repository"),
	steering_queue: GLOBAL("queues a steering directive to a live session under the caller's own surface binding; it names no repository"),
	steering_session_close: GLOBAL("closes the caller's own steering session; it names no repository"),
	steering_session_heartbeat: GLOBAL("renews the caller's own steering session; it names no repository"),
	train_citation: GLOBAL("records a citation under the caller's own surface for the training corpus; it names no repository"),
	// w7-fr22:end
};

/** The declaration for a REST path, or undefined when the path is not declared (refused to a scoped caller). */
export function restDeclaration(path: string): Declaration | undefined {
	// The one templated route: every insight shares the `/insights/:id` declaration.
	const key = routeKey(path);
	return Object.hasOwn(REST_ROUTE_POLICY, key) ? REST_ROUTE_POLICY[key] : undefined;
}

/** The declaration for a tool name, or undefined when the tool is not declared (refused to a scoped caller). */
export function toolDeclaration(tool: string): Declaration | undefined {
	return Object.hasOwn(MCP_TOOL_POLICY, tool) ? MCP_TOOL_POLICY[tool] : undefined;
}
