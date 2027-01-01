/**
 * Which calls may proceed unaudited, and when a claim is withdrawn.
 *
 * Two decisions live here, and both are stated as pure functions so the chaos
 * scenario in `chaos.test.ts` can drive them without a store, a socket or a clock.
 */
import type { AuditMode } from "./record.ts";

/**
 * Tools that must not run unrecorded.
 *
 * Everything that grants or transfers exclusive ownership of a node, or writes
 * shared state another agent will act on. A claim nobody recorded is how two agents
 * end up holding one node, and the whole point of `graph_claim` is that they cannot.
 */
export const FAIL_CLOSED_TOOLS: ReadonlySet<string> = new Set([
	"graph_claim",
	"graph_release",
	"graph_complete",
	"graph_register",
	// FSM Program SB-4: HTIL bus writes change the shared operator queue other programs block on, so they are
	// recorded before they run, like `graph_register`.
	"htil_ask",
	"htil_answer",
	// F19 (SPE-51527): an escalation changes a question's severity and who may answer it, and the sweep changes every overdue question: recorded before they run, like `htil_answer`.
	"htil_escalate",
	"htil_sweep",
	// FSM Program SB-3: conformance writes change the shared verdict record other programs read, so they are
	// recorded before they run, like `htil_ask`.
	"conformance_submit",
	"conformance_evaluate",
	// Muse Code Actions (programme design §7): work-order writes change the shared Session Lane queue other
	// sessions drain, and a claim grants exclusive ownership of an order, so they are recorded
	// before they run, like `graph_claim`.
	"actions_work_order_open",
	"actions_work_order_claim",
	"actions_work_order_complete",
	"actions_work_order_fail",
	"graph_heartbeat",
	"graph_bind",
	"memory_write",
	"coord_handoff",
	"coord_reap_leases",
	// Phase 17: planned v1.3 writes, decided before they ship.
	"skills_propose", // Phase 21: opens a PR other agents receive after merge.
	"skills_approve", // uplift-5 S5a: records which merged skill an operator approved, declined or retired.
	"docs_ingest", // Phase 25: writes a shared dataset every agent reads.
	"docs_steering_session", // SPE-19388: moves a live session's steering state and writes a ledger note.
	"steering_session_heartbeat", // Phase 71: renews authoritative liveness.
	"steering_session_close", // Phase 71: permanently revokes a live identity.
	"desktop_run", // Phase 30: acts on a desktop (DESK-03).
	// Phase 45 (D45-h): a Railway write changes a live project, so it is recorded before it runs.
	"railway_scale",
	"railway_deploy",
	// Phase 53 (SOTA-09): a steering directive changes what a planning session does next, so it is recorded before it is queued
	// or acknowledged. Each write also answers not-configured, and records nothing, while no audit sink is injected.
	"steering_queue",
	"steering_acknowledge",
	// v1.6 (phase 61): a rollback commit takes memory other agents read out of force and deletes its plane documents (nearest: `memory_write`),
	// so an unrecorded one is refused; the client keeps it in its pending journal and delivers it later.
	"session_rollback_commit",
	// Phase 68 (FLEET-02): the worktree report is a REST write (no tool). It replaces the registry rows other sessions read
	// to see whose worktree is whose, so an unrecorded one is refused; the reporter retries on its next run.
	"worktree_report",
	// v1.7 (phase 63): a corpus ingest writes the shared docs dataset every agent reads and deletes plane documents (nearest: `docs_ingest`). Phase 65: `POST /corpus/reconcile` with `execute` does the same and is audited here.
	"corpus_ingest",
	// Phase 74: a cross-repo fan-out writes branches in two or more repositories, so it is recorded before it runs.
	"cross_repo_fanout",
	// ADR 0033: a move of a data plane record is shared state other agents act on.
	"dataplane_act",
	// Some feature queries create and move records (a detection pass, a reservation), so a query is recorded before it runs, like an act.
	"dataplane_query",
	// insights: a read, but one door to every insight, including those over operator-only sources (skill lend grants, as
	// `skill_lend_status`), so it is recorded before it runs.
	"insight_run",
	// Phase 74: the operator's compensation of a stored fan-out deletes branches in two or more repositories, so it is recorded before it runs.
	// The operator-only repository scope status: it names registries, grants and allowlist presence, so an unrecorded read is refused.
	"repo_scope_status",
	// F14 (SPE-51519): the memory scope status names registered scopes, owners, banks and grants, and a grant
	// changes who may read or write another surface's memories — both operator-only, both recorded before they run.
	"memory_scope_status",
	// F18 (SPE-51532): a section write is a governed memory write, a read is gated like a memory read; both recorded before they run.
	"planning_section_write",
	"planning_section_read",
	// F22 (SPE-51540): publishing stores a submission, a verdict and a pin; recorded before it runs. fsm_contract_status is a read below.
	"fsm_contract_publish",
	// F34 (SPE-51552): declaring a crew writes graph nodes and edges; recorded before it runs. crew_status is a read below.
	"crew_declare",
	// F21 (SPE-51539): a read of a loop's resumable state; inspection only, like `graph_get`.
	"graph_resume",
	// F22 (SPE-51540): a read of a table's publication status; inspection only.
	"fsm_contract_status",
	// F34 (SPE-51552): a read of a crew's phases, holders and seams; inspection only, like `graph_get`.
	"crew_status",
	// F23 (SPE-51541): a read of whether a lease is still current; inspection only, like `graph_get`.
	"graph_fence",
	// F8 (SPE-51536): an operator forget (plan reads memory, commit tombstones it); both recorded before they run.
	"memory_forget_plan",
	"memory_forget_commit",
	// F4 (SPE-51529): an acknowledgement is a signed ledger note by the receiver; recorded before it runs.
	"coord_handoff_ack",
	// F12 (SPE-51530): a put stores shared bytes, a get and a list read them; all recorded before they run.
	"artefact_put",
	"artefact_get",
	"artefact_list",
	// F16 (SPE-51531): a grant opens an owner's skills to another surface, a borrow delivers them, and the status names the grants: all recorded before they run, like `memory_scope_grant`.
	"skill_lend_grant",
	"skill_lend_status",
	"skill_borrow",
	// FR-20.2: a revocation changes who may authenticate and the list names those digests, so both are recorded before they run, like skill_lend_grant.
	"operator_token_revoke",
	"operator_token_revocations",
	// F13 (SPE-51525): a shadow read exposes another session's recorded activity and a grant opens that door, so both are recorded before they run, like `memory_scope_grant`.
	"session_shadow_grant",
	"session_shadow_read",
	// F11 (SPE-51524): a message writes into another session's inbox and a read receipt is evidence the sender relies on, so both are recorded before they run.
	"steering_message",
	"steering_mark_read",
	// F24 (SPE-51542): staging writes a directive meant for another session's inbox, a seam hands it over and a cancel withdraws it, so each is recorded before it runs.
	"steering_phase_queue",
	"steering_phase_seam",
	"steering_phase_cancel",
	"memory_scope_grant",
	"cross_repo_compensate",
	// Phase 76: dead letters. The list reads another session's parked event content and the replay writes it to the ledger, both operator-only, so an unrecorded call is refused — like `repo_scope_status`, not a turn-blocking read.
	"events_dead_letter_list",
	"events_dead_letter_replay",
	// v117 phase 113 (MF6): a recall verdict writes recall_feedback, and the bandit arms it updates change what every later recall serves
	// under SUBSTRATE_RECALL_BANDIT shadow or enforce. Recorded before it runs: an unrecorded verdict is refused, not kept.
	"memory_feedback",
	// A bank edge changes what other recalls are served, so it is recorded before it runs.
	"memory_bank_link",
	// Delta rooms: opening creates threads and a post sends agents' words off this host, so both are recorded before they run; a read returns other
	// agents' messages, gated like `planning_section_read`.
	"room_open",
	"room_post",
	"room_read",
	// Huddles run in rooms and are recorded before they run for the same reason; status returns who is in one.
	"huddle_open",
	"huddle_say",
	"huddle_close",
	"huddle_status",
]);

