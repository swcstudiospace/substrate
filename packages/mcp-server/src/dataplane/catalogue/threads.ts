/**
 * Catalogue surface `threads`: Delta rooms, huddles and the agent context drawn from them.
 * Message bodies stay in Delta, their authoritative store; everything here is identity,
 * order, state and commitments. Types extend the live Delta contracts.
 */

import type { DeltaRoomsConfig, RoomHistory, RoomMessage, RoomThreads } from "../../delta-rooms.ts";
import type { Huddle } from "../../huddle.ts";
import type { RoomDelivery } from "../../room-record.ts";
import type { SurfaceWake, WakeReason, WakeReceipt } from "../../room-wake.ts";
import type { WatchedThread } from "../../room-watch.ts";

import type { FeatureSpec } from "./spec.ts";

export interface ThreadBinding extends RoomThreads {
	graphId: string;
	surface: string;
	source: string;
	externalId: string;
	state: "resolving" | "bound" | "orphaned" | "archived";
	version: number;
}
export interface ThreadOutboxEntry extends RoomDelivery {
	outboxId: string;
	producerSequence: number;
	attempts: number;
	state: "recorded" | "sending" | "delivered" | "dead";
}
export interface ThreadReadCursor {
	threadId: string;
	surface: string;
	lastItemId: RoomMessage["id"];
	unread: number;
	updatedAt: string;
}
export interface DurableWatch extends WatchedThread {
	cursorItemId: string | null;
	backoffMs: number;
	state: "armed" | "polling" | "backing-off" | "retired";
}
export interface WatcherLease {
	threadId: string;
	holder: string;
	epoch: number;
	expiresAt: string;
}
export interface HuddleTimer {
	huddleId: string;
	graphId: string;
	dueAt: string;
	reason: NonNullable<Huddle["held_reason"]>;
}
export interface OrderedHuddle extends Huddle {
	epoch: number;
}
export interface HuddlePosition {
	huddleId: string;
	surface: string;
	stance: "endorse" | "dissent" | "abstain";
	summaryCommitment: string;
}
export interface HuddleAttendance {
	huddleId: string;
	surface: string;
	wake: SurfaceWake;
	answeredTurn: number | null;
	state: "invited" | "noticed" | "answered" | "absent";
}
export interface HuddleLineage {
	huddleId: string;
	predecessorId: string;
	carriedParticipants: string[];
	openQuestion: string;
}
export interface RoomMembership {
	room: string;
	invitee: string;
	desired: "member" | "removed";
	observed: "member" | "removed" | "unknown";
	changedBy: string;
}
export interface RoomAudience {
	graphId: string;
	scopeVersion: number;
	surfaces: DeltaRoomsConfig["surfaces"];
	humans: readonly string[];
}
export interface MessageTombstone {
	threadId: string;
	messageId: string;
	forgetId: string;
	reach: "redacted" | "unreachable";
}
export interface MessageCommitment extends RoomDelivery {
	saltRef: string;
	commitment: string;
}
export interface BindingDivergence {
	bindingId: string;
	connectorThreadId: string;
	registryThreadId: RoomHistory["thread_id"];
	kind: "missing" | "mismatch" | "stale";
}
export interface ThreadHandoff {
	handoffId: string;
	graphId: string;
	fromSurface: string;
	toSurface: string;
	nodeIds: string[];
	leaseEpoch: number;
	artefactRefs: ArtefactRef[];
}
export interface ThreadAsk {
	askId: string;
	messageId: RoomMessage["id"];
	from: string;
	to: string;
	dueAt: string;
	answerMessageId: string | null;
}
export interface ThreadContextSlice {
	surface: string;
	sessionId: string;
	messages: RoomMessage[];
	omitted: number;
	tokenBudget: number;
}
export interface ThreadDigest {
	threadId: RoomHistory["thread_id"];
	fromItemId: string;
	toItemId: string;
	citedItemIds: string[];
	memoryEntryId: string | null;
}
export interface WakeChain {
	rootMessageId: string;
	hops: number;
	surfaces: string[];
	receipt: WakeReceipt;
	suppressedReason: WakeReason | "cycle" | "hop-limit" | null;
}
export interface OperatorInstruction extends RoomMessage {
	instruction: true;
	consumedBy: string | null;
	outcome: "done" | "declined" | null;
}
export interface ArtefactRef {
	sha256: string;
	mediaType: string;
	bytes: number;
	uri: string;
}
export interface RoomRetention {
	graphId: string;
	threads: RoomThreads[];
	closedAt: string;
	finalDigestId: string | null;
}
export interface RoomEscalation {
	escalationId: string;
	childGraphId: string;
	parentGraphId: string;
	sourceMessageId: string;
	relayedMessageId: string | null;
}

