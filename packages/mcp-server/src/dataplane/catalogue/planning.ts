/** Planning surface of the Continuum data plane catalogue: co-editing, checkpoints, programme and subgraph graphs, verdicts and the phase continuum. */
import type { FeatureSpec } from "./spec.ts";

export interface PlanningCheckpointRun {
	readonly graphId?: string;
	readonly repo: string;
	readonly phase: string;
	readonly steps: readonly { step: string; fileHash: string }[];
}
export interface PlanningStepCompletion {
	readonly key: string;
	readonly phase: string;
	readonly step: string;
	readonly fileHash: string;
	readonly surface: string;
	readonly completedAt: string;
}
export interface PlanningWriteHold {
	readonly holdId: string;
	readonly scope: string;
	readonly doc: string;
	readonly section: string;
	readonly surface: string;
	readonly phase: string;
	readonly conflictSignature: string;
}
export interface PlanningWriteOverride {
	readonly holdId: string;
	readonly decidedBy: string;
	readonly reason: string;
	readonly expiresAt: string;
}
export interface PlanningRemoteCheckout {
	readonly checkoutKey: string;
	readonly repo: string;
	readonly branch: string;
	readonly hostId: string;
}
export interface PlanningRemoteReport {
	readonly checkoutKey: string;
	readonly scanSeq: number;
	readonly touched: readonly { phase: string; plan: string | null }[];
	readonly documents: readonly { path: string; sha256: string }[];
	readonly truncated: boolean;
}
export interface PlanningPositionEntry {
	readonly checkoutKey: string;
	readonly milestone: string | null;
	readonly phase: string | null;
	readonly plan: string | null;
	readonly status: string | null;
	readonly phasesDone: number | null;
	readonly observedAt: string;
}
export interface PlanningPositionRegression {
	readonly checkoutKey: string;
	readonly from: string;
	readonly to: string;
	readonly detectedAt: string;
	readonly explanation?: string;
}
export interface PlanningMergeSession {
	readonly scope: string;
	readonly doc: string;
	readonly section: string;
	readonly baseVersion: number;
	readonly currentVersion: number;
	readonly surface: string;
}
export interface PlanningMergeHunk {
	readonly startLine: number;
	readonly base: string;
	readonly ours: string;
	readonly theirs: string;
	readonly resolution: "ours" | "theirs" | "manual" | null;
}
export interface PlanningChangeSet {
	readonly changeSetId: string;
	readonly scope: string;
	readonly doc: string;
	readonly writer: string;
	readonly appliedCount: number;
}
export interface PlanningSectionEdit {
	readonly section: string;
	readonly text: string;
	readonly expectedVersion: number | null;
	readonly appliedVersion: number | null;
}
export interface PlanningSectionSeal {
	readonly scope: string;
	readonly doc: string;
	readonly section: string;
	readonly sealedVersion: number;
	readonly requestedBy: string;
}
export interface PlanningSealApproval {
	readonly surface: string;
	readonly version: number;
	readonly decision: "approve" | "reject";
	readonly note: string;
}
export interface PlanningProgrammeNodeGate {
	readonly programmeId: string;
	readonly nodeId: string;
	readonly predecessors: readonly string[];
}
export interface PlanningProgrammeHeldMember {
	readonly graphId: string;
	readonly nodeId: string;
	readonly waitingOn: readonly string[];
}
export interface PlanningProgrammeBaseline {
	readonly programmeId: string;
	readonly revision: number;
	readonly members: readonly { graphId: string; nodeId: string | null; role: string | null }[];
	readonly edges: readonly { from: string; to: string }[];
}
export interface PlanningProgrammeScopeChange {
	readonly programmeId: string;
	readonly fromRevision: number;
	readonly added: readonly string[];
	readonly removed: readonly string[];
	readonly approver: string | null;
}
export interface PlanningTemplateRevision {
	readonly name: string;
	readonly revision: number;
	readonly digest: string;
	readonly sourceGraph: string;
	readonly repo: string | null;
	readonly publisher: string;
}
export interface PlanningTemplateReview {
	readonly name: string;
	readonly revision: number;
	readonly reviewer: string;
	readonly decision: "approve" | "reject";
	readonly reason: string;
}
export interface PlanningTemplateInstantiation {
	readonly graphId: string;
	readonly name: string;
	readonly revision: number;
	readonly digest: string;
	readonly instantiatedBy: string;
}
export interface PlanningTemplateScore {
	readonly name: string;
	readonly revision: number;
	readonly landed: number;
	readonly failed: number;
	readonly open: number;
}
export interface PlanningBlockerHold {
	readonly graphId: string;
	readonly nodeId: string;
	readonly findingRefs: readonly string[];
	readonly heldAt: string;
}
export interface PlanningBlockerWaiver {
	readonly graphId: string;
	readonly findingRef: string;
	readonly waivedBy: string;
	readonly reason: string;
	readonly expiresAt: string;
}
export interface PlanningVerdictNode {
	readonly ref: string;
	readonly kind: "finding" | "fix" | "rereview";
	readonly graphId: string | null;
	readonly prUrl: string | null;
	readonly targets: readonly string[];
}
export interface PlanningVerdictMigration {
	readonly importedThrough: string;
	readonly imported: number;
	readonly skipped: number;
}
export interface PlanningReceiptPolicy {
	readonly graphId: string;
	readonly acceptedActions: readonly string[];
	readonly minimumReceipts: number;
	readonly independentSurface: boolean;
}
export interface PlanningReceiptRejection {
	readonly graphId: string;
	readonly nodeId: string;
	readonly eventRef: string;
	readonly rule: string;
}
export interface PlanningDivergenceCase {
	readonly graphId: string;
	readonly nodeId: string;
	readonly store: "databend";
	readonly historyState: string;
	readonly storeState: string;
	readonly historySeq: number;
	readonly storeSeq: number;
}
export interface PlanningDivergenceRepair {
	readonly caseKey: string;
	readonly method: "supplement" | "supersede";
	readonly approvedBy: string;
	readonly note: string;
}
export interface PlanningGateQuestion {
	readonly graphId: string;
	readonly nodeId: string;
	readonly gateSeq: number;
	readonly questionId: string;
}
export interface PlanningGateDecision {
	readonly questionId: string;
	readonly verdict: "approve" | "reject";
	readonly answeredBy: string;
	readonly answeredAt: string;
}
export interface PlanningGraphDocumentRevision {
	readonly graphId: string;
	readonly revision: number;
	readonly contentHash: string;
	readonly producer: string;
	readonly nodeCount: number;
	readonly edgeCount: number;
}
export interface PlanningGraphDocumentDiff {
	readonly graphId: string;
	readonly from: number;
	readonly to: number;
	readonly added: readonly string[];
	readonly removed: readonly string[];
	readonly changed: readonly string[];
}