/**
 * Tools that must never be blocked by the audit.
 *
 * All reads, plus `events_emit`. These sit inside a prompt's hook budget: the
 * substrate is not allowed to fail an agent's turn, and an unwritable audit file is
 * not a reason to start. The call still produces a record — it is just not a gate.
 *
 * Fail-open is not fail-silent (FR-24b): when the sink refuses a fail-open record,
 * the host raises the audit alarm (`fabric.alert.audit.unwritten` through the fabric
 * outbox, and a stderr line) at most once per alarm window, with the count of further
 * unwritten records carried into the next alarm. So every class has a failure
 * posture: fail-closed calls are refused, fail-open calls are alarmed, and no call
 * proceeds unaudited without the operator being told.
 *
 * **Every read tool this substrate serves has to be named here.** An unlisted name is
 * fail-closed by default, which is right for a write and wrong for a read: it meant an
 * unwritable audit file refused `events_query`, `events_verify`, `memory_pending`,
 * `coord_handoff_list` and `coord_drift_scan` while both their backing stores were
 * healthy — the audit sink failing took out reads it was never meant to gate, which is
 * the opposite of the stated policy. The two sets below cover the served tools in
 * `mcp.ts` and the REST routes in `server.ts` plus the v1.3 planned tools marked
 * by phase, so the default-deny catches only a name this substrate does not serve;
 * `policy.test.ts` pins that, and a tool added without a decision about its audit
 * mode still fails closed the first time it is called.
 */
