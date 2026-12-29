/** Skills surface of the Continuum data plane catalogue: proposal review, rollout, mining, lending and lessons. */
import type { FeatureSpec } from "./spec.ts";

export interface SkillContest {
	readonly name: string;
	readonly proposals: readonly { prNumber: number; surface: string; contentSha256: string; paths: readonly string[] }[];
	readonly overlapping: readonly string[];
	readonly winnerPr: number | null;
}
export interface SkillContestRuling {
	readonly name: string;
	readonly winnerPr: number;
	readonly loserPrs: readonly number[];
	readonly decidedBy: string;
	readonly reason: string;
}
export interface SkillSimilarity {
	readonly name: string;
	readonly contentSha256: string;
	readonly neighbour: string;
	readonly score: number;
	readonly model: string;
}
export interface SkillSimilarityVerdict {
	readonly verdict: "distinct" | "merge_into" | "duplicate";
	readonly target: string | null;
	readonly decidedBy: string;
}
export interface SkillReferenceCheck {
	readonly name: string;
	readonly prNumber: number;
	readonly contentSha256: string;
	readonly checkedPaths: number;
}
export interface SkillBrokenReference {
	readonly file: string;
	readonly line: number;
	readonly target: string;
	readonly kind: "missing_file" | "outside_skill" | "unknown_skill";
}
export interface SkillRefusedDraft {
	readonly name: string;
	readonly surface: string;
	readonly contentSha256: string;
	readonly files: Readonly<Record<string, string>>;
	readonly rules: readonly string[];
	readonly attempts: number;
}
export interface SkillRepairAttempt {
	readonly previousSha256: string;
	readonly contentSha256: string;
	readonly by: string;
	readonly outcome: "opened" | "refused";
}
export interface SkillDeclineNotice {
	readonly name: string;
	readonly prNumber: number;
	readonly surface: string;
	readonly reason: string | null;
	readonly contentSha256: string;
}
export interface SkillDeclineResponse {
	readonly kind: "revised" | "accepted" | "disputed";
	readonly revisedPr: number | null;
	readonly note: string;
}
export interface SkillHeldWrite {
	readonly name: string;
	readonly recordIds: readonly string[];
	readonly surface: string;
	readonly reason: string;
	readonly files: Readonly<Record<string, string>>;
	readonly heldAt: string;
}
export interface SkillHeldRuling {
	readonly decision: "propose" | "discard";
	readonly decidedBy: string;
	readonly prNumber: number | null;
}
export interface SkillReview {
	readonly repo: string;
	readonly prNumber: number;
	readonly name: string;
	readonly proposedBy: string | null;
	readonly proposedAt: string;
	readonly dueAt: string;
}
export interface SkillReviewAssignment {
	readonly reviewer: string;
	readonly takenAt: string;
	readonly misses: number;
}
export interface SkillBackfillRun {
	readonly repo: string;
	readonly commit: string;
	readonly libraryNames: readonly string[];
}
export interface SkillBackfillItem {
	readonly name: string;
	readonly mergeSha: string | null;
	readonly prNumber: number | null;
	readonly outcome: "matched" | "no_pull_request" | "approved" | "excluded";
}
export interface SkillTreeAttestation {
	readonly name: string;
	readonly prNumber: number;
	readonly mergeSha: string;
	readonly proposedSha256: string;
	readonly mergedTreeSha256: string;
}
export interface SkillTreeDivergence {
	readonly path: string;
	readonly kind: "added" | "removed" | "changed";
}
export interface SkillWithdrawal {
	readonly name: string;
	readonly reason: string;
	readonly requestedBy: string;
	readonly roots: readonly string[];
}
export interface SkillWithdrawalReceipt {
	readonly host: string;
	readonly root: string;
	readonly action: "unlinked" | "absent" | "kept_foreign";
	readonly at: string;
}
export interface SkillRollout {
	readonly name: string;
	readonly mergeSha: string;
	readonly expectedRoots: readonly string[];
	readonly deadline: string;
}
export interface SkillRootObservation {
	readonly host: string;
	readonly root: string;
	readonly state: "linked" | "diverged_copy" | "foreign_link" | "absent";
	readonly librarySha: string;
	readonly observedAt: string;
}
export interface SkillTranscriptClaim {
	readonly surface: string;
	readonly transcriptId: string;
	readonly contentSha256: string;
	readonly claimedBy: string;
	readonly leaseUntil: string;
}
export interface SkillMiningResult {
	readonly outcome: "skill_proposed" | "nothing_reusable" | "unreadable";
	readonly prNumbers: readonly number[];
}
export interface SkillLendPolicy {
	readonly owner: string;
	readonly borrower: string;
	readonly skill: string;
	readonly grantedBy: string;
	readonly expiresAt: string | null;
}
export interface SkillLendRevocation {
	readonly revokedBy: string;
	readonly reason: string;
	readonly at: string;
}
export interface SkillLoan {
	readonly owner: string;
	readonly borrower: string;
	readonly skill: string;
	readonly memoryId: string;
	readonly contentSha256: string;
	readonly lentAt: string;
}
export interface SkillLoanRecall {
	readonly cause: "superseded" | "forgotten" | "needs_reverification" | "expired" | "grant_revoked";
	readonly replacementId: string | null;
	readonly acknowledgedAt: string | null;
}
export interface SkillLaneLesson {
	readonly surface: string;
	readonly graphId: string;
	readonly nodeId: string;
	readonly claim: string;
	readonly sourceIds: readonly string[];
}
export interface SkillLessonPromotion {
	readonly memoryId: string;
	readonly subject: string;
	readonly mergedFrom: readonly string[];
}
export interface SkillLessonCitation {
	readonly lessonId: string;
	readonly milestone: string;
	readonly phase: string;
	readonly citedBy: string;
	readonly dueAt: string;
}
export interface SkillLessonReport {
	readonly result: "success" | "partial" | "failure";
	readonly reportMemoryId: string;
}
export interface SkillTeachableLine {
	readonly surface: string;
	readonly subject: string;
	readonly liveIds: readonly string[];
}
export interface SkillTeachableRevision {
	readonly keptId: string;
	readonly retiredIds: readonly string[];
	readonly decidedBy: string;
}