export interface PlanningTypes {
	PlanningCheckpointRun: PlanningCheckpointRun;
	PlanningStepCompletion: PlanningStepCompletion;
	PlanningWriteHold: PlanningWriteHold;
	PlanningWriteOverride: PlanningWriteOverride;
	PlanningRemoteCheckout: PlanningRemoteCheckout;
	PlanningRemoteReport: PlanningRemoteReport;
	PlanningPositionEntry: PlanningPositionEntry;
	PlanningPositionRegression: PlanningPositionRegression;
	PlanningMergeSession: PlanningMergeSession;
	PlanningMergeHunk: PlanningMergeHunk;
	PlanningChangeSet: PlanningChangeSet;
	PlanningSectionEdit: PlanningSectionEdit;
	PlanningSectionSeal: PlanningSectionSeal;
	PlanningSealApproval: PlanningSealApproval;
	PlanningProgrammeNodeGate: PlanningProgrammeNodeGate;
	PlanningProgrammeHeldMember: PlanningProgrammeHeldMember;
	PlanningProgrammeBaseline: PlanningProgrammeBaseline;
	PlanningProgrammeScopeChange: PlanningProgrammeScopeChange;
	PlanningTemplateRevision: PlanningTemplateRevision;
	PlanningTemplateReview: PlanningTemplateReview;
	PlanningTemplateInstantiation: PlanningTemplateInstantiation;
	PlanningTemplateScore: PlanningTemplateScore;
	PlanningBlockerHold: PlanningBlockerHold;
	PlanningBlockerWaiver: PlanningBlockerWaiver;
	PlanningVerdictNode: PlanningVerdictNode;
	PlanningVerdictMigration: PlanningVerdictMigration;
	PlanningReceiptPolicy: PlanningReceiptPolicy;
	PlanningReceiptRejection: PlanningReceiptRejection;
	PlanningDivergenceCase: PlanningDivergenceCase;
	PlanningDivergenceRepair: PlanningDivergenceRepair;
	PlanningGateQuestion: PlanningGateQuestion;
	PlanningGateDecision: PlanningGateDecision;
	PlanningGraphDocumentRevision: PlanningGraphDocumentRevision;
	PlanningGraphDocumentDiff: PlanningGraphDocumentDiff;
}