export const FAIL_OPEN_TOOLS: ReadonlySet<string> = new Set([
	// MCP reads.
	"memory_brief",
	"memory_search",
	"memory_pending",
	"events_query",
	"events_verify",
	"graph_get",
	"graph_continuum",
	"graph_continuum_report", // GAP-T04: a read of the continuum refusal and agreement aggregates, like graph_continuum.
	"coord_handoff_verify",
	"coord_handoff_list",
	"coord_drift_scan",
	"skills_list", // uplift-5 S5a: a read of the skills registry, like `memory_search`.
	// Phase 74: a read of one cross-repo operation's parked status, like `graph_get`.
	"cross_repo_status",
	// Phase 45 (D45-h): Railway reads. Inspection only; a read must not stop on an unwritable audit file.
	"railway_list",
	"railway_monitor",
	"railway_scale_suggest",
	"railway_cost",
	// Phase 51 (SOTA-07): fabric reads. A status, an optimisation list and a compliance report are inspection only.
	"fabric_status",
	"fabric_optimize",
	"fabric_compliance",
	// ADR 0016: warehouse reads over the derived Databend copy. Inspection only, like the fabric reads.
	"warehouse_status",
	"warehouse_search",
	"warehouse_coverage",
	// insights: `insight_list` is the static catalogue (ids, titles, source names); it reads nothing.
	"insight_list",
	// Phase 52 (SOTA-08): planning reads. An index or a presence listing is inspection only: both reads write nothing, and a failed
	// read answers typed, so a planning outage must not refuse the turn. Writes come from the server's planning observer, not a read.
	"planning_status",
	"planning_sessions",
	// Phase 53 (SOTA-09): the steering read. The directives for one session, queued or acknowledged, are inspection only.
	"steering_list",
	"live_session_discovery", // Phase 71: REST metadata discovery; never renews a lease.
	"steering_wait", // Phase 71: one private read held until delivery or timeout.
	// Phase 67 (live steering GA): the cross-session digest. A bounded, redacted read of presence, claims and the ledger; it writes nothing.
	"session_context",
	// The context window is derived and expiring, and both calls sit inside a turn: an unwritable audit file must not fail it.
	"context_append",
	"context_window",
	// Advisory reads that also sit inside a turn: a peek (its observation is noted on the target's own chain), a nudge and the mesh description.
	"context_peek",
	"next_action",
	"mesh_describe",
	"memory_space_describe", // feature-trace GAP-T01: the memory-space registry read is configuration metadata, inspection only, like mesh_describe.
	"registered_clients_describe", // GAP-T06: the client registry read is configuration metadata, inspection only, like memory_space_describe.
	// ADR 0033: the data plane reads move nothing.
	"dataplane_describe",
	"dataplane_get",
	// Phase 68 (FLEET-02): the worktree registry read, as an MCP tool and the `GET /worktrees` route under one name. Inspection only.
	"worktree_list",
	// Phase 83 (E1): the live-session registry read. Inspection only, and a failed read degrades to last-known instead of refusing.
	// F1 (SPE-51522): presence is advisory. Publishing costs one in-process board entry and who is a read, so neither may stop a turn on an unwritable audit file.
	"presence_publish",
	"presence_who",
	// F7 (SPE-51535): a read of a graph's recorded transitions folded to a cut; inspection only, like `graph_get`.
	"graph_state_as_of",
	// F11 (SPE-51524): the receipt trail of one message is a read of its own chain, like `steering_list`.
	"steering_receipts",
	// F24 (SPE-51542): the staged-directive list is a metadata read of the caller's own session, like `steering_list`.
	"steering_phase_list",
	// F15 (SPE-51526): a subscription is advisory and in-process, so an unwritable audit file must not refuse it; the set is trailed on the ledger as a note.
	"memory_subscribe",
	"session_registry",
	// Phase 103 (F4): the multi-worktree session snapshot read. Inspection only; refused scopes and stale sources degrade, never throw.
	"session_snapshot",
	// F37 (SPE-51555): a read-only search over memory, like `memory_recall`.
	"phase_find",
	// F5 (SPE-51533): filing and ruling are governed memory writes and a listing is gated like a memory read; all recorded before they run.
	"court_file",
	"court_rule",
	"court_cases",
	// F2 (SPE-51528): a post and a close are governed memory writes and a read is gated like a memory read; all recorded before they run.
	"blackboard_post",
	"blackboard_read",
	"blackboard_close",
	// F6 (SPE-51534): reads the operator-declared capability registry and ranks surfaces; inspection only, like `session_snapshot`.
	"capability_route",
	// The one write that is fail-open on purpose: an event costs a line in the trail,
	// and refusing the turn over it would make a substrate outage an outage of the host.
	"events_emit",
	// G16 (SPE-52833): a batch is the same write as `events_emit`, fail-open for the same hook-budget reason.
	"events_emit_batch",
	// G12 (SPE-52829): an attestation is a bounded read plus an HMAC; it fails open like `events_query`.
	"events_attest",
	// G11 (SPE-52828): the registry listing is static data; it fails open.
	"events_schemas",
	// G1/G2 (SPE-52818, SPE-52819): the status is a counters read; the reconcile is an operator sweep that only announces ids. Both fail open.
	// G18 (SPE-52835): a plan is a bounded census read of the ledger that changes nothing; it fails open.
	"retention_plan",
	// G8 (SPE-52825): a bounded read of the ring plus a scoped ledger read; it fails open like `events_query`.
	"events_stream_read",
	"events_outbox_status",
	"events_outbox_reconcile",
	// G14 (SPE-52831): an acknowledgement is one ledger note, and its read is a bounded read of one chain; both fail open like `events_emit`.
	"events_ack",
	"events_acks",
	// G6 (SPE-52823): registering or retiring a consumer is one ledger note and its list a bounded read of one chain; all three fail open like `events_emit`.
	// G15 (SPE-52832): a lease note is a bounded append on the lease's own chain; it fails open like `consumer_register`.
	// J1 (SPE-51538, SPE-51543, SPE-51558): a bounded ledger read; loop_health may write one idempotent advice note. Both fail open.
	// J2 (SPE-51553): a budget note is a bounded append; the status is a bounded ledger read that may write one idempotent advice note. Both fail open.
	// J4 (SPE-51544): a record is a bounded append on its own chain; a trace is a bounded read. Both fail open.
	"verdict_record",
	"verdict_trace",
	// J5 (SPE-51548): a precedent read is a bounded index read; a record is a bounded append. Both fail open.
	"gate_precedent",
	"gate_precedent_record",
	// J6 (SPE-51551): a record is a bounded append; the advice is a bounded read. Both fail open.
	"diff_risk_record",
	"diff_risk",
	// J7 (SPE-51550): a record is a bounded append; preflight and the library are bounded reads. All fail open.
	"failure_record",
	"failure_preflight",
	"failure_library",
	// J8 (SPE-51549): phase entry is a bounded read. Fails open.
	"phase_entry",
	// J10 (SPE-51545): a membership is a bounded append; the frontier is a bounded read. Both fail open.
	"programme_member",
	"programme_frontier",
	// J9 (SPE-51545): a declaration is a bounded append; the read is bounded. Both fail open.
	"loop_dependency_declare",
	"loop_dependencies",
	// J11 (SPE-51556): publish and instantiate are bounded writes; list and get are bounded reads. All fail open.
	"subgraph_publish",
	"subgraph_list",
	"subgraph_get",
	"subgraph_instantiate",
	"loop_budget_set",
	"loop_budget",
	// J3 (SPE-51547): a bounded ledger read; it fails open.
	"loop_replay",
	"loop_health",
	"loop_observatory",
	"aggregate_lease",
	"consumer_register",
	"consumer_retire",
	"consumer_list",
	// G17 (SPE-52834): lag is two bounded counts per consumer; it fails open like `consumer_list`.
	"consumer_lag",
	// G19 (SPE-52836): a drill status is a read of in-process results; a drill run is an operator's bounded diff that writes at most one warning note. Both fail open.
	"drill_status",
	"drill_run",
	// G7 (SPE-52824): a checkpoint, a resume and a reset are one note or one bounded read of the consumer's own chain; all fail open like `events_emit`.
	"consumer_checkpoint",
	"consumer_resume",
	"consumer_reset",
	// G10 (SPE-52827): onboarding reads a graph and writes one checkpoint note; it fails open like `consumer_checkpoint`.
	"consumer_onboard",
	// REST routes, named as `server.ts` audits them.
	"brief",
	"events",
	"verify",
	"drift",
	"healthz",
	"metrics",
	"slo",
	"evidence",
	// Phase 17: planned v1.3 reads, decided before they ship.
	"docs_search", // Phase 25: a read inside an agent's turn.
	"issue_get", // Phase 23: a read of untrusted tracker text.
	"graph_find", // Phase 23: a read of the index.
	"memory_recall", // Phase 26: a read like `memory_search`.
	"recall_phase_scoped", // GAP-T05: a read like memory_recall, with continuum attribution.
	"memory_bank_list", // Lists banks and edges; a read like `memory_recall`.
	"agent_card", // Phase 29: the Agent Card REST route is a read.
	// SPE-19388: RAG plane reads, served as an MCP tool and a REST route under one name.
	"docs_lightrag_query", // A read of the LightRAG plane, like `docs_search`.
	"docs_rag_state", // A read of the in-process RAG state machine, like `docs_search`.
	// v1.6 (phases 59 and 60): anchor verification reads. They read the ledger and devnet and write nothing, like `events_verify`.
	"checkpoint_verify",
	"memory_verify",
	// v1.17 (phase 115, MF21): the receipt verifier is a read like `memory_verify`: it reads the receipt table and the ledger and writes nothing.
	"memory_receipt_verify",
	// v1.6 (phase 61): session rollback. The plan is a read. A checkpoint is one ledger note, the nearest write to `events_emit`:
	// the client journals an unrecorded checkpoint and re-offers it, so an unwritable audit file must not fail the agent's turn over it.
	"session_rollback_plan",
	"session_checkpoint",
	// v1.7 (phase 63): the corpus manifest status and plan are reads of the index, like `planning_status`. Phase 65: so is a dry-run `POST /corpus/reconcile`.
	"corpus_status",
	// v1.7 (phase 66): a verdict on a cited document is advisory input to the re-rank, the nearest write to `session_checkpoint`:
	// an unwritable audit file must not fail the agent's turn over it, so the record is fail-open.
	"docs_feedback",
	// v1.7: memory provenance and migration health are reads like `memory_verify` / `planning_status`.
	"memory_provenance",
	"migration_health",
	// GSPL loop reads: ids, states and counters only, like graph_get.
	"graph_frontier",
	"graph_node_history",
	"graph_blocked_by",
	"graph_health",
	// FSM Program SB-1: the Loop Contract registry read — versions, pins, guards, mappings and drift, like graph_health.
	"contract_registry",
	// FSM Program SB-4: the HTIL bus queue read — open questions, burn and expiry findings, like graph_health.
	"htil_queue",
	// FSM Program SB-3: the conformance verdict + corpus reads — verdicts, failing walks and the corpus registration, like htil_queue.
	"conformance_verdicts",
	"conformance_corpus",
	// Muse Code Actions (programme design §7): the work-order queue read — orders, states and counts only, like htil_queue.
	"actions_queue",
	// FSM Program SB-5: the five-layer trace reads — ids, states, tables and counters only, like graph_health.
	"graph_trace",
	"graph_node_trace",
	// FSM Program SB-8: the uniform replay read — ids, states and counters only, like graph_trace.
	"graph_replay",
	// FSM Program SB-6: the release train citation read — ids, hashes and counters only, like graph_replay.
	"train_citation",
	// FSM Program SB-7: the cross-project corpus reads — summaries, matches, history records and rollups; ids, states and counters only, like graph_trace.
	"corpus_graphs",
	"corpus_similar",
	"corpus_history",
	"corpus_rollups",
]);

