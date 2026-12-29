/** Collectors surface of the Continuum data plane catalogue: capture recovery, source identity and ingestion integrity. */
import type { FeatureSpec } from "./spec.ts";

export interface CollectorRefusedEvent {
	readonly idempotencyKey: string;
	readonly host: string;
	readonly collector: string;
	readonly status: number;
	readonly error: string;
	/** The redacted event body as first sent, `ts` included. */
	readonly body: Readonly<Record<string, unknown>>;
	readonly redrives: number;
}
export interface CollectorRescanRequest {
	readonly host: string;
	readonly collector: string;
	readonly sourceId: string;
	readonly fromOffset: number;
	readonly toOffset: number;
	readonly reason: string;
}
export interface CollectorRescanReport {
	readonly linesRead: number;
	readonly keys: readonly string[];
	readonly refused: number;
}
export interface CollectorCheckpoint {
	readonly host: string;
	readonly collector: string;
	readonly generation: number;
	/** Source id (log path, pane identity or table name) to the position handled. */
	readonly positions: Readonly<Record<string, string>>;
	readonly digest: string;
	readonly reportedAt: string;
}
export interface CollectorSourceLease {
	readonly host: string;
	readonly collector: string;
	readonly sourceRoot: string;
	readonly instanceId: string;
	readonly fence: number;
	readonly expiresAt: string;
}
export interface CollectorOpenSession {
	readonly sessionId: string;
	readonly startEventId: string;
	readonly collector: string;
	readonly missedSnapshots: number;
	readonly lastSeenAt: string;
}
export interface CollectorSessionLink {
	readonly observerSessionId: string;
	readonly nativeSessionId: string;
	readonly surface: string;
	readonly repo: string;
	readonly branch: string | null;
	readonly overlapSeconds: number;
	readonly candidates: number;
}
export interface CollectorCommitGap {
	readonly repo: string;
	readonly sha: string;
	readonly branch: string;
	readonly committedAt: string;
	readonly subject: string;
	readonly files: readonly string[];
	readonly filesTruncated: boolean;
}
export interface CollectorDuplicateGroup {
	readonly fingerprint: string;
	readonly eventIds: readonly string[];
	readonly keptEventId: string;
	readonly collector: string;
}
export interface CollectorTranscriptCopy {
	readonly surface: string;
	readonly conversationId: string;
	readonly host: string;
	readonly sha256: string;
	readonly bytes: number;
	readonly chunks: number;
	readonly retainUntil: string;
}
export interface CollectorTranscriptRevision {
	readonly conversationId: string;
	readonly revision: number;
	readonly bytes: number;
	readonly sha256: string;
	readonly previousSha256: string | null;
	readonly divergedAtByte: number | null;
}
export interface CollectorForwardedRow {
	/** `claude-mem:<feed>:<rowId>`, the `source_event` of the write. */
	readonly sourceEvent: string;
	readonly database: string;
	readonly revision: string;
	readonly bodyDigest: string;
	readonly entryIds: readonly string[];
	readonly change: "none" | "revised" | "deleted" | "remapped";
}
export interface CollectorSensitiveRecall {
	readonly contentSessionId: string;
	readonly entryIds: readonly string[];
	readonly reportedAt: string;
	readonly disposition: "pending" | "forgotten" | "released";
}
export interface CollectorProjectMapping {
	readonly project: string;
	readonly repo: string;
	readonly backfillFromRow: number;
	readonly backfillToRow: number;
	readonly forwarded: number;
	readonly skipped: number;
}
export interface CollectorAgentIdentity {
	readonly source: "herdr-agent" | "claude-mem-platform";
	readonly rawName: string;
	readonly surface: string | null;
	readonly seenCount: number;
}
export interface CollectorFormatDrift {
	readonly collector: string;
	readonly rawType: string;
	readonly problem: "unknown-type" | "field-type" | "unparsable";
	readonly fieldNames: readonly string[];
	readonly occurrences: number;
	readonly rule: { readonly action: "map" | "drop"; readonly kind?: string } | null;
}
export interface CollectorHookInstall {
	readonly host: string;
	readonly hook: "git-post-commit" | "muse-post-tool-use" | "muse-redactor" | "cursor-stop";
	readonly target: string;
	readonly installedSha256: string;
	readonly expectedSha256: string;
}
export interface CollectorBriefDelivery {
	readonly host: string;
	readonly repo: string;
	readonly etag: string | null;
	readonly quality: "live" | "degraded" | "snapshot";
	readonly writtenAt: string;
	readonly lastAttemptAt: string;
	readonly failure: string | null;
}