export const PLANNING_FEATURES = [
	{
		id: "CF-PLANNING-01",
		surface: "planning",
		name: "Durable phase step checkpoints with resume plan",
		problem: "Completion checkpoint and resume logic exists but no server path calls it, so a restarted or successor agent cannot ask which phase steps are already complete for the current file hashes.",
		types: ["PlanningCheckpointRun", "PlanningStepCompletion"],
		states: ["open", "partial", "complete", "superseded"],
		transitions: ["open->partial when a completion with a matching step and file hash is recorded", "partial->complete when every declared step has a completion for its current file hash", "complete->partial when a declared file hash is revised and no completion matches it", "partial->superseded when a newer run for the same repository and phase is opened", "open->superseded when a newer run for the same repository and phase is opened", "complete->superseded when a newer run for the same repository and phase is opened"],
		store: "postgres:planning_checkpoint_runs",
		derived: [],
		idempotencyKey: "repo + phase + digest of declared steps",
		events: ["planning.checkpoint.opened", "planning.checkpoint.step_completed", "planning.checkpoint.completed"],
		authz: "Any surface granted the repository may open a run and record completions under its own name; only the owner or an operator may revise the declared file hashes.",
		degradation: "Without the index nothing is recorded and the resume query answers unavailable, never an empty completed list.",
		acceptance: [
			"Given two of three steps completed, when a successor asks for the resume plan after a restart, then only the third step is listed to run.",
			"Given two surfaces record the same step and hash at once, when both calls settle, then exactly one completion exists.",
			"Given a completed step whose file hash changed, when the plan is read, then the step runs again and is flagged fileChanged.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-02",
		surface: "planning",
		name: "Planning conflict hold on co-edit writes",
		problem: "Planning conflicts between checkouts are detected and warned about but no write path consults them, so a shared planning section of a contested phase is rewritten as if nothing were in dispute.",
		types: ["PlanningWriteHold", "PlanningWriteOverride"],
		states: ["held", "cleared", "overridden", "expired"],
		transitions: ["held->cleared when a later readable presence snapshot shows no open conflict on that phase", "held->overridden when a peer or operator approves the override", "held->expired when the hold passes its deadline", "overridden->expired when the override passes its expiry"],
		store: "postgres:planning_write_holds",
		derived: ["dragonfly:planning presence snapshot (read only)"],
		idempotencyKey: "scope + doc + section + surface + conflict signature",
		events: ["planning.write_gate.held", "planning.write_gate.cleared", "planning.write_gate.overridden"],
		authz: "The held writer may not override its own hold; a peer with write access to the scope or an operator may, with a reason.",
		degradation: "When presence or the server clock cannot be read no hold is cleared; in enforce mode a write to a document naming a phase is refused as unverified.",
		acceptance: [
			"Given presence cannot be read under enforce, when a section of a phase document is written, then it is refused and names the reason.",
			"Given two checkouts hold an open conflict on a phase, when a section of a document naming that phase is written without an override, then it is held with the conflict signature.",
			"Given the writer approves its own hold, when the call is made, then it is refused as forbidden.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-03",
		surface: "planning",
		name: "Remote checkout planning reports",
		problem: "The planning plane only scans absolute paths on the server's own filesystem, so checkouts on any other host have no planning view, change event or conflict detection.",
		types: ["PlanningRemoteCheckout", "PlanningRemoteReport"],
		states: ["registered", "reporting", "silent", "retired"],
		transitions: ["registered->reporting when the first report with a higher scan sequence is accepted", "reporting->silent when no report arrives within the presence freshness window", "silent->reporting when a newer report is accepted", "silent->retired when it stays silent past the retention period", "reporting->retired when the owner withdraws the checkout", "retired->reporting when the owner reports again"],
		store: "postgres:planning_remote_checkouts",
		derived: ["dragonfly:planning presence record", "timescale:events"],
		idempotencyKey: "checkoutKey + scanSeq",
		events: ["planning.remote.reported", "planning.remote.silent", "planning.remote.retired"],
		authz: "Only the registering surface may report for a checkout; reports carry paths, hashes and phase ids, never document text, and need the repository granted.",
		degradation: "The client keeps the latest report and resends it; the server never treats a missing report as removed documents.",
		acceptance: [
			"Given a laptop checkout runs the CLI hook, when a plan file changes, then another session sees a planning.changed event for that repository.",
			"Given two reports arrive out of order, when the lower scan sequence lands second, then it is ignored.",
			"Given a truncated report, when it is applied, then no removal is claimed.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-04",
		surface: "planning",
		name: "Planning position journal and regression alert",
		problem: "The GSD position is computed on each status read and discarded, so when a phase or plan moved, or silently went backwards, cannot be answered.",
		types: ["PlanningPositionEntry", "PlanningPositionRegression"],
		states: ["current", "regressed", "explained", "superseded"],
		transitions: ["current->superseded when a later scan of the checkout yields a different position", "current->regressed when the new position has fewer phases done or an earlier phase than the previous one", "regressed->explained when the owner records why", "regressed->superseded when a later scan returns to or passes the previous position", "explained->superseded when a later scan yields a different position"],
		store: "timescale:planning_position_journal",
		derived: ["greptime:planning position metric"],
		idempotencyKey: "checkoutKey + digest of position fields",
		events: ["planning.position.moved", "planning.position.regressed", "planning.position.explained"],
		authz: "Written only by the planning observer from scanned documents; any surface granted the repository may read it, and the checkout owner or an operator may explain a regression.",
		degradation: "An incomplete scan or unparseable STATE.md writes no entry, so a gap is never read as a regression.",
		acceptance: [
			"Given STATE.md moves from phase 58 to 59, when the observer scans, then one new entry is stored and the previous one is superseded.",
			"Given a branch switch returns STATE.md to phase 57, when scanned, then a regression is flagged once.",
			"Given a half written STATE.md, when scanned, then no entry and no regression is recorded.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-05",
		surface: "planning",
		name: "Three-way merge for stale section writes",
		problem: "A stale co-edit write returns only the current text, without the version the writer started from, so the writer cannot tell its own changes from the other writer's and must merge by eye.",
		types: ["PlanningMergeSession", "PlanningMergeHunk"],
		states: ["conflicted", "merged", "applied", "abandoned"],
		transitions: ["conflicted->merged when every overlapping hunk has a resolution", "merged->applied when the merged text is written with the current version as expected version", "merged->conflicted when the section moved again before the write", "conflicted->abandoned when the writer withdraws or the session expires"],
		store: "postgres:planning_merge_sessions",
		derived: [],
		idempotencyKey: "scope + doc + section + baseVersion + digest of the proposed text",
		events: ["planning.merge.opened", "planning.merge.applied", "planning.merge.abandoned"],
		authz: "Opening a merge needs read and write access to the scope; only its owner or an operator may resolve or apply it.",
		degradation: "If the base version can no longer be read the reply is the existing two-way conflict and no hunks are guessed.",
		acceptance: [
			"Given two writers changed different lines from version 3, when the second writes, then both changes are combined without manual resolution.",
			"Given both changed the same line, when the merge opens, then that hunk carries base, ours and theirs.",
			"Given a third write lands before apply, when apply runs, then the merge returns to conflicted and nothing is overwritten.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-06",
		surface: "planning",
		name: "Atomic multi-section planning change set",
		problem: "Co-edit writes one section per call, so a change spanning several sections can stop half way and leave the document self-contradictory to other readers.",
		types: ["PlanningChangeSet", "PlanningSectionEdit"],
		states: ["proposed", "applying", "applied", "compensating", "rejected"],
		transitions: ["proposed->applying when every section's expected version matches the standing version", "proposed->rejected when any expected version is stale", "applying->applied when every section read-back confirms its new version", "applying->compensating when a section write is refused after others landed", "compensating->rejected when each landed section has been restored to its previous text as a new version"],
		store: "postgres:planning_change_sets",
		derived: [],
		idempotencyKey: "scope + doc + changeSetId",
		events: ["planning.changeset.applied", "planning.changeset.rejected", "planning.changeset.compensated"],
		authz: "The caller needs write access to the scope; every section still passes the memory write gate under its own name.",
		degradation: "If the index fails during apply the sweep finishes or compensates the set from its stored edits; readers see the set marked in progress.",
		acceptance: [
			"Given three sections with current versions, when applied, then all three advance together.",
			"Given one section is stale, when the set is submitted, then none is written.",
			"Given the process dies after the first write, when the sweep runs, then the set ends applied or fully compensated.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-07",
		surface: "planning",
		name: "Sealed planning sections with peer approval",
		problem: "Any surface with scope write access can replace an agreed planning section, because an approved version is indistinguishable from a draft.",
		types: ["PlanningSectionSeal", "PlanningSealApproval"],
		states: ["requested", "sealed", "rejected", "unsealed"],
		transitions: ["requested->sealed when a peer approves the version that is still standing", "requested->rejected when a peer rejects or the standing version changed", "sealed->unsealed when a peer or operator releases the seal with a reason"],
		store: "postgres:planning_section_seals",
		derived: [],
		idempotencyKey: "scope + doc + section + sealedVersion",
		events: ["planning.seal.requested", "planning.seal.sealed", "planning.seal.released"],
		authz: "The writer of the sealed version cannot approve its own seal; writes to a sealed section are refused for everyone until release.",
		degradation: "If seal state cannot be read, writes to documents that have any seal are refused as unverified.",
		acceptance: [
			"Given a sealed section, when another agent writes it with the correct version, then the write is refused and names the seal.",
			"Given the section changes while approval is pending, when the peer approves, then the seal is rejected.",
			"Given the author approves its own request, then it is refused.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-08",
		surface: "planning",
		name: "Programme phase edges gating the estate frontier",
		problem: "programme_frontier never reads the programme graph's own dependency edges, so member work whose programme phase is still blocked is reported ready.",
		types: ["PlanningProgrammeNodeGate", "PlanningProgrammeHeldMember"],
		states: ["blocked", "open", "landed"],
		transitions: ["blocked->open when every predecessor programme node has all its member loops landed", "open->landed when every member loop registered for the node has all nodes terminal", "open->blocked when a predecessor gains a member that is not landed", "landed->open when a member registered for the node has an unfinished node"],
		store: "postgres:planning_programme_gates",
		derived: ["dragonfly:estate frontier cache"],
		idempotencyKey: "programmeId + nodeId",
		events: ["planning.programme.node_opened", "planning.programme.node_landed", "planning.programme.node_blocked"],
		authz: "Derived by the server from programme edges, standing memberships and member node states; no caller may set a state, and hidden members are counted, not named.",
		degradation: "When memberships or a member graph cannot be read the node stays blocked and the frontier says why.",
		acceptance: [
			"Given programme node B depends on A and A is unfinished, when the frontier is read, then B's member nodes are listed as held, not ready.",
			"Given the last node of A's members becomes terminal, then B opens once.",
			"Given a predecessor has no registered member, then B stays blocked and names it.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-09",
		surface: "planning",
		name: "Programme baseline with approved scope changes",
		problem: "Any granted surface can add or retract a programme member at once, so a programme can be made to look landed by dropping unfinished loops, with no baseline to compare against.",
		types: ["PlanningProgrammeBaseline", "PlanningProgrammeScopeChange"],
		states: ["drafted", "baselined", "change_pending", "superseded"],
		transitions: ["drafted->baselined when a peer or operator approves the captured member and edge set", "baselined->change_pending when the standing memberships or edges differ from the baseline", "change_pending->superseded when a peer approves a new baseline revision", "change_pending->baselined when the standing set returns to the baseline"],
		store: "postgres:planning_programme_baselines",
		derived: [],
		idempotencyKey: "programmeId + revision",
		events: ["planning.baseline.approved", "planning.baseline.drifted", "planning.baseline.superseded"],
		authz: "The surface that drafted or changed membership cannot approve the revision; programme repository must be granted.",
		degradation: "If the membership chain cannot be read the baseline is left unchanged and reported as unverified.",
		acceptance: [
			"Given a baselined programme, when an unfinished member is removed, then the programme shows change pending and is not reported landed.",
			"Given the remover approves its own change, then it is refused.",
			"Given two changes race an approval, when the set no longer matches what was reviewed, then approval is refused.",
		],
		dependsOn: ["CF-PLANNING-08"],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-10",
		surface: "planning",
		name: "Versioned subgraph templates with supersede review",
		problem: "The newest publish of a library name silently replaces the template from any surface, older revisions cannot be instantiated and a bad template cannot be withdrawn.",
		types: ["PlanningTemplateRevision", "PlanningTemplateReview"],
		states: ["proposed", "active", "superseded", "rejected", "withdrawn"],
		transitions: ["proposed->active when the source graph is converged and either the name is new or a peer approves", "proposed->rejected when a peer rejects the revision", "active->superseded when a later revision of the name becomes active", "superseded->active when the owner or an operator rolls back to it", "active->withdrawn when the owner or an operator withdraws it", "superseded->withdrawn when the owner or an operator withdraws it"],
		store: "postgres:planning_template_revisions",
		derived: [],
		idempotencyKey: "name + content digest",
		events: ["planning.template.published", "planning.template.activated", "planning.template.withdrawn"],
		authz: "A surface may propose any name; replacing a name published by another surface needs that owner's or an operator's approval.",
		degradation: "Without the ledger convergence cannot be proven and the revision stays proposed.",
		acceptance: [
			"Given a template owned by one surface, when another publishes the same name, then the old revision stays active until approved.",
			"Given a withdrawn revision, when instantiate names it, then it is refused.",
			"Given two publishes of identical content race, then one revision exists.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-11",
		surface: "planning",
		name: "Template instantiation lineage and outcome scorecard",
		problem: "Instantiating a subgraph registers a graph and records nothing about its template, so which loops came from a template and whether they succeeded is unanswerable.",
		types: ["PlanningTemplateInstantiation", "PlanningTemplateScore"],
		states: ["instantiated", "running", "landed", "failed", "abandoned"],
		transitions: ["instantiated->running when any node of the new graph leaves pending", "running->landed when every node is terminal and none failed or was canceled", "running->failed when the graph is terminal with a failed node", "instantiated->abandoned when no node moves within the sweep window", "running->abandoned when the graph is canceled"],
		store: "postgres:planning_template_instantiations",
		derived: ["databend:template outcome rollup"],
		idempotencyKey: "target graphId",
		events: ["planning.template.instantiated", "planning.template.outcome_recorded"],
		authz: "Created by the server inside instantiation under the caller's surface; scorecards count but never name ungranted repositories.",
		degradation: "If the lineage write fails the graph registration is still reported and a sweep backfills lineage from the pending create.",
		acceptance: [
			"Given three loops from one revision, when two land and one fails, then the scorecard reads two landed, one failed.",
			"Given the service dies between registration and lineage write, when the sweep runs, then one lineage record exists.",
			"Given a repeated instantiate of an existing graph id, then no second record is made.",
		],
		dependsOn: ["CF-PLANNING-10"],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-12",
		surface: "planning",
		name: "Open blocker findings holding node landing",
		problem: "A node can land on any stored event while critical or high verdict findings against its graph are still open or reopened.",
		types: ["PlanningBlockerHold", "PlanningBlockerWaiver"],
		states: ["clear", "blocking", "waived"],
		transitions: ["clear->blocking when a critical or high finding for the graph is open or reopened", "blocking->clear when each such finding is verified or dismissed", "blocking->waived when a peer or operator waives the remaining findings", "waived->blocking when a waiver expires or a new blocker is recorded", "waived->clear when each finding is verified or dismissed"],
		store: "postgres:planning_blocker_holds",
		derived: [],
		idempotencyKey: "graphId + nodeId",
		events: ["planning.blocker.raised", "planning.blocker.cleared", "planning.blocker.waived"],
		authz: "The server derives blocking state from the verdict fold; the surface that wrote the fix cannot waive its finding.",
		degradation: "Under enforce a verdict read that fails or is truncated refuses the landing; under shadow it is reported only.",
		acceptance: [
			"Given an open high finding, when a landing transition is emitted under enforce, then it is refused naming the finding.",
			"Given the finding is verified by re-review, when the landing is retried, then it is accepted.",
			"Given a finding is recorded concurrently with a landing, then either the landing is refused or the hold records the late finding.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-13",
		surface: "planning",
		name: "Verdict provenance beyond the single chain read cap",
		problem: "All verdict records share one ledger chain read in one bounded window, so once it is exceeded every verdict_record and verdict_trace call fails permanently.",
		types: ["PlanningVerdictNode", "PlanningVerdictMigration"],
		states: ["open", "fixed", "verified", "reopened", "dismissed"],
		transitions: ["open->fixed when a fix names the finding", "fixed->verified when a re-review resolves it", "fixed->reopened when a re-review finds it unresolved", "reopened->fixed when a new fix names it", "open->dismissed when a re-review dismisses it", "fixed->dismissed when a re-review dismisses it", "reopened->dismissed when a re-review dismisses it"],
		store: "postgres:planning_verdict_findings",
		derived: ["timescale:events"],
		idempotencyKey: "finding ref",
		events: ["planning.verdict.recorded", "planning.verdict.imported"],
		authz: "Recording needs the named graph or PR repository granted; history import runs as the server; a trace hides ungranted nodes and does not bridge them.",
		degradation: "If the index is down recording is refused rather than written to the old chain only.",
		acceptance: [
			"Given more records than the old cap, when a new finding is recorded and traced, then both succeed.",
			"Given the import is interrupted, when it resumes, then no finding is duplicated or downgraded.",
			"Given two fixes for one finding arrive together, then both are linked and the status moves once.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-14",
		surface: "planning",
		name: "Typed landing receipt policy per graph",
		problem: "A landing receipt may be any stored non-transition event of the graph, including a failed check or an unrelated note, so the evidence requirement proves almost nothing.",
		types: ["PlanningReceiptPolicy", "PlanningReceiptRejection"],
		states: ["draft", "shadow", "enforced", "retired"],
		transitions: ["draft->shadow when a peer approves the accepted actions", "shadow->enforced when an operator enables it and no rejection was recorded in shadow since the last edit", "enforced->shadow when an operator relaxes it", "shadow->retired when an operator retires it"],
		store: "postgres:planning_receipt_policies",
		derived: [],
		idempotencyKey: "graphId + policy digest",
		events: ["planning.receipt_policy.approved", "planning.receipt_policy.enforced", "planning.receipt_policy.rejected_receipt"],
		authz: "A graph's claimant cannot approve or relax the policy that judges its own landings.",
		degradation: "A policy that cannot be read refuses landing under an enforced graph and leaves shadow graphs unchanged.",
		acceptance: [
			"Given a policy requiring a passed verification event from another surface, when a landing cites a note, then it is refused with the rule.",
			"Given a qualifying receipt, then the landing is accepted.",
			"Given the policy is edited while a landing is judged, then the landing is judged by one whole revision.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-15",
		surface: "planning",
		name: "Continuum store divergence repair cases",
		problem: "A Databend continuum head that contradicts the event history is warned about once per process and never tracked or repaired, so the node stays diverged indefinitely.",
		types: ["PlanningDivergenceCase", "PlanningDivergenceRepair"],
		states: ["detected", "under_review", "repairing", "resolved", "accepted"],
		transitions: ["detected->under_review when an operator takes the case", "under_review->repairing when an operator approves a repair method", "repairing->resolved when a fresh report shows the store agrees with the history", "repairing->under_review when the report still shows divergence", "under_review->accepted when an operator records why the difference stands", "detected->resolved when a later report shows agreement", "resolved->detected when a later report contradicts the history again"],
		store: "postgres:planning_divergence_cases",
		derived: ["greptime:open divergence count"],
		idempotencyKey: "graphId + nodeId",
		events: ["planning.divergence.opened", "planning.divergence.resolved", "planning.divergence.accepted"],
		authz: "Cases are opened by the server; only an operator may approve a repair, which appends and never rewrites existing rows.",
		degradation: "While a store is unavailable the case stays in its state; unavailability alone never opens or closes one.",
		acceptance: [
			"Given an extra Databend row, when the node syncs, then one case opens even after restarts.",
			"Given an approved repair, when the next report agrees, then the case resolves.",
			"Given the repair fails midway, then the case returns to review with the store unchanged or only appended to.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-16",
		surface: "planning",
		name: "Gate questions bound to gated nodes",
		problem: "A node entering gated carries only the literal question human_needed and raises no HTIL question, so the gate has no answerable item and its answer is not bound to the node.",
		types: ["PlanningGateQuestion", "PlanningGateDecision"],
		states: ["pending", "asked", "approved", "rejected", "obsolete"],
		transitions: ["pending->asked when the question is stored for the gated node", "asked->approved when an HTIL answer approves it", "asked->rejected when an HTIL answer rejects it", "asked->obsolete when the node left the gate or a newer gate sequence opened", "pending->obsolete when the node left the gate before the question was stored"],
		store: "postgres:planning_gate_questions",
		derived: [],
		idempotencyKey: "graphId + nodeId + gateSeq",
		events: ["planning.gate.asked", "planning.gate.answered", "planning.gate.obsoleted"],
		authz: "The question is raised by the server; only an operator-attributed HTIL answer decides it, and it never moves the node by itself.",
		degradation: "If the HTIL bus is unavailable the record stays pending and the sweep retries.",
		acceptance: [
			"Given a node enters gated, when observed, then exactly one question naming the node is pending for the operator.",
			"Given the node is replayed, then no duplicate question is raised.",
			"Given an answer arrives after the node left the gate, then the record is obsolete and nothing is approved.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-PLANNING-17",
		surface: "planning",
		name: "Typed graph document revisions and diff",
		problem: "The substrate.graph validator and diff are library code no service endpoint calls, so a plan graph cannot be validated, stored as a revision or compared between runs.",
		types: ["PlanningGraphDocumentRevision", "PlanningGraphDocumentDiff"],
		states: ["submitted", "valid", "invalid", "superseded"],
		transitions: ["submitted->valid when validation passes and the content hash is computed by the server", "submitted->invalid when any validation layer reports errors", "valid->superseded when a later valid revision of the graph id is stored"],
		store: "postgres:planning_graph_documents",
		derived: [],
		idempotencyKey: "graphId + contentHash",
		events: ["planning.graph_document.accepted", "planning.graph_document.rejected"],
		authz: "Writing needs the graph's repository granted; text in documents is redacted before storage and a diff is read under the same gate.",
		degradation: "Without the index submission answers unavailable; validation errors are returned whether or not storage is up.",
		acceptance: [
			"Given two revisions of a plan, when diffed, then added, removed and changed node ids are returned.",
			"Given a document with a dependency cycle, when submitted, then it is invalid and names the cycle.",
			"Given two identical documents differing only in meta are submitted at once, then one revision exists.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<PlanningTypes>[];
