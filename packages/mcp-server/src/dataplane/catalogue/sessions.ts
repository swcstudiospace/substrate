/** Sessions surface of the Continuum data plane catalogue: shadowing, presence, context windows, briefings, checkpoints and capsules. */
import type { FeatureSpec } from "./spec.ts";

export interface SessionShadowGrantRecord {
	readonly targetSurface: string;
	readonly grantee: string;
	readonly repo: string;
	readonly reason: string;
	readonly expiresAt: string;
	readonly decidedBy?: string;
}
export interface SessionShadowRevocation {
	readonly grantKey: string;
	readonly revokedBy: string;
	readonly reason: string;
	readonly at: string;
}
export interface SessionShadowFollow {
	readonly targetSessionId: string;
	readonly observer: string;
	readonly lastEventId: string | null;
	readonly delivered: number;
	readonly updatedAt: string;
}
export interface SessionShadowGap {
	readonly afterEventId: string;
	readonly beforeEventId: string;
	readonly events: number;
	readonly backfilled: number;
}
export interface SessionObservationNotice {
	readonly targetSessionId: string;
	readonly targetSurface: string;
	readonly observer: string;
	readonly repo: string;
	readonly sourceEventId: string;
	readonly deliveredAt?: string;
}
export interface SessionFocus {
	readonly surface: string;
	readonly sessionId: string;
	readonly repo: string;
	readonly files: readonly string[];
	readonly intent: string;
	readonly expiresAt: string;
}
export interface SessionContention {
	readonly repo: string;
	readonly worktreePath: string;
	readonly file: string;
	readonly sessionIds: readonly string[];
	readonly yieldedBy?: string;
	readonly firstSeenAt: string;
	readonly lastSeenAt: string;
}
export interface SessionWindowEviction {
	readonly sessionId: string;
	readonly surface: string;
	readonly rollbackEventId: string;
	readonly cutAt: string;
	readonly untilAt: string;
	readonly matched: number;
	readonly removed: number;
}
export interface SessionPinnedItem {
	readonly sessionId: string;
	readonly slot: string;
	readonly text: string;
	readonly contentHash: string;
	readonly replaces?: string;
}
export interface SessionWindowSnapshot {
	readonly sessionId: string;
	readonly surface: string;
	readonly items: readonly { id: string; kind: string; text: string; at: number }[];
	readonly digest: string;
	readonly trigger: "compaction" | "resume" | "manual";
}
export interface SessionRehydration {
	readonly snapshotKey: string;
	readonly budgetTokens: number;
	readonly restored: number;
	readonly dropped: number;
}
export interface SessionBriefReceipt {
	readonly sessionId: string;
	readonly surface: string;
	readonly repo: string | null;
	readonly traceId: string;
	readonly etag: string;
	readonly sections: readonly { id: string; lines: number; omitted: number; digest: string }[];
	readonly memoryIds: readonly string[];
}
export interface SessionBriefDelta {
	readonly sessionId: string;
	readonly baseTraceId: string;
	readonly added: readonly string[];
	readonly changed: readonly string[];
	readonly removed: readonly string[];
}
export interface SessionCheckpointRetention {
	readonly sessionId: string;
	readonly ckptId: string;
	readonly seq: number;
	readonly gitTree: string;
	readonly dueAt: string;
	readonly holdReason?: string;
	readonly host?: string;
}
export interface SessionCheckpointCoverage {
	readonly sessionId: string;
	readonly surface: string;
	readonly repo: string;
	readonly lastActivityAt: string;
	readonly lastCheckpointAt: string | null;
	readonly mutationsSince: number;
}
export interface SessionMemoryReinstatement {
	readonly sessionId: string;
	readonly rollbackId: string;
	readonly undoRollbackId: string;
	readonly entryIds: readonly string[];
	readonly restoredIds: readonly string[];
	readonly requestedBy: string;
}
export interface SessionPlaneDeletion {
	readonly sessionId: string;
	readonly rollbackId: string;
	readonly forgetId: string;
	readonly entryIds: readonly string[];
	readonly pending: number;
	readonly attempts: number;
	readonly lastError?: string;
}
export interface SessionReplay {
	readonly sessionId: string;
	readonly ckptId: string;
	readonly requestedBy: string;
	readonly eventsReplayed: number;
	readonly chainHeadHash: string;
	readonly brokenAt?: string;
}
export interface SessionCapsuleArchive {
	readonly digest: string;
	readonly rootDigest: string;
	readonly count: number;
	readonly size: number;
	readonly blobKey: string;
	readonly exportEventId: string;
}
export interface SessionCapsuleRedaction {
	readonly digestBefore: string;
	readonly digestAfter: string;
	readonly recordIds: readonly string[];
}
export interface SessionCapsuleImport {
	readonly digest: string;
	readonly count: number;
	readonly rootDigest: string;
	readonly sourceExportEventId: string | null;
	readonly submittedBy: string;
}
export interface SessionCapsuleImportResult {
	readonly imported: number;
	readonly skippedDuplicate: number;
	readonly skippedTombstone: number;
	readonly refused: readonly { id: string; reason: string }[];
}
export interface SessionsTypes {
	SessionShadowGrantRecord: SessionShadowGrantRecord;
	SessionShadowRevocation: SessionShadowRevocation;
	SessionShadowFollow: SessionShadowFollow;
	SessionShadowGap: SessionShadowGap;
	SessionObservationNotice: SessionObservationNotice;
	SessionFocus: SessionFocus;
	SessionContention: SessionContention;
	SessionWindowEviction: SessionWindowEviction;
	SessionPinnedItem: SessionPinnedItem;
	SessionWindowSnapshot: SessionWindowSnapshot;
	SessionRehydration: SessionRehydration;
	SessionBriefReceipt: SessionBriefReceipt;
	SessionBriefDelta: SessionBriefDelta;
	SessionCheckpointRetention: SessionCheckpointRetention;
	SessionCheckpointCoverage: SessionCheckpointCoverage;
	SessionMemoryReinstatement: SessionMemoryReinstatement;
	SessionPlaneDeletion: SessionPlaneDeletion;
	SessionReplay: SessionReplay;
	SessionCapsuleArchive: SessionCapsuleArchive;
	SessionCapsuleRedaction: SessionCapsuleRedaction;
	SessionCapsuleImport: SessionCapsuleImport;
	SessionCapsuleImportResult: SessionCapsuleImportResult;
}