export interface CollectorsTypes {
	CollectorRefusedEvent: CollectorRefusedEvent;
	CollectorRescanRequest: CollectorRescanRequest;
	CollectorRescanReport: CollectorRescanReport;
	CollectorCheckpoint: CollectorCheckpoint;
	CollectorSourceLease: CollectorSourceLease;
	CollectorOpenSession: CollectorOpenSession;
	CollectorSessionLink: CollectorSessionLink;
	CollectorCommitGap: CollectorCommitGap;
	CollectorDuplicateGroup: CollectorDuplicateGroup;
	CollectorTranscriptCopy: CollectorTranscriptCopy;
	CollectorTranscriptRevision: CollectorTranscriptRevision;
	CollectorForwardedRow: CollectorForwardedRow;
	CollectorSensitiveRecall: CollectorSensitiveRecall;
	CollectorProjectMapping: CollectorProjectMapping;
	CollectorAgentIdentity: CollectorAgentIdentity;
	CollectorFormatDrift: CollectorFormatDrift;
	CollectorHookInstall: CollectorHookInstall;
	CollectorBriefDelivery: CollectorBriefDelivery;
}

export const COLLECTORS_FEATURES = [
	{
		id: "CF-COLLECTORS-01",
		surface: "collectors",
		name: "Refused event holding and redrive",
		problem: "An event answered with a 4xx is never parked, so once the server or token fault is fixed there is no body left to send again.",
		types: ["CollectorRefusedEvent"],
		states: ["held", "redrivable", "redriven", "discarded", "expired"],
		transitions: [
			"held->redrivable when the server's current event validation accepts the stored body",
			"redrivable->redriven when the ledger holds an event carrying the record's idempotency key",
			"held->discarded when the owner or an operator discards it with a reason",
			"redrivable->discarded when the owner or an operator discards it with a reason",
			"held->expired when the retention window passes with the body still refused",
		],
		store: "postgres:collector_refused_events",
		derived: [],
		idempotencyKey: "host + event idempotency key",
		events: ["collectors.refusal.held", "collectors.refusal.redriven", "collectors.refusal.discarded"],
		authz: "A surface holds only refusals of its own events; the owner or an operator redrives or discards; the redriven event is attributed to the original surface.",
		degradation: "If the holding call also fails the collector keeps today's refused-emits line and drops the event; redrive waits while the ledger is down.",
		acceptance: [
			"Given an event refused for an unknown kind, when a release accepts that kind and it is redriven, then the ledger holds it once with its original ts.",
			"Given two operators redrive one record at once, when both calls race, then one append happens and the other call replays.",
			"Given a body that still fails validation, when redrive is asked, then it is refused and the record stays held.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-02",
		surface: "collectors",
		name: "Server-requested source log rescan",
		problem: "The Grok collector advances its offsets past failed posts and only backfills files it has never seen, so a known gap cannot be re-read while the log still exists.",
		types: ["CollectorRescanRequest", "CollectorRescanReport"],
		states: ["requested", "claimed", "reported", "verified", "incomplete", "unavailable"],
		transitions: [
			"requested->claimed when the holder of the live source lease for that host claims it and the server's event idempotency is accept or enforce",
			"claimed->reported when the lease holder submits the idempotency keys it re-sent",
			"reported->verified when the ledger holds an event for every reported key",
			"reported->incomplete when the deadline passes with reported keys absent from the ledger",
			"claimed->unavailable when the lease holder reports the source file missing or shorter than the range",
			"incomplete->requested when an operator asks for the same range again",
		],
		store: "postgres:collector_rescans",
		derived: [],
		idempotencyKey: "host + collector + source id + offset range",
		events: ["collectors.rescan.requested", "collectors.rescan.verified", "collectors.rescan.incomplete"],
		authz: "Operators request; only the surface holding the source lease claims and reports.",
		degradation: "With the server's idempotency off the request stays unclaimed rather than duplicating rows.",
		acceptance: [
			"Given an offset range lost in an outage, when it is rescanned, then only the missing events are added.",
			"Given the log was truncated meanwhile, when the collector claims the request, then it ends unavailable and no offset is moved.",
			"Given a collector that dies after claiming, when its lease expires and a successor claims, then the range is sent once.",
		],
		dependsOn: ["CF-COLLECTORS-04"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-03",
		surface: "collectors",
		name: "Durable collector checkpoint mirror",
		problem: "Grok and herdr positions live only in a local file whose loss or corruption silently restarts at the end of every source and leaves an unrecorded gap.",
		types: ["CollectorCheckpoint"],
		states: ["current", "regressed", "restoring", "retired"],
		transitions: [
			"current->current when a report advances a stored position",
			"current->regressed when a reported position is behind the stored one or a previously reported source is absent from a fresh state",
			"regressed->restoring when the lease holder fetches the stored positions",
			"restoring->current when the next report is at or past every stored position",
			"regressed->current when an operator accepts the new positions as a rotation or reinstall",
			"restoring->current when an operator accepts the new positions because a stored source no longer exists",
			"current->retired when an operator retires the host and collector",
			"regressed->retired when an operator retires the host and collector",
		],
		store: "postgres:collector_checkpoints",
		derived: ["dragonfly:collectors:checkpoint:{host}:{collector}"],
		idempotencyKey: "host + collector",
		events: ["collectors.checkpoint.regressed", "collectors.checkpoint.restored"],
		authz: "A surface reports and reads only checkpoints it created; operators accept a regression or retire.",
		degradation: "When the server is unreachable the collector uses its local file and reports on the next pass; a missing local file plus no server keeps today's behaviour and is reported later as a regression.",
		acceptance: [
			"Given a deleted offsets file, when the collector starts, then it resumes from the mirrored positions instead of the end of each log.",
			"Given a stale instance reports older positions, when the report arrives, then stored positions do not move backwards.",
		],
		dependsOn: ["CF-COLLECTORS-04"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-04",
		surface: "collectors",
		name: "Collector source ownership lease",
		problem: "Nothing stops two Grok or herdr processes from reading the same source and overwriting one state file, which duplicates events and loses positions.",
		types: ["CollectorSourceLease"],
		states: ["free", "held", "expired"],
		transitions: [
			"free->held when an instance asks and no unexpired lease names the source root",
			"held->held when the holding instance renews with the current fence before expiry",
			"held->free when the holder releases it or an operator revokes it",
			"held->expired when the expiry passes without renewal",
			"expired->held when a new instance takes over and the fence is incremented",
		],
		store: "postgres:collector_source_leases",
		derived: ["dragonfly:collectors:lease:{host}:{collector}"],
		idempotencyKey: "host + collector + source root",
		events: ["collectors.lease.acquired", "collectors.lease.expired", "collectors.lease.revoked"],
		authz: "A surface takes and renews its own lease; operators revoke.",
		degradation: "An unreachable server lets the collector run unleased as today and label the pass so; a fenced holder stops emitting.",
		acceptance: [
			"Given a watch process is running, when a timer starts a second pass, then the second is refused and emits nothing.",
			"Given two instances acquire at once, when both calls race, then exactly one holds the lease.",
			"Given a stalled holder wakes after takeover, when it renews with the old fence, then it is refused and stops.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-05",
		surface: "collectors",
		name: "Unended capture session closure",
		problem: "A pane or collector that disappears while its state is lost leaves a session.start in the ledger with no session.end, so the session looks live for ever.",
		types: ["CollectorOpenSession"],
		states: ["open", "suspect", "closed", "ended"],
		transitions: [
			"open->suspect when a live lease holder's snapshot omits a session the ledger shows started by it and not ended",
			"suspect->open when a later snapshot lists the session again",
			"suspect->closed when the configured number of consecutive snapshots omit it and the ledger still has no session.end",
			"open->ended when the ledger receives the session.end",
			"suspect->ended when the ledger receives the session.end",
		],
		store: "postgres:collector_open_sessions",
		derived: [],
		idempotencyKey: "session id",
		events: ["collectors.session.suspect", "collectors.session.closed"],
		authz: "Only the lease holder reports snapshots; the server appends the reconciling session.end; an operator may close by hand.",
		degradation: "Without a live lease or a ledger answer nothing is closed, so an outage never ends sessions.",
		acceptance: [
			"Given the herdr state file is lost while a pane exits, when the next snapshots omit that session, then one session.end marked reconciled is appended.",
			"Given the real session.end arrives during the sweep, when both race, then only one end is recorded.",
		],
		dependsOn: ["CF-COLLECTORS-04"],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-06",
		surface: "collectors",
		name: "Cross-source session identity linking",
		problem: "herdr invents its own session id from the terminal and time, so one agent run also reported by its harness appears as two unrelated sessions.",
		types: ["CollectorSessionLink"],
		states: ["proposed", "linked", "rejected", "unlinked"],
		transitions: [
			"proposed->linked when exactly one native session of the same surface, repo and branch overlaps the observer session, or its owner confirms one of several",
			"proposed->rejected when the owner or an operator rejects the pair",
			"linked->unlinked when an operator splits a wrong link",
			"unlinked->linked when an operator restores it with a reason",
		],
		store: "postgres:collector_session_links",
		derived: ["dragonfly:collectors:session:{sessionId}"],
		idempotencyKey: "observer session id + native session id",
		events: ["collectors.session.linked", "collectors.session.unlinked"],
		authz: "The server proposes from ledger rows; the owning surface confirms; operators split.",
		degradation: "Without the ledger no new links are proposed and readers see the two sessions as today.",
		acceptance: [
			"Given one herdr session and one grok session overlap in one worktree, when the sweep runs, then they are linked and a session query returns both event sets.",
			"Given two native sessions overlap the same pane, when the sweep runs, then nothing is linked automatically.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-07",
		surface: "collectors",
		name: "Commit capture gap backfill",
		problem: "Only post-commit is installed for commit events, so merges, fast-forwards and rebases or a dropped post leave commits absent from the ledger with no way to add them.",
		types: ["CollectorCommitGap"],
		states: ["listed", "missing", "backfilled", "present", "dismissed"],
		transitions: [
			"listed->present when the ledger holds a commit event whose sha matches",
			"listed->missing when the ledger answers for the whole window and holds no matching sha",
			"missing->backfilled when a commit event with the record's sha is appended",
			"missing->present when a late hook or spool replay delivers the event",
			"missing->dismissed when the owner or an operator dismisses it with a reason",
		],
		store: "postgres:collector_commit_gaps",
		derived: [],
		idempotencyKey: "repo + full sha",
		events: ["collectors.commit.missing", "collectors.commit.backfilled"],
		authz: "A surface submits manifests only for repositories in its scope; backfill appends with actor taken from the manifest and marked backfilled.",
		degradation: "A truncated or failed ledger read leaves commits listed, never missing.",
		acceptance: [
			"Given a branch updated by a merge, when the manifest is submitted, then the unlogged commits are backfilled once each.",
			"Given the post-commit hook delivers while backfill runs, when both race, then one commit event counts and the record ends present.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-08",
		surface: "collectors",
		name: "Ledger duplicate capture adjudication",
		problem: "With idempotency off by default and keys sent only when the spool is on, a re-read or backfill appends the same source event again and every reader counts it twice.",
		types: ["CollectorDuplicateGroup"],
		states: ["candidate", "confirmed", "distinct", "restored"],
		transitions: [
			"candidate->confirmed when the rows share surface, session, kind, ts, summary and canonical payload, or an operator confirms them",
			"candidate->distinct when a source position or tool call id differs between the rows",
			"confirmed->confirmed when a further copy of the same row arrives",
			"confirmed->restored when an operator reverses the suppression",
			"distinct->confirmed when an operator overrides with a reason",
		],
		store: "postgres:collector_duplicate_groups",
		derived: ["dragonfly:collectors:suppressed:{eventId}"],
		idempotencyKey: "fingerprint of the shared fields",
		events: ["collectors.duplicate.confirmed", "collectors.duplicate.restored"],
		authz: "The server detects; operators override; ledger rows are never deleted, readers only skip suppressed ids.",
		degradation: "If suppression records cannot be read, readers show every row as today.",
		acceptance: [
			"Given a grok backfill repeats logged lines, when the sweep runs, then the brief counts each call once and both rows remain.",
			"Given two real calls with different tool call ids in one millisecond, when compared, then they are marked distinct.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-09",
		surface: "collectors",
		name: "Transcript copy custody and retention",
		problem: "The Cursor transcript copy stays on one host as a local path in the event, with no retention, erasure or way for another surface to read it.",
		types: ["CollectorTranscriptCopy"],
		states: ["offered", "held", "expired", "erased"],
		transitions: [
			"offered->held when every chunk is stored and the server's hash of them equals the offered sha256",
			"offered->expired when chunks are still missing at the upload deadline",
			"held->expired when the retention time passes and the content is removed",
			"held->erased when the owner or an operator requests erasure and the content is removed",
			"offered->erased when the owner or an operator requests erasure and the content is removed",
		],
		store: "postgres:collector_transcripts",
		derived: [],
		idempotencyKey: "surface + conversation id + sha256",
		events: ["collectors.transcript.held", "collectors.transcript.expired", "collectors.transcript.erased"],
		authz: "The capturing surface uploads; the owner and operators read and erase; repository scope applies to reads.",
		degradation: "A failed upload leaves the local copy and session.end unchanged and is retried on a later stop within the retention window.",
		acceptance: [
			"Given a held transcript, when a permitted surface on another host asks by its reference, then it receives the redacted bytes matching the sha256.",
			"Given a chunk arrives twice and one never arrives, when the deadline passes, then nothing is reported held.",
			"Given erasure, when a late chunk arrives, then it is refused.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-10",
		surface: "collectors",
		name: "Transcript rewrite detection chain",
		problem: "Each Cursor stop overwrites the previous copy of a conversation, so a transcript that was rewritten or shortened between turns cannot be detected or recovered.",
		types: ["CollectorTranscriptRevision"],
		states: ["received", "extends", "diverged", "acknowledged"],
		transitions: [
			"received->extends when the previous revision's bytes are a prefix of the new held content or there is no previous revision",
			"received->diverged when the held content differs from the previous revision before its end",
			"diverged->acknowledged when the owner or an operator records why",
		],
		store: "postgres:collector_transcript_revisions",
		derived: [],
		idempotencyKey: "conversation id + sha256",
		events: ["collectors.transcript.revised", "collectors.transcript.diverged"],
		authz: "Revisions are computed by the server from held content; the owner or an operator acknowledges.",
		degradation: "Without held content the revision stays received and is judged when custody completes.",
		acceptance: [
			"Given a transcript that grew, when the next stop uploads it, then the revision extends and earlier bytes remain readable.",
			"Given history edited in place, when uploaded, then it is diverged with the first differing byte and both revisions are kept.",
		],
		dependsOn: ["CF-COLLECTORS-09"],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-11",
		surface: "collectors",
		name: "claude-mem source change reconciliation",
		problem: "A forwarded summary that grows is written as a second fact, and a deleted or re-merged claude-mem row leaves its forwarded memory in force.",
		types: ["CollectorForwardedRow"],
		states: ["current", "changed", "superseded", "retracted", "kept"],
		transitions: [
			"current->changed when the collector reports a new revision, a missing row or a new target repo for a source event the index holds",
			"changed->superseded when the memory index shows a newer entry from the same source event replacing the older one",
			"changed->retracted when governed forget of the entries succeeds for a deleted or remapped row",
			"changed->kept when an operator keeps the entries with a reason",
			"superseded->changed when the source row is revised again",
			"changed->changed when the source row is revised again before the older entry is superseded",
		],
		store: "postgres:collector_forwarded_rows",
		derived: [],
		idempotencyKey: "claude-mem database identity + source event",
		events: ["collectors.claudemem.changed", "collectors.claudemem.superseded", "collectors.claudemem.retracted"],
		authz: "The forwarding surface reports changes to its own rows; retraction and keeping need an operator.",
		degradation: "An unreadable claude-mem database reports nothing, so no absence is ever read as deletion; a replaced database retires no entry.",
		acceptance: [
			"Given a summary grows twice, when both passes run, then one current entry remains and the earlier ones are superseded.",
			"Given the database is reinstalled, when the collector reports, then no row is treated as deleted.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-12",
		surface: "collectors",
		name: "Late sensitivity recall of forwarded summaries",
		problem: "A sensitive observation recorded after its session summary was forwarded does not recall the summary, which stays recallable by every agent in the repository.",
		types: ["CollectorSensitiveRecall"],
		states: ["flagged", "quarantined", "forgotten", "released"],
		transitions: [
			"flagged->quarantined when the index confirms forwarded entries for that session and they are held out of recall",
			"quarantined->forgotten when governed forget of the held entries succeeds",
			"quarantined->released when an operator releases them with a reason",
			"released->flagged when a further sensitive observation is reported for the session",
		],
		store: "postgres:collector_sensitive_recalls",
		derived: [],
		idempotencyKey: "claude-mem database identity + content session id",
		events: ["collectors.sensitive.quarantined", "collectors.sensitive.forgotten", "collectors.sensitive.released"],
		authz: "The collector surface may only tighten by flagging its own sessions; only an operator releases. No sensitive text is sent.",
		degradation: "If the index is unavailable the flag is kept by the collector and retried every pass until recorded.",
		acceptance: [
			"Given a summary already stored, when a sensitive observation appears for its session, then recall stops returning it.",
			"Given a flag races the summary's first write, when the write lands after the flag, then the sweep still quarantines it.",
		],
		dependsOn: ["CF-COLLECTORS-11"],
		phase: 166,
		priority: "P0",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-13",
		surface: "collectors",
		name: "claude-mem project mapping with scoped backfill",
		problem: "Rows of an unmapped project are skipped and the cursor moves past them, so mapping the project later needs a backfill of every mapped project.",
		types: ["CollectorProjectMapping"],
		states: ["proposed", "approved", "backfilling", "complete", "revoked"],
		transitions: [
			"proposed->approved when an operator approves a repository the gate knows for the project",
			"revoked->approved when an operator approves the mapping again",
			"approved->backfilling when the collector claims it and fixes the row range",
			"backfilling->complete when its reported cursor passes the range and the index holds an entry for every forwarded row",
			"approved->revoked when an operator revokes it",
			"backfilling->revoked when an operator revokes it",
			"complete->revoked when an operator revokes it",
		],
		store: "postgres:collector_project_mappings",
		derived: [],
		idempotencyKey: "project + repo",
		events: ["collectors.mapping.approved", "collectors.mapping.backfilled", "collectors.mapping.revoked"],
		authz: "The collector proposes names of skipped projects only, never their text; operators approve and revoke.",
		degradation: "With the server unreachable the collector keeps its environment map and backfills nothing.",
		acceptance: [
			"Given an unmapped project with history, when it is approved, then only that project's rows are forwarded and other cursors do not move.",
			"Given the mapping is revoked mid backfill, when the next batch is read, then no further row of the project is sent.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-14",
		surface: "collectors",
		name: "Harness identity mapping registry",
		problem: "A herdr agent or claude-mem platform outside the hard-coded tables is only counted or skipped on that host, and adopting it needs a code release.",
		types: ["CollectorAgentIdentity"],
		states: ["unmapped", "approved", "applied", "rejected"],
		transitions: [
			"unmapped->approved when an operator maps it to a registered surface",
			"unmapped->rejected when an operator marks it not to be captured",
			"approved->applied when the ledger or memory index holds a record from the collector carrying that raw name",
			"rejected->approved when an operator reverses with a reason",
			"applied->rejected when an operator stops capture",
		],
		store: "postgres:collector_agent_identities",
		derived: ["dragonfly:collectors:identity:{source}"],
		idempotencyKey: "source + raw name",
		events: ["collectors.identity.unmapped", "collectors.identity.approved", "collectors.identity.applied"],
		authz: "Collectors report names and counts; only operators map; a mapping cannot grant a token or role.",
		degradation: "Collectors cache the last approved mappings and fall back to the built-in tables.",
		acceptance: [
			"Given herdr detects an unmapped agent, when an operator maps it, then its next pane emits a session.start without a release.",
			"Given a mapping to a surface with no token on the host, when emit is refused, then it does not become applied.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-15",
		surface: "collectors",
		name: "Source format drift triage",
		problem: "An unparsable or retyped Grok log line is dropped without a count and a new event type becomes a generic note, so an upstream format change is invisible.",
		types: ["CollectorFormatDrift"],
		states: ["detected", "ruled", "applied", "dismissed"],
		transitions: [
			"detected->ruled when an operator sets a map or drop rule naming a registered event kind",
			"detected->dismissed when an operator accepts today's handling",
			"ruled->applied when the collector reports lines handled under that rule version",
			"applied->detected when the same raw type fails the rule's field expectations",
			"dismissed->ruled when an operator adds a rule later",
		],
		store: "postgres:collector_format_drift",
		derived: [],
		idempotencyKey: "collector + raw type + problem",
		events: ["collectors.format.detected", "collectors.format.ruled", "collectors.format.applied"],
		authz: "Collectors report type and field names only, never values; operators rule.",
		degradation: "Without rules the collector keeps its built-in mapping; reports are best effort and never hold back offsets.",
		acceptance: [
			"Given a tool name field changes type, when lines are read, then one drift record counts them.",
			"Given a drop rule for a noisy new type, when applied, then no note is emitted and the dropped count still rises.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-16",
		surface: "collectors",
		name: "Installed capture hook drift attestation",
		problem: "Git and Muse hooks and the Muse redactor are copies refreshed only by hand, so a host can keep an old redactor or emitter with nothing central noticing.",
		types: ["CollectorHookInstall"],
		states: ["current", "drifted", "silent", "retired"],
		transitions: [
			"current->drifted when the attested sha256 differs from the one the running release computes",
			"drifted->current when a later attestation matches",
			"current->silent when no attestation arrives within the window",
			"drifted->silent when no attestation arrives within the window",
			"silent->current when a matching attestation arrives",
			"silent->drifted when a differing attestation arrives",
			"silent->retired when an operator retires the install",
		],
		store: "postgres:collector_hook_installs",
		derived: [],
		idempotencyKey: "host + hook + target",
		events: ["collectors.hook.drifted", "collectors.hook.restored", "collectors.hook.silent"],
		authz: "A surface attests its own hosts; the expected hash is computed server side; operators retire.",
		degradation: "If the release files cannot be read no comparison is made and the last state stands.",
		acceptance: [
			"Given the redactor changes in a release, when an old Muse bundle attests, then it is drifted until reprojected.",
			"Given a client claims a matching state with a different hash, when recorded, then the server's comparison decides.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P1",
		status: "catalogued",
	},
	{
		id: "CF-COLLECTORS-17",
		surface: "collectors",
		name: "Muse brief delivery freshness tracking",
		problem: "Muse reads a brief file that keeps its old text when a fetch fails and is written even when the server marks it degraded, and nothing shows which repositories are stale.",
		types: ["CollectorBriefDelivery"],
		states: ["fresh", "degraded", "stale", "missing"],
		transitions: [
			"fresh->degraded when the delivered brief is marked degraded or snapshot",
			"degraded->fresh when a live brief or an unchanged live tag is reported",
			"fresh->stale when the last successful delivery is older than the window",
			"degraded->stale when the last successful delivery is older than the window",
			"stale->fresh when a live delivery is reported",
			"stale->degraded when a degraded delivery is reported",
			"stale->missing when the writer reports that the brief file no longer exists",
			"missing->fresh when a live delivery is reported",
		],
		store: "postgres:collector_brief_deliveries",
		derived: ["greptime:metrics"],
		idempotencyKey: "host + repo",
		events: ["collectors.brief.degraded", "collectors.brief.stale", "collectors.brief.recovered"],
		authz: "The writer's surface reports its own repositories; owners and operators read.",
		degradation: "A report that cannot be sent is repeated on the next pass; silence ages the record to stale.",
		acceptance: [
			"Given the writer stops, when the window passes, then each of its repositories is stale.",
			"Given the ledger drops between health check and fetch, when the degraded brief is written, then the record is degraded and not fresh.",
		],
		dependsOn: [],
		phase: 166,
		priority: "P2",
		status: "catalogued",
	},
] as const satisfies readonly FeatureSpec<CollectorsTypes>[];
