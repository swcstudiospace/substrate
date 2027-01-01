/** Governance surface of the Continuum data plane catalogue: court rulings, gate precedent, human decisions, handoffs, boards, artefacts, cards and completion gates. */
import type { FeatureSpec } from "./spec.ts";

export interface GovernanceRulingFollowThrough {
	readonly scope: string;
	readonly caseId: string;
	readonly outcome: string;
	readonly precedentEntryId: string | null;
	readonly losingRefs: readonly string[];
	readonly contradictedNodes: readonly string[];
}
export interface GovernanceLosingClaim {
	readonly ref: string;
	readonly disposition: "superseded" | "retained_with_reason" | "node_corrected" | "pending";
	readonly evidenceId: string | null;
}
export interface GovernanceRulingAppeal {
	readonly scope: string;
	readonly caseId: string;
	readonly rulingDigest: string;
	readonly appellant: string;
	readonly grounds: string;
	readonly newEvidenceIds: readonly string[];
}
export interface GovernanceRehearing {
	readonly appealId: string;
	readonly ruledBy: string;
	readonly outcome: "affirmed" | "overturned";
	readonly replacementPrecedentId: string | null;
}
export interface GovernancePrecedentRatification {
	readonly fingerprint: string;
	readonly answer: string;
	readonly questionIds: readonly string[];
	readonly answeredBy: readonly string[];
	readonly ratifiedBy: string | null;
}
export interface GovernanceRulerAttestation {
	readonly questionId: string;
	readonly authenticatedSurface: string;
	readonly claimedAnsweredBy: string;
	readonly isOperator: boolean;
}
export interface GovernanceRulingWithdrawal {
	readonly questionId: string;
	readonly fingerprint: string;
	readonly withdrawnBy: string;
	readonly reason: string;
	readonly replacementQuestionId: string | null;
}
export interface GovernancePrecedentReliance {
	readonly graphId: string;
	readonly nodeId: string | null;
	readonly appliedEventId: string;
	readonly disposition: "reaffirmed" | "reasked" | "waived" | "pending";
}
export interface GovernanceAnswerDelivery {
	readonly questionId: string;
	readonly answerDigest: string;
	readonly project: string;
	readonly graphId: string;
	readonly nodeId: string | null;
	readonly askerQuestionId: string;
}
export interface GovernanceDeliveryReceipt {
	readonly deliveryKey: string;
	readonly eventId: string | null;
	readonly consumedBy: string | null;
	readonly attempts: number;
}
export interface GovernanceExpiredDecision {
	readonly questionId: string;
	readonly askers: readonly string[];
	readonly blocking: boolean;
	readonly defaultAnswer: string | null;
	readonly expiredAt: string;
}
export interface GovernanceExpiryDisposition {
	readonly questionId: string;
	readonly choice: "reask" | "accept_default" | "abandon";
	readonly decidedBy: string;
	readonly successorQuestionId: string | null;
}
export interface GovernanceBoardCloseout {
	readonly board: string;
	readonly graphId: string;
	readonly owner: string;
	readonly entriesAtPlan: readonly string[];
	readonly destination: string | null;
}
export interface GovernanceBoardPromotion {
	readonly board: string;
	readonly sourceEntryId: string;
	readonly destinationEntryId: string | null;
	readonly outcome: string;
}
export interface GovernanceBoardTodo {
	readonly board: string;
	readonly entryId: string;
	readonly claimant: string | null;
	readonly claimExpiresAt: string | null;
}
export interface GovernanceTodoCarryover {
	readonly entryId: string;
	readonly destinationGraphId: string;
	readonly destinationEntryId: string | null;
}
export interface GovernanceDodObligation {
	readonly handoffId: string;
	readonly graphId: string;
	readonly nodeId: string;
	readonly receiver: string;
	readonly packetEventId: string;
}
export interface GovernanceDodLineVerdict {
	readonly line: string;
	readonly status: "evidenced" | "waived" | "unmet";
	readonly evidenceEventIds: readonly string[];
	readonly judgedBy: string | null;
}
export interface GovernanceStrandedHandoff {
	readonly handoffId: string;
	readonly eventId: string;
	readonly sender: string;
	readonly receiver: string;
	readonly reason: string;
	readonly leaseReleased: boolean;
}
export interface GovernanceHandoffReissue {
	readonly originalHandoffId: string;
	readonly replacementHandoffId: string;
	readonly acknowledgedEventId: string | null;
}
export interface GovernanceForcedCompletion {
	readonly graphId: string;
	readonly nodeId: string;
	readonly releaseEventId: string;
	readonly forcedBy: string | null;
	readonly evictedHolder: string | null;
	readonly linearRef: string | null;
}
export interface GovernanceForceRatification {
	readonly releaseEventId: string;
	readonly ratifiedBy: string;
	readonly reason: string;
	readonly trackerState: string | null;
}
export interface GovernancePendingApproval {
	readonly graphId: string;
	readonly nodeId: string;
	readonly linearRef: string;
	readonly holder: string;
	readonly dodDigest: string;
	readonly refusalReason: "dod-unavailable" | "dod-refused";
}
export interface GovernanceApprovalAttempt {
	readonly attempt: number;
	readonly at: string;
	readonly trackerState: string | null;
	readonly result: string;
}
export interface GovernanceMirrorRepair {
	readonly graphId: string;
	readonly nodeId: string;
	readonly target: "linear" | "notion";
	readonly op: string;
	readonly leaseEpoch: number;
}
export interface GovernanceMirrorAttempt {
	readonly attempt: number;
	readonly at: string;
	readonly reason: string | null;
}
export interface GovernanceArtefactHold {
	readonly scope: string;
	readonly digest: string;
	readonly bytes: number;
	readonly retainUntil: string | null;
	readonly referencedBy: readonly string[];
}
export interface GovernanceArtefactReclaim {
	readonly scope: string;
	readonly digest: string;
	readonly approvedBy: string;
	readonly bytesFreed: number;
}
export interface GovernanceFixReview {
	readonly fixRef: string;
	readonly findingRefs: readonly string[];
	readonly fixer: string;
	readonly reviewer: string | null;
	readonly dueAt: string | null;
}
export interface GovernanceFixVerdict {
	readonly reReviewRef: string;
	readonly outcome: "resolved" | "unresolved" | "dismissed";
	readonly independent: boolean;
}
export interface GovernanceCardSkillReview {
	readonly surface: string;
	readonly memoryId: string;
	readonly contentDigest: string;
	readonly reviewer: string | null;
}
export interface GovernanceCardRevision {
	readonly surface: string;
	readonly revision: number;
	readonly skillIds: readonly string[];
	readonly digest: string;
	readonly signature: string | null;
}