export interface SkillsTypes {
	SkillContest: SkillContest;
	SkillContestRuling: SkillContestRuling;
	SkillSimilarity: SkillSimilarity;
	SkillSimilarityVerdict: SkillSimilarityVerdict;
	SkillReferenceCheck: SkillReferenceCheck;
	SkillBrokenReference: SkillBrokenReference;
	SkillRefusedDraft: SkillRefusedDraft;
	SkillRepairAttempt: SkillRepairAttempt;
	SkillDeclineNotice: SkillDeclineNotice;
	SkillDeclineResponse: SkillDeclineResponse;
	SkillHeldWrite: SkillHeldWrite;
	SkillHeldRuling: SkillHeldRuling;
	SkillReview: SkillReview;
	SkillReviewAssignment: SkillReviewAssignment;
	SkillBackfillRun: SkillBackfillRun;
	SkillBackfillItem: SkillBackfillItem;
	SkillTreeAttestation: SkillTreeAttestation;
	SkillTreeDivergence: SkillTreeDivergence;
	SkillWithdrawal: SkillWithdrawal;
	SkillWithdrawalReceipt: SkillWithdrawalReceipt;
	SkillRollout: SkillRollout;
	SkillRootObservation: SkillRootObservation;
	SkillTranscriptClaim: SkillTranscriptClaim;
	SkillMiningResult: SkillMiningResult;
	SkillLendPolicy: SkillLendPolicy;
	SkillLendRevocation: SkillLendRevocation;
	SkillLoan: SkillLoan;
	SkillLoanRecall: SkillLoanRecall;
	SkillLaneLesson: SkillLaneLesson;
	SkillLessonPromotion: SkillLessonPromotion;
	SkillLessonCitation: SkillLessonCitation;
	SkillLessonReport: SkillLessonReport;
	SkillTeachableLine: SkillTeachableLine;
	SkillTeachableRevision: SkillTeachableRevision;
}