export interface ThreadsTypes {
	ThreadBinding: ThreadBinding;
	ThreadOutboxEntry: ThreadOutboxEntry;
	ThreadReadCursor: ThreadReadCursor;
	DurableWatch: DurableWatch;
	WatcherLease: WatcherLease;
	HuddleTimer: HuddleTimer;
	OrderedHuddle: OrderedHuddle;
	HuddlePosition: HuddlePosition;
	HuddleAttendance: HuddleAttendance;
	HuddleLineage: HuddleLineage;
	RoomMembership: RoomMembership;
	RoomAudience: RoomAudience;
	MessageTombstone: MessageTombstone;
	MessageCommitment: MessageCommitment;
	BindingDivergence: BindingDivergence;
	ThreadHandoff: ThreadHandoff;
	ThreadAsk: ThreadAsk;
	ThreadContextSlice: ThreadContextSlice;
	ThreadDigest: ThreadDigest;
	WakeChain: WakeChain;
	OperatorInstruction: OperatorInstruction;
	ArtefactRef: ArtefactRef;
	RoomRetention: RoomRetention;
	RoomEscalation: RoomEscalation;
}

export const THREADS_FEATURES = [
	{
		id: "CF-THREADS-01",
		surface: "threads",
		name: "Durable thread registry",
		problem: "The external-id to Delta thread-id map lives only in process memory, so every restart re-resolves it through thread create and no query can list a task's threads.",
		types: ["ThreadBinding"],
		states: ["resolving", "bound", "orphaned", "archived"],
		transitions: [
			"resolving->bound when Delta returns a thread id for the external id",
			"bound->orphaned when Delta no longer knows the thread",
			"orphaned->resolving when the next room_open retries",
			"bound->archived when the graph closes",
		],
		store: "postgres:delta_thread_bindings",
		derived: ["dragonfly:thread-binding"],
		idempotencyKey: "(source, external_id)",
		events: ["room.bound", "room.orphaned"],
		authz: "room participant granted the task's memory scope",
		degradation: "Delta down: the binding stays resolving and room tools answer delta-unavailable; an existing binding is still served.",
		acceptance: [
			"Given a bound room, when the server restarts and room_read runs, then no thread create call is made.",
			"Given two concurrent room_open calls for one graph, then one row exists and both get the same thread id.",
		],
		dependsOn: [],
		phase: 163,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-THREADS-02",
		surface: "threads",
		name: "Room post outbox with bounded redelivery",
		problem: "A message is ledgered before it is sent, but a failed Delta send is only noted as room.post_failed and the message is never retried.",
		types: ["ThreadOutboxEntry"],
		states: ["recorded", "sending", "delivered", "dead"],
		transitions: [
			"recorded->sending when the sender inbox lane is free",
			"sending->delivered when Delta returns an item id",
			"sending->recorded when the send times out and attempts remain",
			"sending->dead when attempts are exhausted",
		],
		store: "postgres:delta_room_outbox",
		derived: ["greptime:agent_events"],
		idempotencyKey: "(sender inbox, producer sequence)",
		events: ["room.post", "room.post_failed", "room.post.dead"],
		authz: "sender granted write on the task scope",
		degradation: "Delta down: entries wait in order; a full queue refuses new posts with a counted reason.",
		acceptance: [
			"Given Delta fails once, when the retry runs, then the message appears once and in its original order.",
			"Given a crash after Delta accepted but before the ack, when redelivered, then the producer sequence dedupes it.",
		],
		dependsOn: ["CF-THREADS-01"],
		phase: 163,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-THREADS-03",
		surface: "threads",
		name: "Per-surface read cursors and unread counts",
		problem: "room_read returns the newest N messages, so an agent cannot tell what is new and silently misses anything older than the window.",
		types: ["ThreadReadCursor"],
		states: ["current", "behind", "overflowed"],
		transitions: [
			"current->behind when a newer item is delivered",
			"behind->current when the surface acknowledges the newest item",
			"behind->overflowed when unread exceeds the page limit",
			"overflowed->current when the surface pages to the newest item",
		],
		store: "postgres:delta_read_cursors",
		derived: ["dragonfly:unread-count"],
		idempotencyKey: "(thread_id, surface, last_item_id)",
		events: ["room.read.advanced"],
		authz: "a surface moves only its own cursor",
		degradation: "Cursor store down: reads fall back to newest N and say the unread count is unknown.",
		acceptance: [
			"Given 60 unread messages and a page of 20, when the agent pages, then each is returned once.",
			"Given an older acknowledgement arriving late, then the cursor does not move backwards.",
		],
		dependsOn: ["CF-THREADS-01"],
		phase: 160,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-THREADS-04",
		surface: "threads",
		name: "Durable thread watch set",
		problem: "The watcher holds at most 32 threads and their seen marks in process memory, so a restart stops watching and operator messages go unnoticed.",
		types: ["DurableWatch"],
		states: ["armed", "polling", "backing-off", "retired"],
		transitions: [
			"armed->polling when the poll is due",
			"polling->armed when the read succeeds",
			"polling->backing-off when the read fails",
			"backing-off->polling when the backoff elapses",
			"armed->retired when the graph closes or the set evicts it",
		],
		store: "postgres:delta_watches",
		derived: [],
		idempotencyKey: "(thread_id)",
		events: ["room.watch", "room.watched"],
		authz: "server only, watching armed when operators are configured",
		degradation: "Delta down: exponential backoff, the watch is kept.",
		acceptance: [
			"Given an armed watch, when the server restarts, then only items after the stored cursor raise a notice.",
			"Given the set is full, when a new room arms, then the least recently active watch is retired and counted.",
		],
		dependsOn: ["CF-THREADS-01"],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-THREADS-05",
		surface: "threads",
		name: "Single-owner watcher leases across instances",
		problem: "Two server processes on one ledger would both watch a thread and wake agents twice, because ordering is only kept inside one process.",
		types: ["WatcherLease"],
		states: ["free", "held", "expired"],
		transitions: [
			"free->held when an instance wins the compare-and-set",
			"held->held when the holder renews",
			"held->expired when the TTL passes",
			"expired->held when another instance claims with a higher epoch",
		],
		store: "postgres:delta_watch_leases",
		derived: [],
		idempotencyKey: "(thread_id, epoch)",
		events: ["room.watch.leased"],
		authz: "server instance identity",
		degradation: "Lease store down: no new watches start and held ones stop at expiry.",
		acceptance: [
			"Given two instances, when both claim one thread, then exactly one polls it.",
			"Given a paused holder returns after takeover, then its stale epoch is refused and it emits no notice.",
		],
		dependsOn: ["CF-THREADS-04"],
		phase: 162,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-THREADS-06",
		surface: "threads",
		name: "Huddle deadline timers",
		problem: "A huddle has no timer, so a passed deadline is applied only when someone calls again and waiting participants are never told.",
		types: ["HuddleTimer"],
		states: ["scheduled", "firing", "fired", "cancelled"],
		transitions: [
			"scheduled->firing when dueAt passes",
			"firing->fired when the phase machine accepts the hold",
			"firing->scheduled when the ledger refuses the note",
			"scheduled->cancelled when the huddle lands first",
		],
		store: "postgres:huddle_timers",
		derived: [],
		idempotencyKey: "(huddle_id, reason)",
		events: ["huddle.held"],
		authz: "server timer acting as the kernel, never as a participant",
		degradation: "Scheduler down: the next call applies the limit as today.",
		acceptance: [
			"Given a deadline passes with no calls, then the huddle reads held and participants get one notice.",
			"Given close and timer race, then exactly one of landed or held is recorded first and no held follows landed.",
		],
		dependsOn: ["CF-STEERING-14"],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-THREADS-07",
		surface: "threads",
		name: "Cross-instance huddle ordering by epoch",
		problem: "Turns are serialised only inside one process, so two instances can both accept the last turn and exceed max_turns.",
		types: ["OrderedHuddle"],
		states: ["active", "held", "landed"],
		transitions: [
			"active->active when a turn commits against the current epoch",
			"active->held when the turn or deadline limit is reached",
			"held->landed when a participant closes",
			"active->landed when the opener closes",
		],
		store: "postgres:huddles",
		derived: ["greptime:agent_events"],
		idempotencyKey: "(huddle_id, epoch)",
		events: ["huddle.turn", "huddle.held", "huddle.landed"],
		authz: "current room access checked per call",
		degradation: "Database down: huddle moves are refused and nothing is sent to Delta.",
		acceptance: [
			"Given one remaining turn and two concurrent says on two instances, then one succeeds and one gets turn-limit.",
			"Given a stale epoch, then the move is rejected and can be retried on fresh state.",
		],
		dependsOn: [],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-THREADS-08",
		surface: "threads",
		name: "Recorded endorsement and dissent on huddle outcomes",
		problem: "The closing summary is stored as the closer's own words, so there is no way to tell which participants agreed or objected.",
		types: ["HuddlePosition"],
		states: ["open", "endorsed", "contested", "lapsed"],
		transitions: [
			"open->endorsed when every participant who took a turn endorses",
			"open->contested when any participant dissents",
			"contested->endorsed when dissent is withdrawn before the window ends",
			"open->lapsed when the window ends without positions",
		],
		store: "timescale:huddle_positions",
		derived: [],
		idempotencyKey: "(huddle_id, surface, summary_commitment)",
		events: ["huddle.position"],
		authz: "a participant records only its own position",
		degradation: "Store down: the close still lands and the outcome reads lapsed.",
		acceptance: [
			"Given one dissent, when the summary is recalled, then it is marked contested and names the surface.",
			"Given a position against an earlier summary text, then it is refused as stale.",
		],
		dependsOn: ["CF-THREADS-07"],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-THREADS-09",
		surface: "threads",
		name: "Huddle attendance tracked from notice to answer",
		problem: "woken can be 0 or noticed can be unknown, and nothing follows an invited surface from notice to answer or re-notices one whose session appears later.",
		types: ["HuddleAttendance"],
		states: ["invited", "noticed", "answered", "absent"],
		transitions: [
			"invited->noticed when a live session holds the notice and is seen",
			"noticed->answered when the surface takes a turn",
			"invited->noticed when a later session registers before the deadline",
			"noticed->absent when the huddle ends without its turn",
			"invited->absent when the huddle ends",
		],
		store: "spacetime:huddle_attendance",
		derived: ["timescale:huddle_attendance_history"],
		idempotencyKey: "(huddle_id, surface)",
		events: ["huddle.attendance"],
		authz: "room participants read, server writes",
		degradation: "SpacetimeDB down: attendance reads unknown and the wake receipt stands alone.",
		acceptance: [
			"Given a participant's session starts after the opening, then it is noticed once.",
			"Given a guest participant, then it is never counted or named.",
		],
		dependsOn: ["CF-THREADS-06"],
		phase: 163,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-THREADS-10",
		surface: "threads",
		name: "Successor huddles for held questions",
		problem: "A held huddle never restarts, and reopening loses the link to the question, the participants and the turns already spent.",
		types: ["HuddleLineage"],
		states: ["held", "reopened", "resolved"],
		transitions: [
			"held->reopened when a participant opens a successor naming it",
			"reopened->resolved when the successor lands",
			"reopened->held when the successor is itself held",
		],
		store: "postgres:huddle_lineage",
		derived: [],
		idempotencyKey: "(predecessor_id)",
		events: ["huddle.reopened"],
		authz: "predecessor participant",
		degradation: "Lineage missing: the successor opens as an ordinary huddle and says the link was not stored.",
		acceptance: [
			"Given a held huddle, when two participants reopen it at once, then one successor exists.",
			"Given a chain of three holds, then a further reopen requires an operator.",
		],
		dependsOn: ["CF-THREADS-07"],
		phase: 162,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-THREADS-11",
		surface: "threads",
		name: "Room membership reconciliation with removals",
		problem: "The configured invitee list is authoritative and re-invites once per process, so access removed in Delta silently comes back.",
		types: ["RoomMembership"],
		states: ["pending", "in-sync", "drifted", "removed"],
		transitions: [
			"pending->in-sync when the invite succeeds",
			"in-sync->drifted when Delta shows the person removed",
			"drifted->removed when an operator confirms",
			"drifted->pending when an operator restores",
			"in-sync->removed when the config drops the person",
		],
		store: "postgres:delta_room_members",
		derived: [],
		idempotencyKey: "(room, invitee)",
		events: ["room.member.changed"],
		authz: "operator for desired state",
		degradation: "Delta unreadable: observed is unknown and no invite is sent to a person marked removed.",
		acceptance: [
			"Given a removal in Delta, when the server restarts, then the person is not re-invited.",
			"Given an invite timeout, then it retries with backoff and the room post is not delayed.",
		],
		dependsOn: ["CF-THREADS-01"],
		phase: 163,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-THREADS-12",
		surface: "threads",
		name: "Audience re-evaluation on scope change",
		problem: "Who may read a room is checked when a call is made, but people and surfaces already in a thread keep reading after the task scope narrows.",
		types: ["RoomAudience"],
		states: ["aligned", "widened-pending", "exposed", "remediated"],
		transitions: [
			"aligned->exposed when the registry narrows below current members",
			"exposed->remediated when access is revoked or a new room supersedes",
			"aligned->widened-pending when the registry adds readers",
			"widened-pending->aligned when they are invited",
			"remediated->aligned when the audit passes",
		],
		store: "postgres:delta_room_audiences",
		derived: [],
		idempotencyKey: "(graph_id, scope_version)",
		events: ["room.audience.exposed", "room.audience.remediated"],
		authz: "operator",
		degradation: "Registry unreadable: treat as narrowed, stop posting.",
		acceptance: [
			"Given a surface loses its grant, then posts stop and an exposure is raised before the next send.",
			"Given two scope edits in flight, then only the newest version is applied.",
		],
		dependsOn: ["CF-THREADS-11"],
		phase: 163,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-THREADS-13",
		surface: "threads",
		name: "Governed forget for thread messages",
		problem: "Governed forget reaches the index, planes and ledger notes but not the words held in Delta threads.",
		types: ["MessageTombstone"],
		states: ["requested", "redacted", "unreachable"],
		transitions: [
			"requested->redacted when Delta confirms removal",
			"requested->unreachable when Delta offers no removal",
			"unreachable->redacted when a later sweep succeeds",
		],
		store: "postgres:delta_message_tombstones",
		derived: [],
		idempotencyKey: "(forget_id, message_id)",
		events: ["room.message.forgotten"],
		authz: "forget operator",
		degradation: "Delta down: the forget receipt lists the thread layer in not_reached and complete stays false.",
		acceptance: [
			"Given a forgotten message, when room_read runs, then its text is withheld even if Delta still returns it.",
			"Given Delta cannot delete, then the receipt never claims completion.",
		],
		dependsOn: ["CF-THREADS-01"],
		phase: 163,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-THREADS-14",
		surface: "threads",
		name: "Salted message commitments",
		problem: "The ledger records no body, length or digest, so nobody can later prove what a message said or that it was not altered in Delta.",
		types: ["MessageCommitment"],
		states: ["committed", "anchored", "verifiable", "erased"],
		transitions: [
			"committed->anchored when the hour root covering it is anchored",
			"anchored->verifiable when the salt is present",
			"verifiable->erased when the salt is destroyed by forget",
			"committed->erased when forgotten before anchoring",
		],
		store: "timescale:message_commitments",
		derived: ["greptime:agent_events"],
		idempotencyKey: "(thread_id, message_id)",
		events: ["room.message.committed"],
		authz: "scope readers verify, server writes",
		degradation: "Salt store down: the delivery is recorded without a commitment and counted.",
		acceptance: [
			"Given an altered Delta item, when verified, then the commitment mismatches.",
			"Given the salt is erased, then the ledger still verifies and the text is unguessable from it.",
		],
		dependsOn: ["CF-THREADS-13", "CF-LEDGER-14"],
		phase: 159,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-THREADS-15",
		surface: "threads",
		name: "Connector binding reconciliation",
		problem: "The SpacetimeDB connector bindings and the server's thread ids are maintained separately and nothing reports when they point at different threads.",
		types: ["BindingDivergence"],
		states: ["detected", "acknowledged", "repaired"],
		transitions: [
			"detected->acknowledged when an operator reviews it",
			"acknowledged->repaired when unbind and rebind completes",
			"detected->repaired when the connector gains the missing thread id",
		],
		store: "postgres:delta_binding_divergences",
		derived: [],
		idempotencyKey: "(binding_id, connector_thread_id, registry_thread_id)",
		events: ["room.binding.diverged"],
		authz: "operator only, as for unbind",
		degradation: "SpacetimeDB down: the sweep skips and reports its age.",
		acceptance: [
			"Given a mismatched thread id, then one finding is raised and re-sweeps add none.",
			"Given a rebind during the sweep, then the finding is closed rather than applied to the new binding.",
		],
		dependsOn: ["CF-THREADS-01"],
		phase: 163,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-THREADS-16",
		surface: "threads",
		name: "Structured in-room handoff with acceptance",
		problem: "A handoff between agents is a free-text message, so ownership of nodes is ambiguous until someone happens to claim them.",
		types: ["ThreadHandoff", "ArtefactRef"],
		states: ["offered", "accepted", "declined", "expired"],
		transitions: [
			"offered->accepted when the recipient accepts at the current lease epoch",
			"offered->declined when the recipient declines",
			"offered->expired when the TTL passes",
		],
		store: "postgres:thread_handoffs",
		derived: ["hindsight:area-orchestration"],
		idempotencyKey: "(graph_id, from_surface, lease_epoch)",
		events: ["handoff.offered", "handoff.accepted"],
		authz: "current lease holder offers, named recipient accepts",
		degradation: "Delta down: the offer is recorded and shown in the recipient's session brief.",
		acceptance: [
			"Given accept, then node ownership moves in the same transaction as the handoff state.",
			"Given the lease epoch advanced after the offer, then accept is refused stale.",
		],
		dependsOn: ["CF-THREADS-01", "CF-THREADS-22"],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-THREADS-17",
		surface: "threads",
		name: "Tracked asks with due times",
		when: ["answer a question another agent asked me with a deadline", "what requests are waiting on me"],
		problem: "A question posted to another agent carries no expectation of reply, so unanswered asks vanish into the thread.",
		types: ["ThreadAsk"],
		states: ["asked", "answered", "overdue", "withdrawn"],
		transitions: [
			"asked->answered when the addressee posts a reply naming the ask",
			"asked->overdue when dueAt passes",
			"overdue->answered when a late reply arrives",
			"asked->withdrawn when the asker withdraws",
		],
		store: "postgres:thread_asks",
		derived: ["dragonfly:context-window"],
		idempotencyKey: "(thread_id, message_id)",
		events: ["room.ask", "room.ask.answered", "room.ask.overdue"],
		authz: "asker creates and withdraws, addressee answers",
		degradation: "Timer down: overdue is derived on read.",
		acceptance: [
			"Given an open ask, when the addressee starts a session, then the ask is in its brief.",
			"Given a reply from a third surface, then the ask stays open.",
		],
		dependsOn: ["CF-THREADS-03"],
		phase: 162,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-THREADS-18",
		surface: "threads",
		name: "Thread messages in the agent context window",
		problem: "Room messages reach an agent only if it chooses to call room_read, so relevant discussion is absent from its context.",
		types: ["ThreadContextSlice"],
		states: ["assembled", "injected", "consumed", "stale"],
		transitions: [
			"assembled->injected when the harness takes it at a turn boundary",
			"injected->consumed when the cursor advances past it",
			"assembled->stale when newer messages arrive first",
		],
		store: "dragonfly:ctx:<surface>:<session>",
		derived: ["timescale:context_assemblies"],
		idempotencyKey: "(session_id, newest_item_id)",
		events: ["context.thread.injected"],
		authz: "only rooms the session's surface may read",
		degradation: "Cache or Delta down: the turn proceeds without the slice.",
		acceptance: [
			"Given more unread than the budget, then the slice reports the omitted count and keeps operator instructions.",
			"Given access was revoked since assembly, then nothing is injected.",
		],
		dependsOn: ["CF-THREADS-03", "CF-THREADS-12", "CF-STEERING-18"],
		phase: 160,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-THREADS-19",
		surface: "threads",
		name: "Cited thread digests into memory",
		problem: "Only a huddle summary reaches memory, so decisions reached in ordinary room talk are lost once they scroll out of the window.",
		types: ["ThreadDigest"],
		states: ["proposed", "cited", "accepted", "rejected"],
		transitions: [
			"proposed->cited when every claim names item ids in range",
			"proposed->rejected when a citation is missing",
			"cited->accepted when a participant confirms",
			"cited->rejected when a participant objects",
		],
		store: "postgres:thread_digests",
		derived: ["hindsight:threads"],
		idempotencyKey: "(thread_id, from_item_id, to_item_id)",
		events: ["room.digest"],
		authz: "participant proposes and confirms, scope readers read",
		degradation: "Model or Delta down: no digest; the range stays pending.",
		acceptance: [
			"Given overlapping digest runs, then one digest per range is stored.",
			"Given a cited item is forgotten, then the digest is withdrawn from recall.",
		],
		dependsOn: ["CF-THREADS-03", "CF-THREADS-13"],
		phase: 160,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-THREADS-20",
		surface: "threads",
		name: "Agent wake loop breaker",
		when: ["agents keep waking each other in a loop", "may I wake another agent"],
		problem: "A post wakes other agents whose replies wake the sender again, limited only by the steering queue's rate, so two agents can ping-pong indefinitely.",
		types: ["WakeChain"],
		states: ["open", "suppressed", "closed"],
		transitions: [
			"open->open when a reply extends the chain within the hop limit",
			"open->suppressed when a surface repeats or hops exceed the limit",
			"suppressed->open when an operator or human posts",
			"open->closed when the chain idles out",
		],
		store: "dragonfly:wake-chain:<root>",
		derived: ["timescale:wake_chain_history"],
		idempotencyKey: "(root_message_id, hops)",
		events: ["room.wake", "room.wake.suppressed"],
		authz: "server only",
		degradation: "Cache down: fall back to existing queue rate limits and count it.",
		acceptance: [
			"Given two auto-replying agents, then wakes stop at the hop limit while messages still deliver.",
			"Given a human posts after suppression, then agents are woken again.",
		],
		dependsOn: ["CF-THREADS-02"],
		phase: 162,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-THREADS-21",
		surface: "threads",
		name: "Operator instruction execution tracking",
		problem: "A message marked as an operator instruction is re-presented on every read and nothing records which session acted on it.",
		types: ["OperatorInstruction"],
		states: ["unclaimed", "claimed", "done", "declined"],
		transitions: [
			"unclaimed->claimed when one session takes it",
			"claimed->done when the session reports with a receipt event",
			"claimed->declined when the session refuses with a reason",
			"claimed->unclaimed when the session's lease expires",
		],
		store: "postgres:room_instructions",
		derived: ["greptime:agent_events"],
		idempotencyKey: "(thread_id, message_id)",
		events: ["room.instruction.claimed", "room.instruction.done"],
		authz: "listed operator authors, addressed surface claims",
		degradation: "Store down: the message is shown as not actionable rather than executed twice.",
		acceptance: [
			"Given two sessions read one instruction, then only one claims it.",
			"Given an unlisted author or a sender key, then no instruction record is created.",
		],
		dependsOn: ["CF-THREADS-03"],
		phase: 163,
		priority: "P0",
		status: "built",
	},
	{
		id: "CF-THREADS-22",
		surface: "threads",
		name: "Content-addressed artefact references in rooms",
		problem: "Agents paste diffs and logs into 4000-character messages or refer to local paths the reader cannot open.",
		types: ["ArtefactRef"],
		states: ["declared", "stored", "verified", "missing"],
		transitions: [
			"declared->stored when the bytes upload",
			"stored->verified when the hash matches",
			"verified->missing when retention removes the bytes",
			"declared->missing when upload never completes",
		],
		store: "s3:room-artefacts",
		derived: ["postgres:room_artefact_index"],
		idempotencyKey: "sha256",
		events: ["room.artefact.added"],
		authz: "inherits the room's audience",
		degradation: "Object store down: the post goes without the reference and says so.",
		acceptance: [
			"Given the same bytes shared twice, then one object is stored.",
			"Given content that trips the secret scanner, then upload is refused.",
		],
		dependsOn: ["CF-THREADS-12"],
		phase: 163,
		priority: "P1",
		status: "built",
	},
	{
		id: "CF-THREADS-23",
		surface: "threads",
		name: "Room closure and retention at task end",
		problem: "Rooms and inboxes outlive their task indefinitely, keeping watches, cursors and invitees alive.",
		types: ["RoomRetention"],
		states: ["active", "closing", "sealed", "expired"],
		transitions: [
			"active->closing when the graph lands",
			"closing->sealed when the final digest is stored",
			"closing->active when the task reopens",
			"sealed->expired when the retention window passes",
		],
		store: "postgres:delta_room_retention",
		derived: ["databend:room_activity"],
		idempotencyKey: "(graph_id, closed_at)",
		events: ["room.sealed", "room.expired"],
		authz: "operator sets retention, server applies",
		degradation: "Delta down: the room stays closing and local watches still retire.",
		acceptance: [
			"Given a sealed room, then room_post is refused room-sealed.",
			"Given a reopen during closing, then the room returns to active with its cursors.",
		],
		dependsOn: ["CF-THREADS-04", "CF-THREADS-19"],
		phase: 164,
		priority: "P2",
		status: "built",
	},
	{
		id: "CF-THREADS-24",
		surface: "threads",
		name: "Escalation relay to the parent task room",
		problem: "A blocker raised in a child task's room is invisible to the parent's participants unless someone copies it by hand.",
		types: ["RoomEscalation"],
		states: ["raised", "relayed", "resolved", "dropped"],
		transitions: [
			"raised->relayed when the parent room accepts a redacted copy",
			"relayed->resolved when a parent participant answers",
			"raised->dropped when the parent audience may not read the child scope",
		],
		store: "postgres:room_escalations",
		derived: [],
		idempotencyKey: "(child_graph_id, source_message_id)",
		events: ["room.escalated", "room.escalation.resolved"],
		authz: "sender must be granted both scopes",
		degradation: "Delta down: the escalation waits in the outbox.",
		acceptance: [
			"Given a retried escalation, then the parent sees one copy.",
			"Given the parent audience is wider than the child scope, then nothing is relayed.",
		],
		dependsOn: ["CF-THREADS-02", "CF-THREADS-12"],
		phase: 163,
		priority: "P2",
		status: "built",
	},
] as const satisfies readonly FeatureSpec<ThreadsTypes>[];