export interface GovernanceTypes {
	GovernanceRulingFollowThrough: GovernanceRulingFollowThrough;
	GovernanceLosingClaim: GovernanceLosingClaim;
	GovernanceRulingAppeal: GovernanceRulingAppeal;
	GovernanceRehearing: GovernanceRehearing;
	GovernancePrecedentRatification: GovernancePrecedentRatification;
	GovernanceRulerAttestation: GovernanceRulerAttestation;
	GovernanceRulingWithdrawal: GovernanceRulingWithdrawal;
	GovernancePrecedentReliance: GovernancePrecedentReliance;
	GovernanceAnswerDelivery: GovernanceAnswerDelivery;
	GovernanceDeliveryReceipt: GovernanceDeliveryReceipt;
	GovernanceExpiredDecision: GovernanceExpiredDecision;
	GovernanceExpiryDisposition: GovernanceExpiryDisposition;
	GovernanceBoardCloseout: GovernanceBoardCloseout;
	GovernanceBoardPromotion: GovernanceBoardPromotion;
	GovernanceBoardTodo: GovernanceBoardTodo;
	GovernanceTodoCarryover: GovernanceTodoCarryover;
	GovernanceDodObligation: GovernanceDodObligation;
	GovernanceDodLineVerdict: GovernanceDodLineVerdict;
	GovernanceStrandedHandoff: GovernanceStrandedHandoff;
	GovernanceHandoffReissue: GovernanceHandoffReissue;
	GovernanceForcedCompletion: GovernanceForcedCompletion;
	GovernanceForceRatification: GovernanceForceRatification;
	GovernancePendingApproval: GovernancePendingApproval;
	GovernanceApprovalAttempt: GovernanceApprovalAttempt;
	GovernanceMirrorRepair: GovernanceMirrorRepair;
	GovernanceMirrorAttempt: GovernanceMirrorAttempt;
	GovernanceArtefactHold: GovernanceArtefactHold;
	GovernanceArtefactReclaim: GovernanceArtefactReclaim;
	GovernanceFixReview: GovernanceFixReview;
	GovernanceFixVerdict: GovernanceFixVerdict;
	GovernanceCardSkillReview: GovernanceCardSkillReview;
	GovernanceCardRevision: GovernanceCardRevision;
}