export const SKILLS_FEATURES = [
	{
		id: "CF-SKILLS-01",
		surface: "skills",
		name: "Competing skill proposal arbitration",
		problem: "Two surfaces can each open a pull request overlaying the same skill, and unless a caller volunteers expected_version nothing tells either or the reviewer that the two collide.",
		types: ["SkillContest", "SkillContestRuling"],
		states: ["open", "contested", "resolved", "lapsed"],
		transitions: ["open->contested when a second open proposal for the same skill name appears in the registry or in skill.propose events", "contested->resolved when an operator names a winning pull request and every other contender is closed or declined on the library", "contested->open when all contenders but one are closed", "resolved->contested when a further open proposal for the name appears", "open->lapsed when the only proposal is merged or closed", "contested->lapsed when every contender is merged or closed"],
		store: "postgres:skill_contests",
		derived: [],
		idempotencyKey: "library repo + skill name",
		events: ["skills.contest.opened", "skills.contest.resolved"],
		authz: "Any surface may read and open a contest for a name; only an operator rules on it.",
		degradation: "Without the registry, contenders come from ledger events only and the record says so; proposing is never blocked.",
		acceptance: ["Given two open proposals overlaying one skill, when the second is recorded, then the record is contested and lists the overlapping paths.", "Given two operators rule at once, when both rulings arrive, then one applies and the other is refused as a conflict."],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-02",
		surface: "skills",
		name: "Near-duplicate skill detection",
		problem: "Duplicate detection compares only an exact content hash of one named skill, so the same procedure can be proposed repeatedly under different names or wording.",
		types: ["SkillSimilarity", "SkillSimilarityVerdict"],
		states: ["pending", "unique", "suspected", "ruled"],
		transitions: ["pending->unique when every library and open-proposal skill scores below the threshold on TEI embeddings", "pending->suspected when at least one neighbour scores at or above the threshold", "suspected->ruled when a peer or operator records distinct, merge_into or duplicate against a named neighbour", "unique->pending when a later proposal changes the content hash", "ruled->pending when a later proposal changes the content hash", "suspected->pending when a later proposal changes the content hash"],
		store: "postgres:skill_similarity",
		derived: ["dragonfly:skills:embedding:{contentSha256}"],
		idempotencyKey: "skill name + content sha256",
		events: ["skills.similarity.suspected", "skills.similarity.ruled"],
		authz: "The server scores; a surface other than the proposer or an operator rules.",
		degradation: "While TEI is down the record stays pending and the proposal proceeds; it is scored on a later sweep.",
		acceptance: ["Given a proposal that rewords an existing skill under a new name, when it is scored, then it is suspected and names that neighbour.", "Given TEI is unreachable, when a proposal arrives, then it is opened as before and the record remains pending rather than unique."],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-03",
		surface: "skills",
		name: "Skill reference integrity gate",
		problem: "A proposal is checked for frontmatter, paths and secrets only, so a SKILL.md can tell agents to run scripts or read references that the resulting skill tree does not contain.",
		types: ["SkillReferenceCheck", "SkillBrokenReference"],
		states: ["queued", "sound", "broken", "waived"],
		transitions: ["queued->sound when every relative path named in the skill's markdown exists in the tree the proposal would produce", "queued->broken when a named path is missing or escapes the skill directory", "broken->queued when a newer proposal of the skill changes its content hash", "broken->waived when an operator records why the reference is intentional", "sound->queued when a newer proposal of the skill changes its content hash", "waived->queued when a newer proposal of the skill changes its content hash"],
		store: "postgres:skill_reference_checks",
		derived: [],
		idempotencyKey: "skill name + content sha256",
		events: ["skills.reference.broken", "skills.reference.waived"],
		authz: "Any surface may request a check of its own proposal; only an operator waives.",
		degradation: "If the library mirror cannot be read the record stays queued and is retried; no proposal is reported sound unchecked.",
		acceptance: ["Given a SKILL.md naming scripts/run.sh that neither the proposal nor main holds, when checked, then it is broken with file, line and target.", "Given the removal list deletes a file the unchanged SKILL.md still names, when checked, then it is broken."],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-04",
		surface: "skills",
		name: "Refused proposal repair queue",
		problem: "The miner bridge unlinks its Hermes records when the propose route answers 400 and logs only the error and rule names, so a mined skill refused for one fixable line is lost.",
		types: ["SkillRefusedDraft", "SkillRepairAttempt"],
		states: ["parked", "claimed", "reproposed", "abandoned"],
		transitions: ["parked->claimed when an authenticated surface takes the draft and no other lease is live", "claimed->parked when the lease expires without a repair", "claimed->reproposed when proposeSkill opens or finds a pull request for the repaired content", "claimed->claimed when the repaired content is refused again and attempts remain", "claimed->abandoned when the attempt cap is reached or an operator drops it", "parked->abandoned when the retention window passes or an operator drops it"],
		store: "postgres:skill_refused_drafts",
		derived: [],
		idempotencyKey: "surface + skill name + sha256 of the refused body",
		events: ["skills.refusal.parked", "skills.refusal.repaired", "skills.refusal.abandoned"],
		authz: "The proposing surface or an operator claims a draft; bodies are stored redacted and served only to them.",
		degradation: "When parking fails the bridge keeps its records for the next tick instead of unlinking them.",
		acceptance: ["Given a proposal refused for a secret-like span, when the bridge handles the 400, then the redacted draft and rule names are stored before any record is removed.", "Given two sessions claim one draft together, when both calls land, then exactly one holds it."],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-05",
		surface: "skills",
		name: "Decline reason returned to the proposer",
		problem: "Listing declined rows needs an operator token and nothing is sent back to the surface that proposed, so a miner cannot learn why its skill was turned down and can offer a reworded copy.",
		types: ["SkillDeclineNotice", "SkillDeclineResponse"],
		states: ["issued", "seen", "answered", "expired"],
		transitions: ["issued->seen when the proposing surface reads the notice", "seen->answered when the proposing surface records a revision, acceptance or dispute, a revision citing a real later pull request", "issued->answered when a later proposal of the same name by that surface cites the notice", "issued->expired when the retention window passes", "seen->expired when the retention window passes"],
		store: "postgres:skill_decline_notices",
		derived: [],
		idempotencyKey: "library repo + skill name + pull request number",
		events: ["skills.decline.issued", "skills.decline.answered"],
		authz: "The server issues from a skill.decline event or a closed pull request; only the proposing surface or an operator reads and answers.",
		degradation: "If the registry is unreadable no notice is invented; issue resumes from the ledger events.",
		acceptance: ["Given an operator declines with a reason, when the proposer next lists its notices, then the redacted reason and pull request appear.", "Given another surface asks for the notice, when it reads, then it is refused and the notice stays issued."],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-06",
		surface: "skills",
		name: "Held miner write adjudication",
		problem: "Staged Hermes writes the bridge will not propose are recorded only in bridge-held.json and a host log, so nobody off that host can see or settle them.",
		types: ["SkillHeldWrite", "SkillHeldRuling"],
		states: ["held", "approved", "proposed", "discarded"],
		transitions: ["held->approved when an operator rules propose", "held->discarded when an operator rules discard or the bridge reports the records gone", "approved->proposed when proposeSkill returns a pull request for the held files", "approved->held when the proposal is refused", "approved->discarded when the bridge reports the records gone"],
		store: "postgres:skill_held_writes",
		derived: [],
		idempotencyKey: "surface + skill name + sorted record ids",
		events: ["skills.hold.reported", "skills.hold.ruled"],
		authz: "The hermes bridge reports holds; only an operator rules; the bridge alone removes its local records after reading a terminal ruling.",
		degradation: "If the server is unreachable the bridge keeps its local held state and reports on a later tick.",
		acceptance: ["Given a write held as new-skill-not-foreground, when the bridge ticks, then one held record appears with its reason and redacted files.", "Given an operator discards while the bridge is offline, when it returns, then it removes exactly those record ids and no newer ones."],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-07",
		surface: "skills",
		name: "Skill proposal review deadline and escalation",
		problem: "Proposals awaiting a merge or approval decision are only counted deployment-wide, with no age limit, reviewer or escalation, so a skill pull request can sit unread indefinitely.",
		types: ["SkillReview", "SkillReviewAssignment"],
		states: ["waiting", "assigned", "escalated", "settled"],
		transitions: ["waiting->assigned when an operator or peer surface takes review and no other reviewer holds it", "assigned->waiting when the reviewer releases it or misses the deadline once", "waiting->escalated when the proposed row is older than the review deadline", "assigned->escalated when the reviewer misses the deadline twice", "escalated->assigned when a reviewer takes it", "waiting->settled when the pull request is merged or closed", "assigned->settled when the pull request is merged or closed", "escalated->settled when the pull request is merged or closed"],
		store: "postgres:skill_reviews",
		derived: [],
		idempotencyKey: "library repo + pull request number",
		events: ["skills.review.assigned", "skills.review.escalated", "skills.review.settled"],
		authz: "Peers and operators take review; a proposer never reviews its own.",
		degradation: "Without the index no deadline is judged; the sweep resumes from row creation times.",
		acceptance: ["Given a proposed row older than the deadline, when the sweep runs, then it is escalated once and raises one operator question.", "Given the pull request merges while a reviewer is assigned, when the sweep sees it, then the record settles and no escalation follows."],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-08",
		surface: "skills",
		name: "Skills registry backfill campaign",
		problem: "Skills merged before the registry existed have no approved row and no import is built, so turning governance to enforce would hold back links for the established library.",
		types: ["SkillBackfillRun", "SkillBackfillItem"],
		states: ["scanning", "reviewing", "applying", "complete", "failed"],
		transitions: ["scanning->reviewing when every library skill on main without an approved row is listed with its introducing merge", "scanning->failed when the library mirror or GitHub cannot be read", "reviewing->applying when an operator marks each listed skill to approve or exclude", "applying->complete when every chosen skill has an approved registry row", "applying->failed when an approval is refused", "failed->scanning when an operator retries"],
		store: "postgres:skill_backfills",
		derived: [],
		idempotencyKey: "library repo + main commit sha",
		events: ["skills.backfill.scanned", "skills.backfill.applied"],
		authz: "Only an operator starts, rules on and applies a campaign; approvals go through approveSkill.",
		degradation: "A GitHub or mirror failure leaves rows already approved standing and the run resumable.",
		acceptance: ["Given a library with unapproved skills, when a run is scanned, then each is listed with its merge commit or marked as having no pull request.", "Given one approval is refused midway, when retried, then already approved names answer exists and are not approved twice."],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-09",
		surface: "skills",
		name: "Merged skill tree attestation",
		problem: "A registry row carries the hash of what was proposed, not of what merged, so edits made during review reach every agent while the registry still names the original content.",
		types: ["SkillTreeAttestation", "SkillTreeDivergence"],
		states: ["pending", "matching", "diverged", "accepted", "rejected"],
		transitions: ["pending->matching when the merge commit's skill tree equals the proposed files and removals", "pending->diverged when any path differs", "diverged->accepted when an operator accepts the merged tree", "diverged->rejected when an operator refuses it and the registry row is retired", "matching->diverged when main no longer matches the approved tree", "accepted->diverged when main no longer matches the accepted tree"],
		store: "postgres:skill_attestations",
		derived: [],
		idempotencyKey: "library repo + pull request number + merge sha",
		events: ["skills.tree.matched", "skills.tree.diverged", "skills.tree.ruled"],
		authz: "The server compares; only an operator accepts or rejects.",
		degradation: "If the mirror cannot be fetched the attestation stays pending and is never reported matching.",
		acceptance: ["Given a reviewer adds a commit before merging, when attested, then the record is diverged and lists the changed paths.", "Given a later direct push to main alters an approved skill, when the sweep runs, then a matching record becomes diverged."],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-10",
		surface: "skills",
		name: "Retired skill withdrawal from agent roots",
		problem: "Governance only holds back new links and never unlinks, so a skill retired as harmful stays loaded by every agent that already has it.",
		types: ["SkillWithdrawal", "SkillWithdrawalReceipt"],
		states: ["requested", "ordered", "partial", "complete", "cancelled"],
		transitions: ["requested->ordered when the skill has no approved registry row and an operator confirms", "requested->cancelled when the name is approved again or the operator withdraws the request", "ordered->partial when a projector reports some expected roots unlinked", "ordered->complete when every expected root reports unlinked or absent", "partial->complete when the remaining roots report", "ordered->cancelled when the name is approved again", "partial->cancelled when the name is approved again", "complete->cancelled when the name is approved again"],
		store: "postgres:skill_withdrawals",
		derived: [],
		idempotencyKey: "library repo + skill name + retiring decision time",
		events: ["skills.withdrawal.ordered", "skills.withdrawal.completed"],
		authz: "Only an operator orders; the projector with the substrate surface token reports receipts and removes only links it owns.",
		degradation: "An unreachable server changes no links; the order is applied at the next tick that reads it.",
		acceptance: ["Given a retired skill linked into six roots, when the order is applied, then its own links are removed and receipts name each root.", "Given a root holds a foreign link or real directory of that name, when applied, then it is left in place and reported kept."],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-11",
		surface: "skills",
		name: "Skill rollout convergence per host",
		problem: "A successful skills sync and projection is silent, so nobody can tell whether a merged skill reached each agent root or is shadowed by a differing local copy.",
		types: ["SkillRollout", "SkillRootObservation"],
		states: ["announced", "converging", "converged", "lagging", "superseded"],
		transitions: ["announced->converging when a projector first reports a root at or past the merge commit", "converging->converged when every expected root reports the skill linked", "announced->lagging when the deadline passes with no report", "converging->lagging when the deadline passes with a root absent, diverged or foreign", "lagging->converged when the missing roots report linked", "announced->superseded when a later merge changes the skill", "converging->superseded when a later merge changes the skill", "lagging->superseded when a later merge changes the skill"],
		store: "postgres:skill_rollouts",
		derived: [],
		idempotencyKey: "library repo + skill name + merge sha",
		events: ["skills.rollout.converged", "skills.rollout.lagging"],
		authz: "The projector reports as the substrate surface; any surface may read.",
		degradation: "A failed report never fails the sync; the next tick reports the current inventory.",
		acceptance: ["Given a merged skill, when every active root links it, then the rollout is converged.", "Given one root keeps a differing real directory, when the deadline passes, then the rollout is lagging and names that host and root."],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-12",
		surface: "skills",
		name: "Transcript mining coverage ledger",
		problem: "The miner precheck lists only the newest 100 Cursor transcripts and keeps no record of which were mined, so busy periods drop sessions unread and others are mined again.",
		types: ["SkillTranscriptClaim", "SkillMiningResult"],
		states: ["available", "claimed", "mined", "skipped"],
		transitions: ["available->claimed when a miner takes a lease and none is live", "claimed->available when the lease expires", "claimed->mined when a result cites the transcript and any claimed pull request exists", "claimed->skipped when the miner records nothing reusable or the transcript is unreadable", "mined->available when the transcript content hash changes", "skipped->available when the transcript content hash changes"],
		store: "postgres:skill_transcript_claims",
		derived: [],
		idempotencyKey: "surface + transcript id",
		events: ["skills.mining.claimed", "skills.mining.completed"],
		authz: "Miner surfaces claim and report their own claims; an operator may release one.",
		degradation: "If the server is unreachable the precheck falls back to the current newest-100 listing.",
		acceptance: ["Given 150 unmined transcripts, when successive runs claim work, then every one is eventually offered exactly once.", "Given two miner runs claim the same transcript, when both call, then one is refused."],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-13",
		surface: "skills",
		name: "Durable revocable skill lending grants",
		problem: "Runtime lending grants live only in process memory and have no revoke or expiry, so a restart silently drops them and a mistaken grant cannot be withdrawn without one.",
		types: ["SkillLendPolicy", "SkillLendRevocation"],
		states: ["requested", "active", "revoked", "expired", "refused"],
		transitions: ["requested->active when an operator grants it", "requested->refused when an operator refuses it", "active->revoked when an operator or the owning surface revokes it", "active->expired when its expiry time passes", "revoked->active when an operator grants it again", "expired->active when an operator renews it"],
		store: "postgres:skill_lend_policies",
		derived: ["dragonfly:skills:lend:{borrower}"],
		idempotencyKey: "owner + borrower + skill",
		events: ["skills.lend.requested", "skills.lend.granted", "skills.lend.revoked", "skills.lend.expired"],
		authz: "A borrower may request; only an operator grants; the owner or an operator revokes.",
		degradation: "If the policy store cannot be read, borrowing is refused apart from the boot seed grants.",
		acceptance: ["Given an active grant, when the server restarts, then the borrower can still borrow.", "Given a revoke races a borrow, when the revoke commits first, then nothing is delivered."],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-14",
		surface: "skills",
		name: "Lent skill change recall",
		problem: "A borrowed teachable is delivered as a one-off copy and only its hash is recorded, so borrowers are never told when the owner supersedes, forgets or lets it go stale.",
		types: ["SkillLoan", "SkillLoanRecall"],
		states: ["current", "recalled", "acknowledged", "closed"],
		transitions: ["current->recalled when the lent memory entry is superseded, forgotten, expired or needs reverification, or its grant is revoked", "recalled->acknowledged when the borrower confirms", "acknowledged->current when the borrower borrows the replacement", "recalled->current when the borrower borrows the replacement", "current->closed when the loan passes its retention window", "acknowledged->closed when no replacement exists", "recalled->closed when the retention window passes", "closed->current when the borrower borrows the same entry and content again"],
		store: "postgres:skill_loans",
		derived: [],
		idempotencyKey: "borrower + memory id + content sha256",
		events: ["skills.loan.opened", "skills.loan.recalled", "skills.loan.acknowledged"],
		authz: "The server opens loans from skill.lent events; only the borrower acknowledges; owner and operator may read.",
		degradation: "If the index is unreadable no loan is recalled or cleared; the sweep retries.",
		acceptance: ["Given a borrowed teachable is superseded, when the sweep runs, then the borrower's next brief names the recalled skill and its replacement.", "Given the entry is superseded between delivery and the loan being recorded, when observed, then the loan is recalled, not current."],
		dependsOn: ["CF-SKILLS-13"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-15",
		surface: "skills",
		name: "Lane lesson retention and recall bridge",
		problem: "Server lane lessons are keyed lessons:<surface>:done, so each completed lane supersedes the previous one, and substrate lessons recall reads only the lesson: prefix and never sees them.",
		types: ["SkillLaneLesson", "SkillLessonPromotion"],
		states: ["distilled", "duplicate", "promoted", "rejected"],
		transitions: ["distilled->duplicate when an existing lesson in the scope carries the same claim", "distilled->promoted when a peer or operator accepts it and the governed write under a per-node lesson: subject is verified persisted", "distilled->rejected when the governed gate refuses it or a reviewer rejects it", "rejected->distilled when the same node settles with a different claim"],
		store: "postgres:skill_lane_lessons",
		derived: [],
		idempotencyKey: "surface + graph id + node id + claim sha256",
		events: ["skills.lesson.distilled", "skills.lesson.promoted", "skills.lesson.rejected"],
		authz: "The server records on lane completion; a different surface or an operator accepts.",
		degradation: "If the gate or index is down the candidate stays distilled and nothing is lost.",
		acceptance: ["Given two lanes of one surface complete, when both are recorded, then both claims remain recallable.", "Given a promotion is retried after a lost reply, when replayed, then one memory entry exists."],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-16",
		surface: "skills",
		name: "Cited lesson outcome follow-through",
		problem: "Outcome reports on lessons are a manual command that nothing expects or checks, so a lesson cited in a plan usually never gets a score.",
		types: ["SkillLessonCitation", "SkillLessonReport"],
		states: ["cited", "due", "reported", "waived"],
		transitions: ["cited->due when the due time fixed at registration passes", "cited->reported when a lesson-outcome entry for the lesson, milestone and phase exists", "due->reported when that entry appears", "due->waived when an operator records that the lesson was not used", "cited->waived when an operator records that the citation was withdrawn"],
		store: "postgres:skill_lesson_citations",
		derived: [],
		idempotencyKey: "lesson id + milestone + phase",
		events: ["skills.citation.recorded", "skills.citation.due", "skills.citation.reported"],
		authz: "The citing surface registers through the CLI; only an operator waives.",
		degradation: "If registration fails the plan proceeds and the CLI says the citation is untracked.",
		acceptance: ["Given a plan citing a lesson id, when the due time passes without a report, then the citation is due.", "Given a report for another phase, when the sweep runs, then this citation stays due."],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-SKILLS-17",
		surface: "skills",
		name: "Teachable revision and retirement",
		problem: "Teachables are append-only facts, so a revised one leaves the old advice live beside it and the agent card publishes both under suffixed names.",
		types: ["SkillTeachableLine", "SkillTeachableRevision"],
		states: ["single", "forked", "proposed", "consolidated"],
		transitions: ["single->forked when a second live teachable appears under the same surface and subject", "forked->proposed when the owner names the entry to keep", "proposed->consolidated when a peer or operator confirms and every other entry reads as superseded", "proposed->forked when the confirmation is refused or the named entry is no longer live", "consolidated->forked when a further live entry appears", "forked->single when only one entry remains live"],
		store: "postgres:skill_teachable_lines",
		derived: [],
		idempotencyKey: "surface + normalised subject",
		events: ["skills.teachable.forked", "skills.teachable.consolidated"],
		authz: "The owning surface proposes; a peer or operator confirms.",
		degradation: "Without the index no line is judged; the card keeps serving what it serves today.",
		acceptance: ["Given two live teachables under one subject, when consolidated, then the agent card lists one skill.", "Given a third revision arrives while a consolidation is proposed, when confirmed, then it is refused and the line is forked."],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<SkillsTypes>[];