/**
 * Deny by default, like `assertAppendOnly` in the ledger client.
 *
 * An unknown tool name is either a typo or a tool added without a decision about
 * its audit mode. Treating it as fail-closed means the second case is noticed the
 * first time it is called, rather than becoming a permanent hole.
 */
export function auditMode(tool: string): AuditMode {
	if (FAIL_OPEN_TOOLS.has(tool)) return "fail-open";
	return "fail-closed";
}

export type ClaimDecision = "granted" | "contended" | "revoked";

export interface ClaimVerdict {
	decision: ClaimDecision;
	/** Why, for a `contended` or `revoked` verdict. Null when granted. */
	reason: string | null;
	/** Set on `revoked`: the reason the quarantine counter is incremented with. */
	quarantineReason: string | null;
}

/**
 * Whether a claim stands.
 *
 * `recorded` is whether the claim's event reached the ledger. A claim that the
 * ledger did not take is **withdrawn**, and this is the fail-closed half of the
 * chaos scenario: with Greptime down, `events_emit` still returns (fail open — the
 * caller gets its normalised event and `stored: false`), but `graph_claim` refuses,
 * because the two failures are not the same failure.
 *
 * A dropped event costs a line in the trail. A claim whose event dropped costs
 * *mutual exclusion*: the claim exists only in the index, no other agent's brief
 * mentions it — the brief's "recent actions" comes from the ledger — and the second
 * agent to arrive sees a node nobody is working on. Granting it would be the
 * substrate handing out a lock it cannot tell anyone about.
 *
 * `requireRecorded` is false when no ledger is configured at all: a local dev run
 * with no ledger URL in its environment would otherwise have every claim withdrawn.
 * This package never reads that variable — only `packages/mcp-server` does, which is
 * what the store lock is there to keep true — so the caller passes the answer in.
 */
export function decideClaim(input: {
	claimed: boolean;
	recorded: boolean;
	requireRecorded: boolean;
}): ClaimVerdict {
	if (!input.claimed) {
		return { decision: "contended", reason: "another surface holds this node", quarantineReason: null };
	}
	if (input.requireRecorded && !input.recorded) {
		return {
			decision: "revoked",
			reason:
				"the claim event did not reach the ledger, so no other agent's brief would show this node as taken; " +
				"the claim was withdrawn rather than held invisibly",
			quarantineReason: "unrecorded-claim",
		};
	}
	return { decision: "granted", reason: null, quarantineReason: null };
}