export const SESSIONS_FEATURES = [
	{
		id: "CF-SESSIONS-01",
		surface: "sessions",
		name: "Shadow grant lifecycle with expiry and revocation",
		problem: "A shadow grant is pushed onto an in-process array with no expiry and no revoke call, so it is lost on restart and otherwise cannot be withdrawn while the process runs.",
		types: ["SessionShadowGrantRecord", "SessionShadowRevocation"],
		states: ["requested", "active", "denied", "revoked", "expired"],
		transitions: ["requested->active when an operator approves it with an expiry in the future", "requested->denied when an operator refuses it", "active->revoked when an operator or the target surface withdraws it", "active->expired when the stored expiry has passed", "requested->expired when nobody decided before the stored expiry"],
		store: "postgres:session_shadow_grants",
		derived: [],
		idempotencyKey: "grantee + target surface + repo + request id",
		events: ["sessions.shadow.requested", "sessions.shadow.granted", "sessions.shadow.denied", "sessions.shadow.revoked", "sessions.shadow.expired"],
		authz: "A surface may request a grant for itself; only an operator approves or denies; an operator or the target surface (a peer of the requester) may revoke.",
		degradation: "If grant records cannot be read, a shadow read by another surface is refused with the same not-found as an absent grant.",
		acceptance: [
			"Given an active grant, when the server restarts, then the grantee can still read and nobody else can.",
			"Given a revocation races a poll, when the revocation is stored first, then the poll returns not-found and no events.",
			"Given a grant past its expiry that the sweep has not moved yet, when a read arrives, then it is refused on the stored expiry.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-SESSIONS-02",
		surface: "sessions",
		name: "Gap-free shadow follow cursor",
		problem: "A shadow read pages only the newest 1000 events of a session, and a cursor that has fallen out of that window restarts at its oldest event with only a reset flag, so everything in between is never delivered.",
		types: ["SessionShadowFollow", "SessionShadowGap"],
		states: ["following", "gapped", "closed"],
		transitions: ["following->gapped when the stored cursor event is older than the oldest event in the read window", "gapped->following when ledger pages between the cursor and the window have all been delivered", "following->closed when the target session is no longer live or the grant is no longer active", "gapped->closed when the grant is no longer active"],
		store: "postgres:session_shadow_follows",
		derived: [],
		idempotencyKey: "observer surface + target session id",
		events: ["sessions.follow.opened", "sessions.follow.gapped", "sessions.follow.recovered", "sessions.follow.closed"],
		authz: "Only the observing surface that owns the follow may advance it, and every page passes the same grant and repository checks as a shadow read.",
		degradation: "A ledger read failure leaves the cursor where it was and answers unavailable; it never advances past events that were not returned.",
		acceptance: [
			"Given more than 1000 events since the last poll, when the observer polls, then every event after its cursor is returned across pages in ledger order.",
			"Given two polls with the same cursor run together, when both finish, then the stored cursor advances once and no event is skipped.",
		],
		dependsOn: ["CF-SESSIONS-01"],
		phase: 166,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-SESSIONS-03",
		surface: "sessions",
		name: "Observed-session disclosure notice",
		problem: "A shadow read writes a session.shadow-observed note to the watched session's chain, but nothing reads that action, so the watched agent is never told it is being observed.",
		types: ["SessionObservationNotice"],
		states: ["pending", "delivered", "acknowledged", "lapsed"],
		transitions: ["pending->delivered when a brief or session context read by the target session has carried the notice", "delivered->acknowledged when the target surface acknowledges it", "pending->lapsed when the target session ends or expires with no read", "delivered->lapsed when the target session ends without acknowledging"],
		store: "postgres:session_observation_notices",
		derived: [],
		idempotencyKey: "observed event id",
		events: ["sessions.observation.pending", "sessions.observation.delivered", "sessions.observation.acknowledged", "sessions.observation.lapsed"],
		authz: "The server opens notices from stored observation events; only the target surface reads and acknowledges its own; operators may list all.",
		degradation: "A notice that cannot be read leaves the brief unchanged and stays pending for the next read; observation recording stays fail-closed as today.",
		acceptance: [
			"Given another surface reads a session, when that session next asks for a brief with its session id, then the brief names the observer and the time.",
			"Given the same observation event is delivered to the observer hook twice, when processed, then one notice exists.",
			"Given the session ends before reading, when swept, then the notice is lapsed and still listed for operators.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SESSIONS-04",
		surface: "sessions",
		name: "Durable presence focus board",
		problem: "Published focus lives only in an in-process map, so a restart erases every agent's declared files and intent and presence_who answers degraded for a full TTL.",
		types: ["SessionFocus"],
		states: ["live", "retracted", "expired"],
		transitions: ["live->retracted when the publishing surface clears it", "live->expired when the stored expiry has passed", "expired->live when the same surface and session publish again", "retracted->live when the same surface and session publish again"],
		store: "postgres:session_focus",
		derived: ["dragonfly:sessions:focus:{repo}"],
		idempotencyKey: "surface + session id + repo",
		events: ["sessions.focus.published", "sessions.focus.retracted", "sessions.focus.expired"],
		authz: "A surface writes and clears only its own focus; any surface granted the repository may read it.",
		degradation: "If Postgres cannot answer, the in-process board keeps serving and every reply is marked degraded; publishing never fails the caller's turn.",
		acceptance: [
			"Given a published focus, when the server restarts inside its TTL, then presence_who still names the holder and the files.",
			"Given surface B uses surface A's session id, when B clears, then A's focus is unchanged.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SESSIONS-05",
		surface: "sessions",
		name: "Live file contention episodes",
		when: ["someone else is touching the file I am editing", "resolve a file conflict with another session"],
		problem: "The session registry computes which live sessions touch the same file only inside a read, so no one is told when a contention starts and nothing records who yielded.",
		types: ["SessionContention"],
		states: ["open", "acknowledged", "yielded", "cleared"],
		transitions: ["open->acknowledged when one of the named sessions' surfaces acknowledges it", "open->yielded when a named session's surface yields the file", "acknowledged->yielded when a named session's surface yields the file", "open->cleared when a non-degraded registry snapshot no longer shows two sessions on the file", "acknowledged->cleared when a non-degraded registry snapshot no longer shows two sessions on the file", "yielded->cleared when a non-degraded registry snapshot no longer shows two sessions on the file", "yielded->open when the yielding session's later worktree report still lists the file after another session's report"],
		store: "postgres:session_contentions",
		derived: ["greptime:sessions_contention_seconds"],
		idempotencyKey: "host + repo + worktree path + file + sorted session ids",
		events: ["sessions.contention.opened", "sessions.contention.acknowledged", "sessions.contention.yielded", "sessions.contention.cleared"],
		authz: "The server opens and clears episodes; only surfaces named by the registry as holders may acknowledge or yield; operators see all.",
		degradation: "A degraded registry snapshot opens and clears nothing.",
		acceptance: [
			"Given two live sessions report the same changed file in one worktree, when the sweep runs, then one episode opens and both see it in session context.",
			"Given the registry read fails after an episode opened, when swept, then the episode stays open rather than clearing.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SESSIONS-06",
		surface: "sessions",
		name: "Rollback-aware context window eviction",
		problem: "A session rollback takes later memory out of force but never touches the context window, so output and recall produced on the abandoned timeline can be fed back to the model.",
		types: ["SessionWindowEviction"],
		states: ["pending", "evicted", "failed"],
		transitions: ["pending->evicted when a window read shows no item stamped inside the rolled-back interval", "pending->failed when the window store has not answered within the retry limit", "failed->pending when a retry is asked while the window has not expired", "failed->evicted when a later window read shows no item stamped inside the rolled-back interval"],
		store: "postgres:session_window_evictions",
		derived: [],
		idempotencyKey: "rollback ledger event id",
		events: ["sessions.window.eviction-pending", "sessions.window.evicted", "sessions.window.eviction-failed"],
		authz: "The server opens one from each stored session.rollback event; only the session's own surface or an operator may retry or read it.",
		degradation: "While an eviction is pending or failed, a window read filters items in the interval and marks itself degraded.",
		acceptance: [
			"Given output appended after a checkpoint, when the session rolls back to it, then context_window returns none of that output.",
			"Given an append lands after the rollback was committed, when eviction runs, then that new-timeline item is kept.",
			"Given Dragonfly is down at rollback time, when it returns, then the stale items are removed before they are served.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-SESSIONS-07",
		surface: "sessions",
		name: "Pinned context ledger",
		when: ["pin something so it survives compaction"],
		problem: "Pinned context can only be appended, the store has no delete, the 33rd pin silently trims the oldest and a corrected instruction sits beside the wrong one until the window expires.",
		types: ["SessionPinnedItem"],
		states: ["active", "superseded", "unpinned"],
		transitions: ["active->superseded when a newer pin of the same slot is stored", "active->unpinned when the owning surface removes it", "unpinned->active when the owning surface pins it again and fewer than 32 slots are active", "superseded->active when the owning surface pins it again and fewer than 32 slots are active"],
		store: "postgres:session_pins",
		derived: ["dragonfly:substrate:v1:cw"],
		idempotencyKey: "surface + session id + slot + content hash",
		events: ["sessions.pin.added", "sessions.pin.superseded", "sessions.pin.removed"],
		authz: "Only the surface that owns the session may add, replace or remove its pins.",
		degradation: "If Postgres is unavailable, pinning is refused visibly; unpinned items already in the window are filtered when the ledger can next be read and the reply is marked degraded.",
		acceptance: [
			"Given 32 active pins, when another slot is pinned, then it is refused and none is dropped.",
			"Given a pin replaces a slot, when the window is read, then only the new text is returned.",
			"Given two replacements of one slot race, when both finish, then exactly one pin is active.",
		],
		dependsOn: ["CF-SESSIONS-06"],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SESSIONS-08",
		surface: "sessions",
		name: "Context rehydration after compaction or resume",
		when: ["restore my context after compaction or resume"],
		problem: "The Omp extension only appends finished messages and never reads the window back, and the window disappears 24 hours after the last append, so compaction or a later resume loses the working context.",
		types: ["SessionWindowSnapshot", "SessionRehydration"],
		states: ["captured", "restored", "discarded"],
		transitions: ["captured->restored when the owning session has been served the snapshot within a token budget", "restored->restored when a later compaction of the same session is served it again", "captured->discarded when a session rollback cuts before the snapshot's newest item", "captured->discarded when its retention period has passed", "restored->discarded when its retention period has passed"],
		store: "postgres:session_window_snapshots",
		derived: [],
		idempotencyKey: "surface + session id + snapshot digest",
		events: ["sessions.window.captured", "sessions.window.restored", "sessions.window.discarded"],
		authz: "Only the owning surface captures and restores its snapshot; text is redacted before storage exactly as appended.",
		degradation: "With no snapshot store the client keeps today's behaviour; a restore with an expired window is served from the stored snapshot and says so.",
		acceptance: [
			"Given a compaction, when the Omp extension asks to restore, then pinned and steering items return within the budget, followed by the newest output that fits.",
			"Given a resume three days later, when restored, then the snapshot is served although the Dragonfly window expired.",
			"Given a snapshot taken before a rollback, when the rollback cuts earlier than its items, then it is not served.",
		],
		dependsOn: ["CF-SESSIONS-06", "CF-SESSIONS-07"],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SESSIONS-09",
		surface: "sessions",
		name: "Briefing delivery receipts",
		problem: "The brief's trace chain is stateless and nothing stores what was served, so after a bad turn nobody can tell which decisions and warnings the session had actually been given.",
		types: ["SessionBriefReceipt"],
		states: ["served", "superseded", "purged"],
		transitions: ["served->superseded when a newer brief receipt exists for the same surface and session", "served->purged when the retention period has passed", "superseded->purged when the retention period has passed"],
		store: "postgres:session_brief_receipts",
		derived: ["databend:session_brief_receipts"],
		idempotencyKey: "surface + session id + trace id",
		events: ["sessions.brief.served", "sessions.brief.superseded", "sessions.brief.purged"],
		authz: "The server writes receipts; the briefed surface reads its own and operators read all. Receipts hold section digests and memory ids, not section text.",
		degradation: "A receipt that cannot be written never delays or fails the brief; the miss is counted.",
		acceptance: [
			"Given a brief with a warning, when its trace id is looked up, then the receipt lists that memory id and the number of lines omitted.",
			"Given the receipt store is down, when a brief is requested, then it is served in the same time budget with no receipt.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SESSIONS-10",
		surface: "sessions",
		name: "Resume delta briefing",
		problem: "A repeat brief is either not_modified or the whole text again, so a resumed agent cannot tell which decisions, warnings or claims changed while it was away.",
		types: ["SessionBriefDelta"],
		states: ["computed", "served", "stale"],
		transitions: ["computed->served when the owning session fetches it", "computed->stale when a newer brief receipt exists for the session before it is fetched", "served->stale when a newer brief receipt exists for the session"],
		store: "postgres:session_brief_deltas",
		derived: [],
		idempotencyKey: "base trace id + current brief etag",
		events: ["sessions.brief.delta-computed", "sessions.brief.delta-served"],
		authz: "Only the surface named on the base receipt may request its delta; repository grants are re-checked against current scope.",
		degradation: "With an unknown or purged base receipt the full brief is returned and labelled as full, never an empty delta.",
		acceptance: [
			"Given a decision was superseded since the base brief, when the delta is requested, then it names both the old and new ids.",
			"Given a failed source during compose, when the delta is computed, then nothing from that source is reported as removed.",
		],
		dependsOn: ["CF-SESSIONS-09"],
		phase: 166,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-SESSIONS-11",
		surface: "sessions",
		name: "Checkpoint retention and ref pruning",
		problem: "Every checkpoint pins a git ref that nothing ever deletes, so snapshot trees, including untracked files, accumulate until an operator removes refs one by one by hand.",
		types: ["SessionCheckpointRetention"],
		states: ["retained", "held", "due", "pruned"],
		transitions: ["retained->held when an owner places a hold", "held->retained when the hold is released", "retained->due when the retention period has passed and the session has a newer checkpoint in the ledger", "due->pruned when the owning host reports the ref deleted", "due->held when an owner places a hold"],
		store: "postgres:session_checkpoint_retention",
		derived: [],
		idempotencyKey: "session id + checkpoint id",
		events: ["sessions.checkpoint.held", "sessions.checkpoint.prune-due", "sessions.checkpoint.pruned"],
		authz: "The server tracks checkpoints from their ledger notes; only the owning surface or an operator holds, releases or confirms pruning. The server never touches a worktree.",
		degradation: "An offline host prunes nothing; a failed ref deletion leaves the record due.",
		acceptance: [
			"Given a session's only checkpoint is old, when swept, then it is not marked due.",
			"Given a hold is placed while the CLI prune runs, when the CLI asks before deleting, then the held ref is kept.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SESSIONS-12",
		surface: "sessions",
		name: "Checkpoint coverage watch",
		problem: "Automatic checkpoints run only if an operator installed the printed hooks, and nothing notices a session that is changing files with no checkpoint, which is discovered when a rollback is needed.",
		types: ["SessionCheckpointCoverage"],
		states: ["covered", "uncovered", "waived", "ended"],
		transitions: ["covered->uncovered when file-changing events since the last session.checkpoint note pass the threshold", "uncovered->covered when a newer session.checkpoint note for the session is stored", "uncovered->waived when an operator waives it with a reason", "covered->ended when a session.end event is stored", "uncovered->ended when a session.end event is stored"],
		store: "postgres:session_checkpoint_coverage",
		derived: ["greptime:sessions_uncovered"],
		idempotencyKey: "surface + session id",
		events: ["sessions.coverage.uncovered", "sessions.coverage.covered", "sessions.coverage.waived", "sessions.coverage.ended"],
		authz: "The server derives state from ledger events; the session's surface reads its own; only operators waive.",
		degradation: "If the ledger cannot be read, no session changes state.",
		acceptance: [
			"Given a session records edits and no checkpoint, when the threshold passes, then its next brief says it has no rollback point.",
			"Given a checkpoint synced late from offline, when stored, then the session returns to covered.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SESSIONS-13",
		surface: "sessions",
		name: "Memory reinstatement after a rollback is undone",
		problem: "Undoing a rollback restores the files only: the memory the first rollback took out of force stays superseded and no tool can bring it back.",
		types: ["SessionMemoryReinstatement"],
		states: ["requested", "approved", "reinstated", "refused"],
		transitions: ["requested->approved when an operator other than the requester accepts it and the ledger shows a later rollback to the first one's pre-restore checkpoint", "requested->refused when an operator rejects it", "approved->reinstated when every listed entry has an in-force replacement in the index", "approved->refused when a listed entry was forgotten for a reason other than that rollback or the memory write gate denies its replacement"],
		store: "postgres:session_memory_reinstatements",
		derived: [],
		idempotencyKey: "rollback id + undo rollback id",
		events: ["sessions.reinstatement.requested", "sessions.reinstatement.approved", "sessions.reinstatement.completed", "sessions.reinstatement.refused"],
		authz: "The session's surface requests; a peer operator approves. Only entries written by the requesting surface are eligible.",
		degradation: "A partial write leaves the record approved and a retry writes only the missing entries through the governed write path.",
		acceptance: [
			"Given an undone rollback, when reinstatement is approved, then recall serves the replacements with provenance naming the originals.",
			"Given one entry was also removed by a governed forget, when applied, then it is not restored.",
			"Given a retry after a crash, when applied, then no entry is written twice.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SESSIONS-14",
		surface: "sessions",
		name: "Server-owned completion of rollback plane deletions",
		problem: "A rollback whose Hindsight deletes fail is retried only when the client resends the commit, and after five sends the CLI drops the record and nothing retries the deletion.",
		types: ["SessionPlaneDeletion"],
		states: ["pending", "completed", "escalated"],
		transitions: ["pending->completed when a repeat of the identical forget call reports no pending plane deletions", "pending->escalated when the attempt limit is reached", "escalated->pending when an operator asks for another attempt", "escalated->completed when a later forget note for the same forget id reports none pending"],
		store: "postgres:session_plane_deletions",
		derived: [],
		idempotencyKey: "forget id",
		events: ["sessions.plane-deletion.pending", "sessions.plane-deletion.completed", "sessions.plane-deletion.escalated"],
		authz: "The server opens one from a memory.forget note with pending deletions; only an operator may requeue an escalated one.",
		degradation: "An unreachable Hindsight leaves the record pending with backoff; entries stay out of force throughout.",
		acceptance: [
			"Given the client is gone and Hindsight recovers, when the sweep runs, then the documents are deleted and the record completes.",
			"Given the client's sync and the sweep resend together, when both run, then the deletion happens once and one completion is recorded.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-SESSIONS-15",
		surface: "sessions",
		name: "Served checkpoint replay",
		problem: "replayToCheckpoint verifies a session's chain and folds it to a checkpoint, but no tool, route or command calls it, so what happened before a checkpoint cannot be asked for.",
		types: ["SessionReplay"],
		states: ["requested", "ready", "refused", "expired"],
		transitions: ["requested->ready when the session chain verifies and the checkpoint event is found", "requested->refused when the chain is broken, incomplete or holds no such checkpoint", "ready->expired when its retention period has passed", "refused->requested when a retry is asked after new events are stored"],
		store: "postgres:session_replays",
		derived: [],
		idempotencyKey: "session id + checkpoint id + chain head hash + requesting surface",
		events: ["sessions.replay.requested", "sessions.replay.ready", "sessions.replay.refused"],
		authz: "The session's surface or an operator requests; repository scope applies to the events folded; summaries are redacted and no payloads are returned.",
		degradation: "An unreachable ledger leaves the request requested; a bounded read that did not reach the session start is refused, never presented as complete.",
		acceptance: [
			"Given a recorded checkpoint, when replayed, then the actions up to it are returned in chain order with the chain head.",
			"Given a tampered or missing event, when replayed, then it is refused naming where the chain breaks.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-SESSIONS-16",
		surface: "sessions",
		name: "Retained anchor-time memory capsules",
		problem: "After each anchor the job exports a memory capsule, ledgers its digest and discards the bytes, so the digest on record names a file that no longer exists and cannot be restored or checked.",
		types: ["SessionCapsuleArchive", "SessionCapsuleRedaction"],
		states: ["exported", "stored", "redacted", "purged", "failed"],
		transitions: ["exported->stored when the blob store returns bytes matching the ledgered digest", "exported->failed when the bytes cannot be stored or do not match", "stored->redacted when a memory record it holds has been forgotten and a tombstoned copy replaces the bytes", "redacted->redacted when another record it holds is forgotten", "stored->purged when the retention period has passed and a newer stored capsule exists", "redacted->purged when the retention period has passed and a newer stored capsule exists"],
		store: "postgres:session_capsule_archives",
		derived: [],
		idempotencyKey: "capsule digest",
		events: ["sessions.capsule.stored", "sessions.capsule.redacted", "sessions.capsule.purged", "sessions.capsule.failed"],
		authz: "The server stores capsules; only operators list, fetch or purge them.",
		degradation: "A blob store failure never fails the anchor run; the record is failed and the next run exports again.",
		acceptance: [
			"Given an anchored hour, when the capsule is fetched later, then its bytes hash to the digest in the ledger note.",
			"Given a forget after storage, when swept, then the old bytes holding the text are deleted and the Merkle root is unchanged.",
			"Given the newest capsule passes retention, when swept, then it is kept.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-SESSIONS-17",
		surface: "sessions",
		name: "Governed memory capsule import",
		problem: "A capsule can be exported, verified and redacted, but there is no import door, so records cannot be restored or moved to another substrate without bypassing memory governance.",
		types: ["SessionCapsuleImport", "SessionCapsuleImportResult"],
		states: ["submitted", "verified", "approved", "imported", "rejected"],
		transitions: ["submitted->verified when importCapsule accepts the bytes and either the digest is one the server itself recorded (its capsule archive or a substrate-attributed note) or the submitter is an operator", "submitted->rejected when the capsule fails verification or a non-operator submits a digest the server never recorded", "verified->approved when an operator other than the submitter approves it", "verified->rejected when an operator refuses it", "approved->imported when every record is written, already present or listed as refused by the memory write gate"],
		store: "postgres:session_capsule_imports",
		derived: [],
		idempotencyKey: "capsule digest",
		events: ["sessions.import.submitted", "sessions.import.verified", "sessions.import.approved", "sessions.import.completed", "sessions.import.rejected"],
		authz: "Any surface may submit; a caller-written export note proves nothing; a peer operator approves; records pass the same write gate, scope and trust rules as a new write and never gain trust.",
		degradation: "An interrupted import stays approved and resumes without duplicating records; tombstones are never written as content.",
		acceptance: [
			"Given a valid capsule with one tombstone, when imported, then live records appear with their provenance and the tombstone adds nothing.",
			"Given a single edited record, when submitted, then it is rejected before any write.",
			"Given two imports of one capsule run together, when both finish, then each record exists once.",
		],
		dependsOn: ["CF-SESSIONS-16"],
		phase: 166,
		priority: "P2",
		status: "built",
	},
] as const satisfies readonly FeatureSpec<SessionsTypes>[];