export const GOVERNANCE_FEATURES = [
	{
		id: "CF-GOVERNANCE-01",
		surface: "governance",
		name: "Court Ruling Follow-Through",
		problem: "A ruling marks the case ruled and may write a precedent, but the losing claim stops being marked disputed, loop claims never touch the node and a failed precedent write cannot be retried.",
		types: ["GovernanceRulingFollowThrough", "GovernanceLosingClaim"],
		states: ["ruled", "precedent_missing", "applying", "settled", "overdue"],
		transitions: ["ruled->applying when the ruled case entry was written by court_rule under the reserved court: subjects, or an operator confirms its ruling digest, and its precedent decision entry exists", "ruled->precedent_missing when the ruling is trusted the same way, enforce mode is on and no decision with subject court:precedent:<case> exists", "precedent_missing->applying when the server writes and reads back that decision", "applying->settled when every losing memory entry is superseded or retained with a reason and every contradicted node has the ruled state", "applying->overdue when the follow-through window passes with a pending losing claim", "overdue->settled when the last pending claim gets a verified disposition"],
		store: "postgres:governance_ruling_followthroughs",
		derived: ["dragonfly:governance:disputed:{scope}"],
		idempotencyKey: "scope + case id + ruling digest",
		events: ["governance.ruling.tracked", "governance.ruling.precedent_repaired", "governance.ruling.settled", "governance.ruling.overdue"],
		authz: "The memory gate refuses court:case: and court:precedent: subjects from every write but court_file and court_rule; the court.ruled note is only a hint to read the case, and a case written before the reservation needs an operator's confirmation; a scope writer dispositions a claim; retaining a losing claim in force needs an operator.",
		degradation: "With the index down nothing settles; the case stays ruled and the losing claim stays listed as pending.",
		acceptance: [
			"Given a ruling that upholds claim 0, when claim 1 is still in force, then readers see it marked as overruled by that case until it is dispositioned.",
			"Given the precedent write was refused at ruling time, when swept after the gate recovers, then exactly one decision is written although court_rule itself answers already ruled.",
			"Given a loop claim was overruled, when the node still reports the losing state at the window end, then the record is overdue rather than settled.",
			"Given a scope writer writes a case entry saying ruled through memory_write, when submitted, then it is refused and no follow-through applies.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-02",
		surface: "governance",
		name: "Court Ruling Appeal and Rehearing",
		problem: "A ruled case refuses any second ruling and filing the same claims and question returns the old case, so a wrong ruling stays precedent with no way to reopen it.",
		types: ["GovernanceRulingAppeal", "GovernanceRehearing"],
		states: ["lodged", "accepted", "rejected", "affirmed", "overturned"],
		transitions: ["lodged->accepted when an operator other than the appellant admits it and every cited memory entry was created by the index after the ruling", "lodged->rejected when an operator declines it or no cited memory entry postdates the ruling", "accepted->affirmed when an operator rules the same outcome with a reason", "accepted->overturned when an operator rules a different outcome and the replacement decision supersedes the precedent entry"],
		store: "postgres:governance_appeals",
		derived: [],
		idempotencyKey: "scope + case id + ruling digest + appellant",
		events: ["governance.appeal.lodged", "governance.appeal.accepted", "governance.appeal.rejected", "governance.appeal.affirmed", "governance.appeal.overturned"],
		authz: "A surface that can write the scope lodges, only against a case whose CF-GOVERNANCE-01 record is past ruled, so a hand-written case entry cannot be appealed into a precedent; only an operator other than the appellant admits and rehears.",
		degradation: "If the precedent cannot be superseded the appeal stays accepted and the old ruling remains labelled under appeal.",
		acceptance: [
			"Given new evidence after a ruling, when an appeal is overturned, then recall serves the replacement decision and not the old precedent.",
			"Given an appeal citing only evidence older than the ruling, when admitted, then it is rejected.",
			"Given two operators rehear one accepted appeal at once, then one outcome is stored and the other call gets a conflict.",
		],
		dependsOn: ["CF-GOVERNANCE-01"],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-03",
		surface: "governance",
		name: "Attested Gate Precedent Ratification",
		problem: "With routing off the answerer name is taken from the request body and two unanimous answers from any surface make a precedent binding.",
		types: ["GovernancePrecedentRatification", "GovernanceRulerAttestation"],
		states: ["candidate", "attested", "ratified", "contested", "lapsed"],
		transitions: ["candidate->attested when every cited answer's reserved, server-written loop.htil.answer note carries the authenticated surface it names as answerer, or an operator confirms that answer through this record", "candidate->contested when that note was emitted by a different surface than the named answerer", "attested->ratified when an operator who is not the only answerer approves the shape", "ratified->contested when a later attested answer of the same fingerprint disagrees", "ratified->lapsed when the newest ruling is older than the precedent age limit", "contested->attested when the disagreeing or misattributed answer is withdrawn"],
		store: "postgres:governance_precedent_ratifications",
		derived: [],
		idempotencyKey: "question fingerprint + normalised answer",
		events: ["governance.precedent.attested", "governance.precedent.ratified", "governance.precedent.contested", "governance.precedent.lapsed"],
		authz: "The server attests from stored events; only an operator ratifies; readers see precedent only within their repository grants.",
		degradation: "If the ledger cannot show who emitted an answer (CLI or anonymous writes) the shape stays candidate, served as advisory only, until an operator confirms it.",
		acceptance: [
			"Given two answers one surface submitted under an operator name, when evaluated, then the precedent is contested and advisory.",
			"Given an unratified unanimous pair, when gate_precedent is asked, then the recommendation is ask.",
			"Given a disagreeing answer lands while an operator ratifies, then the compare-and-swap leaves it contested.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-04",
		surface: "governance",
		name: "Gate Ruling Withdrawal and Reliance Recall",
		problem: "An answered question cannot be withdrawn or corrected and nothing reads the recorded precedent applications, so loops that relied on a mistaken ruling are never told.",
		types: ["GovernanceRulingWithdrawal", "GovernancePrecedentReliance"],
		states: ["requested", "withdrawn", "rejected", "notifying", "closed"],
		transitions: ["requested->withdrawn when an operator approves and the question is answered", "requested->rejected when the question is not answered or the operator declines", "withdrawn->notifying when gate.precedent.applied events cite the question", "withdrawn->closed when no applied event cites it", "notifying->closed when every relying graph has reaffirmed, reasked, been waived or is terminal"],
		store: "postgres:governance_ruling_withdrawals",
		derived: ["dragonfly:governance:withdrawn:{fingerprint}"],
		idempotencyKey: "question id + answer digest",
		events: ["governance.ruling_withdrawal.requested", "governance.ruling_withdrawal.applied", "governance.ruling_withdrawal.reliance_flagged", "governance.ruling_withdrawal.closed"],
		authz: "Any asker or the answerer requests; only an operator approves or waives; the relying graph's claimant dispositions its own reliance.",
		degradation: "If the applied events cannot be read the record stays withdrawn: precedent already excludes the answer and notification retries.",
		acceptance: [
			"Given a withdrawn answer, when gate_precedent is asked for that shape, then it no longer counts toward any match.",
			"Given three loops applied it, when withdrawn, then each is flagged once even if the sweep runs twice.",
			"Given a loop records an application concurrently with the withdrawal, then the next sweep flags it before the record can close.",
		],
		dependsOn: ["CF-GOVERNANCE-03"],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-05",
		surface: "governance",
		name: "Deduplicated Asker Answer Delivery",
		problem: "A repeat ask attaches another graph to an open question, but the answer event names only the first asker, so the attached graphs never receive it.",
		types: ["GovernanceAnswerDelivery", "GovernanceDeliveryReceipt"],
		states: ["owed", "delivered", "consumed", "failed", "moot"],
		transitions: ["owed->delivered when an answer event naming that asker's graph and node is stored", "owed->failed when the ledger refuses past the retry budget", "failed->delivered when a later retry stores the event", "delivered->consumed when the asking node's lease holder or an operator acknowledges it through this record", "owed->moot when the asking graph is terminal", "delivered->moot when the graph ends without citing it"],
		store: "postgres:governance_answer_deliveries",
		derived: ["dragonfly:governance:answers:{graph_id}"],
		idempotencyKey: "question id + asker graph + asker question id",
		events: ["governance.answer_delivery.owed", "governance.answer_delivery.delivered", "governance.answer_delivery.consumed", "governance.answer_delivery.failed"],
		authz: "The server derives deliveries from the askers list in htil_questions; only the asking node's lease holder or an operator acknowledges a delivery, and reads follow repository scope.",
		degradation: "While the ledger is down deliveries stay owed and are retried; the answer remains readable from the bus.",
		acceptance: [
			"Given three graphs asked one shape, when it is answered, then each graph gets one delivery carrying the answer.",
			"Given the answer row was saved but its event emit failed, when swept, then the delivery is emitted without answering again.",
			"Given an asker attaches while the answer is being written, then it receives a delivery or a refusal, never silence.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-06",
		surface: "governance",
		name: "Expired Blocking Question Disposition",
		problem: "An expired question is terminal and its default is never applied, so a blocked graph is left waiting with no owner and no link to a reasked question.",
		types: ["GovernanceExpiredDecision", "GovernanceExpiryDisposition"],
		states: ["orphaned", "claimed", "reasked", "defaulted", "abandoned"],
		transitions: ["orphaned->claimed when an operator, or the surface holding the lease of an asking node, takes the expired blocking question", "claimed->orphaned when the claim window passes with no decision", "claimed->reasked when a new open question with the same fingerprint carries every live asker", "claimed->defaulted when an operator accepts the recorded default with a reason", "claimed->abandoned when every asking graph is terminal or an operator closes it", "orphaned->abandoned when every node of every asking graph is terminal in the index"],
		store: "postgres:governance_expired_decisions",
		derived: [],
		idempotencyKey: "expired question id",
		events: ["governance.expired_question.opened", "governance.expired_question.claimed", "governance.expired_question.reasked", "governance.expired_question.defaulted", "governance.expired_question.abandoned"],
		authz: "An asking node's lease holder claims and reasks; only an operator accepts a default or abandons while an asking graph is live.",
		degradation: "A bus that cannot be read creates no record; nothing is ever answered or defaulted automatically.",
		acceptance: [
			"Given a blocking question expires, when swept, then one orphaned record lists every asker.",
			"Given two askers claim at once, then one holds it and the other is refused.",
			"Given the question has no default, when an operator tries to accept the default, then it is refused.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-07",
		surface: "governance",
		name: "Blackboard Close-Out Obligation",
		problem: "Board entries are hidden when the programme graph goes terminal and only a voluntary blackboard_close promotes them, so a forgotten close loses the programme's decisions.",
		types: ["GovernanceBoardCloseout", "GovernanceBoardPromotion"],
		states: ["open", "due", "promoting", "closed", "missed"],
		transitions: ["open->due when at most one node of the programme graph is not terminal, its registration expires within the notice window, or the board owner starts a close-out", "open->missed when the graph goes terminal with unpromoted entries before the board was due", "due->promoting when the registered board owner or an operator names a destination they may write", "promoting->closed when the server reads back a destination entry for every planned source entry and has then written the closed marker", "promoting->due when a promotion fails or an entry arrived after the plan", "due->missed when the graph is terminal with unpromoted entries", "missed->promoting when an operator re-registers the graph lifetime and names a destination", "open->closed when the board owner or an operator has already closed the board out", "due->closed when the board owner or an operator has already closed the board out"],
		store: "postgres:governance_board_closeouts",
		derived: [],
		idempotencyKey: "board scope + graph registration epoch",
		events: ["governance.board_closeout.due", "governance.board_closeout.promoted", "governance.board_closeout.closed", "governance.board_closeout.missed"],
		authz: "The scope registry's board owner or an operator supplies the destination and runs the promotion; the server only detects and verifies, and a closed marker posted by anyone else does not close the record.",
		degradation: "If memory writes are refused or the index is down the obligation stays due and the graph end is reported as at risk.",
		acceptance: [
			"Given a board with decisions and one open node, when the owner closes out, then each decision exists at the destination once.",
			"Given a post lands between planning and the closed marker, then the close-out returns to due and promotes it too.",
			"Given the graph went terminal first, when swept, then the board is recorded missed with the count of hidden entries.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-08",
		surface: "governance",
		name: "Blackboard Todo Claim and Carry-Over",
		when: ["claim a todo on the shared task list", "carry unfinished todos over to the next session"],
		problem: "A board todo has no claimant, so two agents can do the same item, and close-out drops every unfinished todo.",
		types: ["GovernanceBoardTodo", "GovernanceTodoCarryover"],
		states: ["open", "claimed", "done", "carried", "dropped"],
		transitions: ["open->claimed when a board writer claims a todo entry that is in force", "claimed->open when the claim expires or the claimant releases it", "claimed->done when the board owner, an operator or a surface other than the claimant confirms the claimant's completion report under an unexpired claim", "open->carried when the owner names a registered destination graph and the copy is verified", "claimed->carried when the board is closing and the owner names a destination graph", "open->dropped when the owner drops it with a reason"],
		store: "postgres:governance_board_todos",
		derived: [],
		idempotencyKey: "board scope + todo entry id",
		events: ["governance.board_todo.claimed", "governance.board_todo.released", "governance.board_todo.done", "governance.board_todo.carried", "governance.board_todo.dropped"],
		authz: "Board writers claim; the claimant reports and releases; only the board owner, an operator or another surface confirms done, so a claimant cannot close its own item; the owner or an operator carries or drops.",
		degradation: "Without the index no claim is granted; board reads continue and show claim status as unknown.",
		acceptance: [
			"Given two agents claim one todo, then exactly one claim succeeds.",
			"Given an unfinished todo at close-out, when the owner carries it, then the destination board has one copy linked to its source.",
			"Given a claim lapses, when the old claimant reports done, or a live claimant confirms its own report, then it is refused.",
		],
		dependsOn: ["CF-GOVERNANCE-07"],
		phase: 166,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-09",
		surface: "governance",
		name: "Handoff Definition of Done Carry-Through",
		when: ["did the handed off task meet its definition of done"],
		problem: "A signed packet states the Definition of Done line by line, but graph completion never reads it, so the receiver can complete the node with every line ignored.",
		types: ["GovernanceDodObligation", "GovernanceDodLineVerdict"],
		states: ["pending", "accepted", "evidenced", "breached", "waived"],
		transitions: ["pending->accepted when the index shows the named receiver holding the node lease or the receiver accepts through this record", "accepted->evidenced when the sender, an operator or another surface than the receiver has judged every line evidenced or waived", "accepted->breached when the index shows the node completed with a line not so judged", "breached->evidenced when a surface other than the receiver later judges every missing line evidenced or waived", "pending->waived when a newer signature-verified packet from the same sender for the node replaces this one", "accepted->waived when the sender or an operator waives the whole obligation with a reason"],
		store: "postgres:governance_dod_obligations",
		derived: [],
		idempotencyKey: "graph id + node id + handoff id",
		events: ["governance.handoff_dod.opened", "governance.handoff_dod.evidenced", "governance.handoff_dod.breached", "governance.handoff_dod.waived"],
		authz: "The receiver cites evidence for each line as a pointer only; a line counts when judged by the sender, an operator or another surface, never by the receiver.",
		degradation: "If the packet signature cannot be verified no obligation is opened, and if cited evidence cannot be read no line is marked met.",
		acceptance: [
			"Given a packet with three lines, when the node completes with one unjudged, then the obligation is breached naming that line.",
			"Given the receiver writes matching events itself and judges its own line, then the judgement is refused and the line stays unmet.",
			"Given a packet whose signature does not verify, when observed, then no obligation is opened.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-10",
		surface: "governance",
		name: "Stranded Handoff Recovery",
		problem: "A stored packet releases the sender's lease even when unsigned or unverifiable, yet such a packet can never be acknowledged by its receiver.",
		types: ["GovernanceStrandedHandoff", "GovernanceHandoffReissue"],
		states: ["stranded", "reissuing", "reissued", "taken_over", "dismissed"],
		transitions: ["stranded->reissuing when the sender or an operator starts a reissue", "reissuing->reissued when a verified packet for the same node and receiver is stored", "reissuing->stranded when signing or storing fails", "stranded->taken_over when the named receiver holds the node lease", "reissued->taken_over when the index shows the receiver holding the node lease or a signature-verified acknowledgement from it is stored", "stranded->dismissed when the node is terminal or an operator dismisses it"],
		store: "postgres:governance_stranded_handoffs",
		derived: [],
		idempotencyKey: "packet event id",
		events: ["governance.handoff_stranded.detected", "governance.handoff_stranded.reissued", "governance.handoff_stranded.taken_over", "governance.handoff_stranded.dismissed"],
		authz: "A record opens only for a packet that does not verify and whose node the index shows unheld and unfinished; the sender reissues only its own packet; the receiver reads it; dismissal by others needs an operator.",
		degradation: "With no signing key configured the record stays stranded and says so; it never marks an unsigned packet verified.",
		acceptance: [
			"Given no signing key, when a handoff releases a lease, then a stranded record names the node and reason.",
			"Given the key is configured later, when the sender reissues, then the receiver can acknowledge the new packet.",
			"Given the receiver claims the node while a reissue is in flight, then the record ends taken_over and no second lease change happens.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-11",
		surface: "governance",
		name: "Forced Completion Ratification",
		problem: "A forced graph completion skips the Definition of Done gate and leaves the Linear issue untouched, with no reason recorded and no follow-up on the divergence.",
		types: ["GovernanceForcedCompletion", "GovernanceForceRatification"],
		states: ["unratified", "ratified", "reverted", "reconciled", "overdue"],
		transitions: ["unratified->ratified when a surface other than the forcing one records a reason", "unratified->reverted when the node is no longer completed", "unratified->overdue when the review window passes", "overdue->ratified when an operator records a reason", "ratified->reconciled when the linked tracker issue reads completed or cancelled or the node has no tracker link", "overdue->reverted when the node is no longer completed"],
		store: "postgres:governance_forced_completions",
		derived: [],
		idempotencyKey: "graph id + node id + lease epoch of the forced completion",
		events: ["governance.forced_completion.recorded", "governance.forced_completion.ratified", "governance.forced_completion.overdue", "governance.forced_completion.reconciled"],
		authz: "Recorded by the server inside graph_complete from its authenticated caller, never from a release note a client can write; ratified by a peer or operator, never by the forcing surface, and only by an operator when the forcer was anonymous.",
		degradation: "If the tracker cannot be read a ratified record stays ratified; it is never assumed reconciled.",
		acceptance: [
			"Given a forced completion of a Linear-linked node, when observed, then one unratified record names the evicted holder.",
			"Given the forcing surface ratifies it, then it is refused.",
			"Given the node is reclaimed before review, when swept, then the record is reverted.",
			"Given a client writes a warning that imitates a forced release, when observed, then no record is opened.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-12",
		surface: "governance",
		name: "Deferred Completion Approval Retry",
		problem: "When the completion connector is unavailable the node stays in review until the lease lapses and nothing retries or remembers that approval is still owed.",
		types: ["GovernancePendingApproval", "GovernanceApprovalAttempt"],
		states: ["waiting", "retrying", "approved", "rejected", "abandoned"],
		transitions: ["waiting->retrying when the backoff elapses and the holder still holds the node", "retrying->approved when Linear reads completed or the connector answers completed true", "retrying->waiting when the connector is unreachable or times out", "retrying->rejected when the connector refuses the evidence", "rejected->waiting when the holder submits new evidence", "waiting->abandoned when the holder loses the lease or the attempt budget is spent"],
		store: "postgres:governance_pending_approvals",
		derived: [],
		idempotencyKey: "graph id + node id + lease epoch",
		events: ["governance.completion_approval.queued", "governance.completion_approval.approved", "governance.completion_approval.rejected", "governance.completion_approval.abandoned"],
		authz: "The server queues from its own refused gated completion; only the lease holder amends evidence; the server retries under the same gate and fence; an operator may abandon.",
		degradation: "Retries back off while the connector is down and the review lease is extended only up to the attempt budget.",
		acceptance: [
			"Given the connector is down at completion, when it returns, then the node completes once without the agent resubmitting.",
			"Given another surface took the node meanwhile, when retried, then nothing is completed and the record is abandoned.",
			"Given a timeout after the connector moved the issue, when retried, then the tracker read approves without a second call.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-13",
		surface: "governance",
		name: "Claim Mirror Repair Queue",
		problem: "A failed Linear or Notion claim mirror write becomes one warning event and is never retried, so trackers keep showing a claim that is gone or miss one that exists.",
		types: ["GovernanceMirrorRepair", "GovernanceMirrorAttempt"],
		states: ["pending", "retrying", "repaired", "superseded", "dead"],
		transitions: ["pending->retrying when the backoff elapses", "retrying->repaired when the tracker accepts the write", "retrying->pending when the write fails inside the budget", "retrying->dead when the attempt budget is spent", "pending->superseded when the node's lease epoch has moved past the failed write", "retrying->superseded when the node's lease epoch moved during the attempt", "dead->retrying when an operator requeues it"],
		store: "postgres:governance_mirror_repairs",
		derived: [],
		idempotencyKey: "graph id + node id + target + op + lease epoch",
		events: ["governance.mirror_repair.queued", "governance.mirror_repair.repaired", "governance.mirror_repair.superseded", "governance.mirror_repair.dead"],
		authz: "The server queues from its own mirror failure path, never from mirror warning events a client can write, and writes only what the node's current lease in the index implies; only an operator requeues a dead item.",
		degradation: "Trackers being down never blocks claims; items accumulate with a bounded retry rate.",
		acceptance: [
			"Given a release mirror failed, when the tracker recovers, then the claim label is cleared exactly once.",
			"Given the node was claimed again before the retry, then the old release is superseded and the new claim is not erased.",
			"Given repeated failure, when the budget is spent, then the item is dead and listed for the operator.",
			"Given a client emits a forged mirror warning, when observed, then nothing is queued and no tracker is written.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-14",
		surface: "governance",
		name: "Artefact Retention and Reclaim",
		problem: "The artefact store has no expiry or delete, so scope and store-wide byte caps fill permanently and later puts are refused.",
		types: ["GovernanceArtefactHold", "GovernanceArtefactReclaim"],
		states: ["retained", "expiring", "held", "approved", "reclaimed"],
		transitions: ["retained->expiring when the manifest is older than the configured retention age or its scope is over its watermark, and no feature record, memory entry or ledger event references the digest", "expiring->held when the owner or a referencing surface extends it", "held->expiring when the hold date passes", "expiring->approved when the notice window ends and an operator approves", "expiring->retained when a new reference to the digest appears", "approved->reclaimed when this scope's manifest is removed, deleting the blob only if no other scope's manifest names it", "approved->retained when a new reference appears before the manifest is removed"],
		store: "postgres:governance_artefact_holds",
		derived: [],
		idempotencyKey: "scope + digest + manifest creation time",
		events: ["governance.artefact_retention.expiring", "governance.artefact_retention.held", "governance.artefact_retention.approved", "governance.artefact_retention.reclaimed"],
		authz: "The owner or a scope reader extends; only an operator approves reclaim; listings follow the scope's read grant.",
		degradation: "If references cannot be checked nothing is reclaimed; puts keep their current quota behaviour.",
		acceptance: [
			"Given an expired unreferenced artefact, when approved, then its bytes return to the quota and a get answers not-found.",
			"Given the same bytes are held by two scopes, when one reclaims, then the other still reads them.",
			"Given a put of the same digest races the reclaim, then the artefact is either retained or stored anew, never a manifest without a blob.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-15",
		surface: "governance",
		name: "Independent Fix Verification Assignment",
		problem: "The surface that records a fix may record its own resolved re-review, and a fix awaiting a verdict has no named reviewer or deadline.",
		types: ["GovernanceFixReview", "GovernanceFixVerdict"],
		states: ["unassigned", "assigned", "verified", "rejected", "self_certified"],
		transitions: ["unassigned->assigned when a surface other than the fixer claims the fix", "assigned->unassigned when the due time passes with no re-review", "assigned->verified when the assignee's resolved re-review is stored for every finding", "assigned->rejected when the assignee records unresolved", "unassigned->self_certified when the only resolving re-review was written by the fixer", "self_certified->assigned when an independent surface claims a confirmation", "unassigned->verified when a surface other than the fixer has stored a resolved re-review for every finding"],
		store: "postgres:governance_fix_reviews",
		derived: [],
		idempotencyKey: "fix ref",
		events: ["governance.fix_review.opened", "governance.fix_review.assigned", "governance.fix_review.verified", "governance.fix_review.rejected", "governance.fix_review.self_certified"],
		authz: "A peer of the fixer claims and verdicts; an operator may reassign; repository grants of the finding apply.",
		degradation: "If the verdict chain cannot be read no assignment advances and no finding is reported independently verified.",
		acceptance: [
			"Given the fixer records resolved itself, when observed, then the record is self_certified, not verified.",
			"Given two peers claim one fix, then one is assigned.",
			"Given the assignee misses the due time, when swept, then the fix is open for another reviewer.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-GOVERNANCE-16",
		surface: "governance",
		name: "Reviewed Agent Card Revisions",
		problem: "Any teachable is published on the writer's card at once with a fixed version and no signature, so consumers cannot tell a reviewed or changed card.",
		types: ["GovernanceCardSkillReview", "GovernanceCardRevision"],
		states: ["proposed", "endorsed", "declined", "published", "withdrawn"],
		transitions: ["proposed->endorsed when a peer reviews the exact content digest of the teachable", "proposed->declined when a peer refuses it with a reason", "endorsed->published when a signed card revision listing it is stored", "proposed->withdrawn when the teachable is superseded or forgotten", "endorsed->withdrawn when the teachable is superseded or forgotten before publication", "published->withdrawn when the teachable is superseded or forgotten or an operator pulls it"],
		store: "postgres:governance_card_reviews",
		derived: ["dragonfly:governance:card:{surface}"],
		idempotencyKey: "surface + memory id + content digest",
		events: ["governance.card_skill.proposed", "governance.card_skill.endorsed", "governance.card_skill.declined", "governance.card_skill.published", "governance.card_skill.withdrawn"],
		authz: "Authors propose by writing a teachable; a peer or operator endorses, never the author; the card route keeps its current surface check.",
		degradation: "With no card signing key an endorsed skill stays unpublished; if review records are unreadable the card serves the last signed revision, labelled stale.",
		acceptance: [
			"Given an unreviewed teachable under enforcement, when the card is fetched, then it is not listed as endorsed.",
			"Given the author endorses its own teachable, then it is refused.",
			"Given a teachable is forgotten while a revision is being signed, then the next revision omits it and the number only increases.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "built",
	},
] as const satisfies readonly FeatureSpec<GovernanceTypes>[];
