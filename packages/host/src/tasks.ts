// Task state and the openTask contract (D-06, D-08, D-13). No rivet import: every collaborator
// (substrate client, VM handle factory, model-route hook, store) arrives through the constructor,
// so tasks.test.ts drives TaskService with fakes.
//
// One task = one node of one graph = one Claude Code session in the graph's VM, session id = node
// id. The record on disk is what survives a host restart; the live session state is read from the
// VM on every status call and folded into exit_code by the pure pollCode.

import { createHash } from "node:crypto";
import { chmodSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { TEST_RUN_LABEL, type Route, sessionEnv, type TestsRoute, trackerRoute, worktreeFor } from "./options.ts";
import { SUBSTRATE_PROXY_URL } from "./substrate-proxy.ts";
import { GRAPH_LABEL, isValidGraphId } from "./sandbox-options.ts";
import {
	ADDITIONAL_INSTRUCTIONS,
	isValidIdentifier,
	isValidNodeId,
	isValidRepoSlug,
	renderPrompt,
	type Skill,
	seedFiles,
	type TrackerLocators,
	VM_WORK,
} from "./seed.ts";
import {
	type ClaimReply,
	type CompleteReply,
	type Dod,
	type GraphNodeView,
	type GraphView,
	HEARTBEAT_INTERVAL_MS,
	type HeartbeatReply,
	heartbeatDue,
	HOST_SURFACE,
	type LeaseStoreLike,
} from "./substrate.ts";

export type PendingApproval = { request_id: string; tool: string; at: string; deadlineMs?: number };
/** Default approval deadline (D33-05): 900 s, the same ladder as the lease TTL and the claim timeout. */
export const APPROVAL_TIMEOUT_MS = 900_000;

/**
 * SUBSTRATE_APPROVAL_TIMEOUT_S in seconds (D33-05); malformed values fall back to the
 * default. Pure for tests — main.ts wires process.env through it.
 */
export function parseApprovalTimeoutMs(raw: string | undefined, log?: (line: string) => void): number {
	const seconds = raw === undefined || raw.trim() === "" ? NaN : Number(raw);
	if (!Number.isFinite(seconds) || seconds <= 0) {
		if (raw !== undefined && raw.trim() !== "") log?.(`[substrate-host] invalid SUBSTRATE_APPROVAL_TIMEOUT_S ${raw}: using default 900 s`);
		return APPROVAL_TIMEOUT_MS;
	}
	return Math.floor(seconds * 1000);
}

export type SeededFile = { path: string; sha256: string; bytes: number };

/**
 * The task's node on the Graph Phase Continuum. `held` waits for an explicit repropose; `landed` is terminal
 * and needs evidence that the graph node was completed.
 */
export type TaskPhase = "proposed" | "active" | "gated" | "held" | "landed";

/** A phase edge not yet accepted by the event ledger. */
export type PendingTransition = { seq: number; from: TaskPhase; to: TaskPhase; at: string; reason: string; receipt?: string };

/** An earlier attempt of the same node, kept when a held task is reproposed. */
export type ArchivedAttempt = Pick<
	TaskRecord,
	"attempt" | "hold_reason" | "exit_code" | "last_error" | "last_stop_reason" | "opened_at" | "prompt_count" | "resumes"
>;

/** Continuation prompts one attempt may get across host restarts before it is held. */
export const MAX_RESUMES = 3;
/** Transitions kept while the ledger refuses or cannot be reached; beyond this, the oldest non-terminal whose coalesced successor stays legal is dropped (and logged) — transitions needed to reach a queued landed are retained, never dropped into a gap. */
const OUTBOX_MAX = 32;
/** Bounded wait for a superseded prior turn after it has been cancelled/unloaded before repropose replaces its record. */
const PRIOR_TURN_SETTLE_TIMEOUT_MS = 2000;
/** completionEvidence retries in the settle path when the graph read is unavailable (not when the node is definitively uncompleted). */
const COMPLETION_EVIDENCE_ATTEMPTS = 3;

export type TaskRecord = {
	graph_id: string;
	node_id: string;
	identifier: string;
	repo: string;
	session_id: string;
	prompt_count: number;
	turn_in_flight: boolean;
	last_stop_reason: string | null;
	exit_code: number | null;
	released: boolean;
	pending_approvals: PendingApproval[];
	opened_at: string;
	last_error: string | null;
	seeded: SeededFile[];
	/** D-07: continuation prompts sent after host restarts; the next key is `<gid>:<nid>:resume:<resumes + 1>`. */
	resumes: number;
	/** Approval requests that died with an interrupted turn (count only; they can never be answered). */
	stale_approvals: number;
	/** 03-07: set once by the host's own pr-create (T-03-07-04/05); null until a PR is opened. */
	pr_url: string | null;
	pr_number: number | null;
	/** D-10: when the PR fields reached the trackers and who wrote them (T-03-07-06). */
	synced_at: string | null;
	sync_by: SyncBy | null;
	/** D-13: taps that answered allow_once. Old records read as 0. */
	approvals_allowed: number;
	/** D-13: taps that answered reject_once. Old records read as 0. */
	approvals_denied: number;
	/** Written only by TaskService's persist, from `phaseOf`. */
	phase?: TaskPhase;
	hold_reason?: string | null;
	/** Generation bumped every time a hold is created after the record exists, so a repropose can tell a hold created during its awaits (e.g. a kill) from the hold it started from. */
	hold_seq?: number;
	/** What shows the node was completed; non-null means `landed`. */
	landed_evidence?: string | null;
	/** 1 for the first launch, +1 per repropose. */
	attempt?: number;
	history?: ArchivedAttempt[];
	transition_seq?: number;
	outbox?: PendingTransition[];
};

export function phaseOf(record: TaskRecord): TaskPhase {
	// Landed needs evidence: a stored phase alone (legacy/bypassed write) never lands,
	// or persist()/drainOutbox would emit a passed transition citing the literal 'landed'.
	if (record.landed_evidence) return "landed";
	// Held is an explicit state (a hold_reason stamped by the path that ended the turn),
	// never inferred from `!turn_in_flight`: a freshly proposed record before its first
	// prompt, or one merely mid-launch, must not read held.
	if (record.hold_reason) return "held";
	if (record.turn_in_flight) return record.pending_approvals.length > 0 ? "gated" : "active";
	// No turn in flight and no hold: a finished legacy record (no phase, no evidence)
	// keeps no held semantics — fall back to its stored phase, else proposed.
	return record.phase && record.phase !== "landed" ? record.phase : "proposed";
}

/** model: the sync host function; model_mcp: in-VM ultrathink-sync verified read-only; host: the turn-settle backstop. */
export type SyncBy = "model" | "model_mcp" | "host";

/**
 * Records written by earlier plans lack later fields: resume counters read as 0 (T-03-06-01: the
 * key must stay numeric), PR and sync fields as null.
 */
export function withRecordDefaults(record: TaskRecord): TaskRecord {
	record.resumes = Number.isInteger(record.resumes) ? record.resumes : 0;
	record.stale_approvals = Number.isInteger(record.stale_approvals) ? record.stale_approvals : 0;
	record.pr_url = typeof record.pr_url === "string" ? record.pr_url : null;
	record.pr_number = Number.isInteger(record.pr_number) ? record.pr_number : null;
	record.synced_at = typeof record.synced_at === "string" ? record.synced_at : null;
	record.sync_by = record.sync_by === "model" || record.sync_by === "model_mcp" || record.sync_by === "host" ? record.sync_by : null;
	record.approvals_allowed = Number.isInteger(record.approvals_allowed) ? record.approvals_allowed : 0;
	record.approvals_denied = Number.isInteger(record.approvals_denied) ? record.approvals_denied : 0;
	record.attempt ??= 1;
	record.history ??= [];
	record.transition_seq ??= 0;
	record.outbox ??= [];
	record.landed_evidence ??= null;
	record.hold_reason ??= null;
	record.hold_seq ??= 0;
	record.pending_approvals ??= [];
	// Reconcile the stored phase with the fields on every load: a record saved by older code (or
	// written bypassing persist) can carry a stale `phase` that phaseOf would not produce.
	// Load never invents a hold_reason: a legacy finished record without one was never held,
	// so it must not mutate into held/reproposable on load.
	record.phase = phaseOf(record);
	return record;
}

/** D-07: the tasks whose turn a host restart cut short — in flight, still claimed, not finished. */
export function interruptedTasks(records: readonly TaskRecord[]): TaskRecord[] {
	return records.filter((r) => r.turn_in_flight && !r.released && r.exit_code === null);
}

/** The continuation prompt (D-07): the model resumes from the worktree and its first prompt's steps. */
export const RESUME_TEXT =
	"substrate-host restarted during your last turn. Continue the same task from the files in /home/agentos/work and the numbered steps of your first prompt; do not repeat steps that already succeeded.";

export type OpenRequest = { graph_id: string; node_id: string; identifier: string; repo: string; worktree: string };

export type SessionStatus = "idle" | "running" | "waiting" | "failed";

/**
 * The dispatcher's poll(): null while the turn runs or waits on an approval, 0 after a clean
 * end_turn, 1 for every other outcome (another stop reason, a failed session, a failed prompt).
 */
export function pollCode(
	record: Pick<TaskRecord, "turn_in_flight" | "last_stop_reason" | "last_error">,
	sessionState?: string | null,
): 0 | 1 | null {
	if (record.last_error) return 1;
	if (sessionState === "failed") return 1;
	if (record.turn_in_flight) return null;
	if (sessionState === "running" || sessionState === "waiting") return null;
	if (record.last_stop_reason === null || record.last_stop_reason === undefined) return null;
	return record.last_stop_reason === "end_turn" ? 0 : 1;
}

export type Validation = { ok: true; request: OpenRequest } | { ok: false; error: string };

/** POST /tasks body: every id checked with the dispatcher's patterns, worktree pinned to the graph's. */
export function validateOpenRequest(body: unknown): Validation {
	if (typeof body !== "object" || body === null) return { ok: false, error: "body must be a JSON object" };
	const b = body as Record<string, unknown>;
	if (!isValidGraphId(b.graph_id)) return { ok: false, error: "graph_id is missing or invalid" };
	if (!isValidNodeId(b.node_id)) return { ok: false, error: "node_id is missing or invalid" };
	if (!isValidIdentifier(b.identifier)) return { ok: false, error: "identifier is missing or invalid" };
	if (!isValidRepoSlug(b.repo)) return { ok: false, error: "repo is missing or invalid" };
	const worktree = worktreeFor(b.graph_id);
	if (b.worktree !== worktree) return { ok: false, error: `worktree must be ${worktree}` };
	return {
		ok: true,
		request: { graph_id: b.graph_id, node_id: b.node_id, identifier: b.identifier, repo: b.repo, worktree },
	};
}

export type HostCallTarget = { graphId: string; nodeId: string; sessionId: string } | { error: string };

/**
 * The one guard every VM host function runs first (T-03-03-02): the graph comes from the actor
 * key, the claim session from the task record, and the guest may only name a node of its own
 * graph. A guest --graph or --session is refused before anything is looked up.
 */
export function hostCallTarget(
	actorKey: readonly unknown[],
	argv: readonly string[],
	lookup: (graphId: string, nodeId: string) => Pick<TaskRecord, "session_id"> | null | undefined,
): HostCallTarget {
	const graphId = actorKey[0];
	if (!isValidGraphId(graphId)) return { error: "actor key does not name a valid graph id" };
	let nodeId: string | undefined;
	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--graph" || arg?.startsWith("--graph=") || arg === "--session" || arg?.startsWith("--session=")) {
			return { error: "graph and session are fixed by the host; only --node may be given" };
		}
		if (arg === "--node") {
			nodeId = argv[i + 1];
			i++;
		} else if (arg?.startsWith("--node=")) {
			nodeId = arg.slice("--node=".length);
		}
	}
	if (!isValidNodeId(nodeId)) return { error: "--node is missing or invalid" };
	const record = lookup(graphId, nodeId);
	if (!record) return { error: `no task for node ${nodeId} in this VM` };
	return { graphId, nodeId, sessionId: record.session_id };
}

export type TaskStoreLike = {
	get(graphId: string, nodeId: string): TaskRecord | null;
	save(record: TaskRecord): void;
	list(): TaskRecord[];
};

/** One JSON file per task under <dir>/<gid>--<nid>.json, mode 0600, written via temp + rename. */
export class TaskStore implements TaskStoreLike {
	dir: string;

	constructor(dir: string) {
		this.dir = dir;
		mkdirSync(dir, { recursive: true, mode: 0o700 });
	}

	path(graphId: string, nodeId: string): string {
		if (!isValidGraphId(graphId) || !isValidNodeId(nodeId)) throw new Error("invalid task key");
		return join(this.dir, `${graphId}--${nodeId}.json`);
	}

	get(graphId: string, nodeId: string): TaskRecord | null {
		try {
			return withRecordDefaults(JSON.parse(readFileSync(this.path(graphId, nodeId), "utf8")) as TaskRecord);
		} catch (cause) {
			if ((cause as { code?: unknown }).code === "ENOENT") return null;
			throw cause;
		}
	}

	save(record: TaskRecord): void {
		const target = this.path(record.graph_id, record.node_id);
		const tmp = `${target}.${process.pid}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
		try {
			renameSync(tmp, target);
		} catch (cause) {
			rmSync(tmp, { force: true });
			throw cause;
		}
	}

	list(): TaskRecord[] {
		const records: TaskRecord[] = [];
		for (const name of readdirSync(this.dir).sort()) {
			if (!name.endsWith(".json")) continue;
			records.push(withRecordDefaults(JSON.parse(readFileSync(join(this.dir, name), "utf8")) as TaskRecord));
		}
		return records;
	}
}

/** In-memory store for tests and for hosts that prefer not to persist (never the production unit). */
export class MemoryTaskStore implements TaskStoreLike {
	records: Map<string, TaskRecord>;

	constructor() {
		this.records = new Map();
	}

	get(graphId: string, nodeId: string): TaskRecord | null {
		return this.records.get(`${graphId}--${nodeId}`) ?? null;
	}

	save(record: TaskRecord): void {
		this.records.set(`${record.graph_id}--${record.node_id}`, record);
	}

	list(): TaskRecord[] {
		return [...this.records.values()];
	}
}

/** One entry of the durable sandbox→task map (U2): which task a live sandbox belongs to. */
export type SandboxStateEntry = {
	graph_id: string;
	/** The acquiring task's node, when a caller knows it; the provider learns only the graph, so it writes null. */
	node_id: string | null;
	/** The dispatcher identifier of that task, null with node_id. */
	task: string | null;
	/** When the sandbox was recorded (ISO 8601). */
	opened_at: string;
	/**
	 * U1×U2: the exact iptables delete argv lists for the sandbox's standing DOCKER-USER rules,
	 * recorded when the provider applies them so a crash's orphans stay removable after a restart
	 * (the provider's in-process rule memory dies with the process). `[]` when no rules were
	 * composed (the internal bridge is deny-all by docker); null once the deletes ran. Absent in
	 * entries written before this field existed and read as none.
	 */
	egress_cleanup?: string[][] | null;
};

/**
 * The sandbox reconciliation state (U2): sandbox id → owning task in one 0600 JSON file beside
 * the task records (the approvals.json idiom: a single state file in the unit's storage root),
 * written atomically via temp + rename (the TaskStore idiom). Every method is best-effort by
 * contract: a failed read is an empty map and a failed write a stderr warning — reconciliation
 * only loses its memory, a state problem is never a task failure.
 */
export class SandboxStateStore {
	path: string;
	private warn: (line: string) => void;

	constructor(path: string, warn?: (line: string) => void) {
		this.path = path;
		this.warn = warn ?? ((line) => process.stderr.write(`[substrate-host] ${line}\n`));
	}

	private read(): Record<string, SandboxStateEntry> {
		try {
			const parsed = JSON.parse(readFileSync(this.path, "utf8")) as unknown;
			if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
			return parsed as Record<string, SandboxStateEntry>;
		} catch (cause) {
			const code = typeof cause === "object" && cause !== null && "code" in cause ? cause.code : undefined;
			if (code !== "ENOENT") {
				this.warn(`sandbox state ${this.path} unreadable: ${String(cause)}`);
			}
			return {};
		}
	}

	private write(entries: Record<string, SandboxStateEntry>): void {
		const tmp = `${this.path}.${process.pid}.tmp`;
		try {
			mkdirSync(dirname(this.path), { recursive: true, mode: 0o700 });
			writeFileSync(tmp, `${JSON.stringify(entries, null, 2)}\n`, { mode: 0o600 });
			renameSync(tmp, this.path);
			chmodSync(this.path, 0o600);
		} catch (cause) {
			rmSync(tmp, { force: true });
			this.warn(`sandbox state ${this.path} write failed: ${String(cause)}`);
		}
	}

	/** Record the sandbox a task acquired; overwrites any previous entry for the id. */
	record(sandboxId: string, entry: SandboxStateEntry): void {
		const entries = this.read();
		entries[sandboxId] = entry;
		this.write(entries);
	}

	/** Drop the entry of a sandbox torn down or found gone; an absent id is a no-op. */
	forget(sandboxId: string): void {
		const entries = this.read();
		if (!(sandboxId in entries)) return;
		delete entries[sandboxId];
		this.write(entries);
	}

	/**
	 * U1×U2: pop the egress delete argvs recorded for one sandbox, clearing the field on the
	 * same atomic write; the caller executes them best-effort (runEgressCleanup,
	 * sandbox-provider.ts). A delete can only ever remove a standing deny rule, so clearing
	 * unconditionally — a failed delete is not retried — leaves access narrower, never wider.
	 * [] when none were recorded.
	 */
	takeEgressCleanup(sandboxId: string): string[][] {
		const entries = this.read();
		const entry = entries[sandboxId];
		const cleanup = entry?.egress_cleanup;
		if (entry === undefined || !cleanup || cleanup.length === 0) return [];
		entry.egress_cleanup = null;
		this.write(entries);
		return cleanup;
	}

	list(): Array<SandboxStateEntry & { sandbox_id: string }> {
		return Object.entries(this.read()).map(([sandbox_id, entry]) => ({ sandbox_id, ...entry }));
	}
}

/** One live container as the provider's enumeration reports it (U2). */
export type SandboxListing = {
	sandbox_id: string;
	/** The container's docker labels; the ones this host stamps are `substrate.graph_id` and `substrate.test_run`. */
	labels: Record<string, string>;
	/** Docker's state string ("running", "exited", …). */
	state: string;
};

/** Whether a container carries a label this host stamps on the containers it starts (U2). */
export function isHostSandboxLabel(labels: Record<string, string> | undefined): boolean {
	return labels !== undefined && (GRAPH_LABEL in labels || TEST_RUN_LABEL in labels);
}

export type SandboxReconcileDeps = {
	/** Live containers from the provider: everything on the daemon, host-owned by label, foreign unlabeled. */
	enumerate: () => Promise<SandboxListing[]>;
	/** The durable sandbox→task map (the U2 state file). */
	state: Pick<SandboxStateStore, "list" | "forget">;
	/**
	 * Best-effort delete of a dead sandbox's standing egress rules — the recorded argvs of an
	 * entry being forgotten. Docker's AutoRemove tears the container down but leaves DOCKER-USER
	 * rules standing, so this must run before the entry (the deletes' only home) is dropped.
	 * main.ts wires sandbox-provider's runEgressCleanup.
	 */
	runEgressCleanup: (sandboxId: string) => void;
	/** The task record of a graph, or null; whether it still owns a sandbox is decided here. */
	taskFor: (graphId: string) => Pick<TaskRecord, "graph_id" | "released"> | null;
	/** Provider teardown by id; only host-labeled ids are ever passed — the classification here is the guard. */
	terminate: (sandboxId: string) => Promise<void>;
	/** One warning event per removed orphan; best-effort, wired to events_emit by main.ts. */
	warn?: (payload: { action: string; sandbox_id: string }) => void;
	log?: (line: string) => void;
	/** Where stderr notes go (foreign containers, enumeration failure); default process.stderr. */
	stderr?: (line: string) => void;
};

export type SandboxReconcileResult = {
	ok: boolean;
	/** Live sandboxes of still-claimed tasks, left running for their continuation (re-attach). */
	reattached: string[];
	/** Host-labeled containers removed as orphans. */
	terminated: string[];
	/** Foreign containers reported to stderr and never touched. */
	foreign: string[];
};

/**
 * Boot reconciliation (U2): a host restart must orphan nothing. Every live container is
 * classified: a sandbox the state file maps to a still-claimed task is re-attached — its record
 * stays in flight, so the boot's `resumeInterrupted` (D-07) sends the continuation and rearms
 * the heartbeat; any other host-labeled container is an orphan — terminated, one warning event,
 * its state entry dropped; unlabeled containers are foreign — a stderr note, never a terminate
 * call. Best-effort by contract: an enumeration failure is one stderr warning and a fail-open
 * boot, a failed terminate is a stderr note for that container alone, and this function never
 * throws.
 */
export async function reconcileSandboxes(deps: SandboxReconcileDeps): Promise<SandboxReconcileResult> {
	const log = deps.log ?? (() => undefined);
	const stderr = deps.stderr ?? ((line) => process.stderr.write(`${line}\n`));
	const result: SandboxReconcileResult = { ok: true, reattached: [], terminated: [], foreign: [] };
	let live: SandboxListing[];
	try {
		live = await deps.enumerate();
	} catch (cause) {
		stderr(`[substrate-host] sandbox reconcile skipped: enumeration failed: ${String(cause)} (serving anyway)`);
		return { ...result, ok: false };
	}
	const known = new Map<string, SandboxStateEntry & { sandbox_id: string }>(
		deps.state.list().map((entry) => [entry.sandbox_id, entry]),
	);
	const liveIds = new Set(live.map((box) => box.sandbox_id));
	// State hygiene: an entry whose sandbox is gone dies with it, so no later boot re-adopts a
	// phantom — but its recorded egress deletes run first. The container vanished while the host
	// was down (AutoRemove, a crash, manual removal), which never touches DOCKER-USER rules; the
	// entry is the only place the deletes survive. Best-effort: a failed run is one stderr note
	// and the forget proceeds — a standing rule only narrows.
	for (const sandboxId of known.keys()) {
		if (liveIds.has(sandboxId)) continue;
		try {
			deps.runEgressCleanup(sandboxId);
		} catch (cause) {
			stderr(`[substrate-host] phantom sandbox ${sandboxId.slice(0, 12)} egress cleanup failed: ${String(cause)}`);
		}
		deps.state.forget(sandboxId);
	}
	for (const box of live) {
		const short = box.sandbox_id.slice(0, 12);
		if (!isHostSandboxLabel(box.labels)) {
			result.foreign.push(box.sandbox_id);
			stderr(`[substrate-host] foreign container ${short} is not labeled by this host; left untouched`);
			continue;
		}
		const entry = known.get(box.sandbox_id);
		const task = entry ? deps.taskFor(entry.graph_id) : null;
		if (entry && task !== null && !task.released && box.state === "running") {
			result.reattached.push(box.sandbox_id);
			log(`[substrate-host] sandbox re-attached ${short} (graph ${entry.graph_id})`);
			continue;
		}
		try {
			await deps.terminate(box.sandbox_id);
		} catch (cause) {
			stderr(`[substrate-host] orphan sandbox ${short} remove failed: ${String(cause)}`);
			continue;
		}
		result.terminated.push(box.sandbox_id);
		if (entry) deps.state.forget(box.sandbox_id);
		deps.warn?.({ action: "host.orphan", sandbox_id: box.sandbox_id });
		log(`[substrate-host] orphan sandbox removed ${short}${entry ? ` (stale state, graph ${entry.graph_id})` : " (unknown to task state)"}`);
	}
	return result;
}

/** The slice of a rivet VM handle TaskService drives; vm.ts's client handle satisfies it. */
export type VmHandle = {
	filesystem: {
		mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
		writeFile(path: string, content: string | Uint8Array): Promise<void>;
		readFile(path: string): Promise<Uint8Array>;
	};
	sessions: {
		open(input: {
			sessionId: string;
			agent: string;
			cwd: string;
			env: Record<string, string>;
			mcpServers: Array<{ type: "http"; name: string; url: string; headers: Array<{ name: string; value: string }> }>;
			permissionPolicy: "ask";
			additionalInstructions: string;
		}): Promise<void>;
		prompt(input: {
			sessionId: string;
			idempotencyKey: string;
			content: Array<{ type: "text"; text: string }>;
		}): Promise<{ stopReason: string }>;
		get(input: { sessionId: string }): Promise<{ state: { status: string }; latestSequence: number }>;
		readHistory(input: { sessionId: string }): Promise<{ events: unknown[] }>;
		cancelPrompt(input: { sessionId: string }): Promise<unknown>;
		unload(input: { sessionId: string }): Promise<void>;
	};
	/** The only answer path (D-13). vm.ts never calls this; the broker does, through TaskService. */
	respondPermission(input: { sessionId: string; requestId: string; optionId: string }): Promise<{ status: "accepted" | "not_pending" }>;
};

export type SubstrateLike = {
	graphGet(graphId: string): Promise<GraphView | null>;
	graphClaim(graphId: string, nodeId: string, surface: string, sessionId: string): Promise<{ claimed: boolean; reason?: string | undefined }>;
	claimAndPersist(
		store: LeaseStoreLike,
		graphId: string,
		nodeId: string,
		surface: string,
		sessionId: string,
		nowMs?: number,
	): Promise<ClaimReply>;
	heartbeat(graphId: string, nodeId: string, leaseId: string, ttlSeconds?: number): Promise<HeartbeatReply>;
	graphComplete(graphId: string, nodeId: string, leaseId: string | null, dod: Dod): Promise<CompleteReply>;
	graphRelease(graphId: string, nodeId: string, surface: string, sessionId: string): Promise<unknown>;
	brief(graphId: string, repo: string): Promise<string>;
	/** Raw tool call, used to record phase transitions on the event ledger; absent means they stay queued. */
	call?(tool: string, args: Record<string, unknown>): Promise<unknown>;
	/** Host-job bearer for the seeded substrate MCP entry; absent on September-era fakes. */
	readonly bearer?: string | null;
};
/** The slice of sync.ts's HostSync the turn-settle backstop drives. */
export type HostSyncLike = {
	syncPr(input: {
		graphId: string;
		nodeId: string;
		prUrl: string;
		prNumber: number;
		repo: string;
		branch: string;
		node: Pick<GraphNodeView, "linear_issue_id" | "linear_identifier">;
	}): Promise<{ notion: string; linear: string }>;
	verifyModelSync(input: {
		graphId: string;
		node: Pick<GraphNodeView, "linear_issue_id" | "linear_identifier">;
		prUrl: string;
	}): Promise<{ notion: boolean; linear: boolean }>;
};

export type TaskServiceDeps = {
	substrate: SubstrateLike;
	/** vm.getOrCreate([graphId]) — one VM per graph (D-06). */
	vmFor: (graphId: string) => VmHandle;
	store: TaskStoreLike;
	/** The lease files beside the task records (D32-04); `main.ts` roots it at the unit's storage dir. */
	leases: LeaseStoreLike;
	/** Awaited before sessions.open and before every prompt (T-03-03-09). */
	ensureModelRoute: (handle: VmHandle, graphId: string) => Promise<void>;
	route: Route;
	testsRoute: TestsRoute;
	model: string;
	skills: Skill[];
	trackers: TrackerLocators;
	/** D-10 backstop; absent means no tracker sync on this host. */
	sync?: HostSyncLike | undefined;
	log?: (line: string) => void;
	now?: () => Date;
	/** Heartbeat tick period in ms; the half-TTL default stands in production, tests inject short values. */
	heartbeatIntervalMs?: number;
	/** Approval deadline in ms; the 900 s default stands in production, tests inject short values. */
	approvalTimeoutMs?: number;
};

/** The DoD summary cap, matching the `graph_complete` tool schema. */
export const DOD_SUMMARY_MAX = 2000;

/** One heartbeat-or-reclaim tick's outcome (D32-02). */
export type HeartbeatTick = "ok" | "not-due" | "reclaimed" | "failed-closed" | "idle";

export type CompleteInput = { summary: string; tests_pass: boolean; review_pass?: boolean };
export type CompleteResult = { completed: boolean; reason?: string };

export type TaskStatus = TaskRecord & {
	state: string;
	latest_sequence: number | null;
	history_events: number | null;
};

export type OpenResult = { status: 200 | 202 | 400 | 404 | 409 | 502; body: TaskStatus | { error: string } };

function sha256(content: string | Uint8Array): string {
	return createHash("sha256").update(content).digest("hex");
}

/** Each phase as a loop state the continuum maps back to it (gpc/machine.ts GPC_STATE_MAP). */
const LOOP_STATE: Record<TaskPhase, string> = {
	proposed: "PHASE_QUEUED",
	active: "executing",
	gated: "human_needed",
	held: "held",
	landed: "passed",
};

/** Prompt idempotency keys must differ per attempt, or a new attempt would replay the old turn. */
function keyPrefix(record: TaskRecord): string {
	const attempt = record.attempt ?? 1;
	return `${record.graph_id}:${record.node_id}${attempt > 1 ? `:a${attempt}` : ""}`;
}

function archive(r: TaskRecord): ArchivedAttempt {
	const { attempt, hold_reason, exit_code, last_error, last_stop_reason, opened_at, prompt_count, resumes } = r;
	// Records from before these fields read as withRecordDefaults reads them.
	return { attempt: attempt ?? 1, hold_reason: hold_reason ?? null, exit_code, last_error, last_stop_reason, opened_at, prompt_count, resumes };
}

export class TaskService {
	deps: TaskServiceDeps;
	log: (line: string) => void;
	now: () => Date;
	/** In-flight turns by `<gid>/<nid>`: the promise settles once the record reflects the prompt's outcome. */
	turns: Map<string, Promise<void>>;
	/** Heartbeat tick timers by `<gid>/<nid>`, armed while a turn runs (D32-02); cleared on every settle path. */
	heartbeats: Map<string, NodeJS.Timeout>;
	/** resumeInterrupted runs once per host process (D-07). */
	resumedThisBoot: boolean;
	/** Set by beginShutdown: prompt rejections after this point are the shutdown's, not the turn's. */
	stopping: boolean;
	/** Keys being reproposed right now, so two requests never launch one node twice. */
	private reproposing = new Set<string>();
	/** Keys with a launch in flight (open or repropose), so a concurrent open never reads the stale held record as 200. */
	private launching = new Set<string>();
	/** Per-task tail of the outbox drain, so transitions reach the ledger in order. */
	private flushes = new Map<string, Promise<void>>();
	/** Per-key turn generation: bumped to fence a still-pending turn the host has abandoned (launch-failure settle timeout), so its late settle touches nothing. */
	private turnEpochs = new Map<string, number>();

	constructor(deps: TaskServiceDeps) {
		this.deps = deps;
		this.log = deps.log ?? ((line) => process.stdout.write(`${line}\n`));
		this.now = deps.now ?? (() => new Date());
		this.turns = new Map();
		this.heartbeats = new Map();
		this.resumedThisBoot = false;
		this.stopping = false;
	}

	/**
	 * Called from the SIGTERM handler before the registry shuts down: an in-flight prompt that the
	 * shutdown rejects (sidecar exit, lost websocket) must keep its record in flight, or the next
	 * boot would never send its continuation (D-07). Heartbeat ticks stop: the dead process must
	 * not extend a lease the next boot re-claims (T-32-01a).
	 */
	beginShutdown(): void {
		this.stopping = true;
		for (const timer of this.heartbeats.values()) clearInterval(timer);
		this.heartbeats.clear();
	}

	/**
	 * The single release path (D32-03): every terminal state funnels here, and the record's
	 * `released` flag makes a second call a no-op. Never throws — a refused transport is logged.
	 */
	async releaseOnce(graphId: string, nodeId: string, attempt?: number): Promise<void> {
		const key = `${graphId}/${nodeId}`;
		const record = this.deps.store.get(graphId, nodeId);
		// An attempt-scoped release from a superseded turn must not touch the new attempt.
		if (attempt !== undefined && (record?.attempt ?? 1) !== attempt) return;
		if (record?.released) return;
		const sessionId = record?.session_id ?? nodeId;
		// Claim synchronously before the release await: persist released:true first, so a
		// concurrent second call (copy- or live-reference store alike) sees it and no-ops
		// instead of double-releasing, and status/resume never read a stale released:false.
		if (record) {
			try {
				this.update(graphId, nodeId, (r) => {
					if (attempt === undefined || (r.attempt ?? 1) === attempt) r.released = true;
				});
			} catch (cause) {
				this.log(`[substrate-host] release ${key} persist failed: ${String(cause)}`);
			}
		}
		await this.deps.substrate
			.graphRelease(graphId, nodeId, HOST_SURFACE, sessionId)
			.catch((cause: unknown) => this.log(`[substrate-host] release ${key} failed: ${String(cause)}`));
	}

	/** Arm the heartbeat tick for a running turn; an armed tick is replaced, never doubled. */
	private startHeartbeat(graphId: string, nodeId: string): void {
		const key = `${graphId}/${nodeId}`;
		this.clearHeartbeat(graphId, nodeId);
		const timer = setInterval(() => {
			void this.heartbeatTick(graphId, nodeId);
		}, this.deps.heartbeatIntervalMs ?? HEARTBEAT_INTERVAL_MS);
		timer.unref?.();
		this.heartbeats.set(key, timer);
	}

	/** Clear one task's tick; idempotent, so every settle path calls it unconditionally. */
	private clearHeartbeat(graphId: string, nodeId: string): void {
		const key = `${graphId}/${nodeId}`;
		const timer = this.heartbeats.get(key);
		if (timer !== undefined) {
			clearInterval(timer);
			this.heartbeats.delete(key);
		}
	}

	/** Whether a tick is armed for this task (lifecycle introspection for tests and the resume path). */
	heartbeatArmed(graphId: string, nodeId: string): boolean {
		return this.heartbeats.has(`${graphId}/${nodeId}`);
	}

	/**
	 * Heartbeat-or-reclaim shared by the tick and the resume path (D32-02/D32-06): a due
	 * heartbeat goes out fenced on the persisted `lease_id`; a refusal — or a missing lease
	 * file — triggers exactly one `claimAndPersist` re-claim, never an extension, never a loop.
	 */
	private async heartbeatOrReclaim(graphId: string, nodeId: string, sessionId: string): Promise<"ok" | "not-due" | "reclaimed" | "failed"> {
		const key = `${graphId}/${nodeId}`;
		const nowMs = this.now().getTime();
		const lease = this.deps.leases.load(graphId, nodeId);
		if (lease && !heartbeatDue(lease, nowMs)) return "not-due";
		if (lease) {
			let beat: { ok: boolean; reason?: string };
			try {
				beat = await this.deps.substrate.heartbeat(graphId, nodeId, lease.lease_id, lease.ttlSeconds);
			} catch (cause) {
				beat = { ok: false, reason: String(cause) };
			}
			if (beat.ok) {
				this.log(`[substrate-host] heartbeat ok ${key}`);
				return "ok";
			}
			this.log(`[substrate-host] heartbeat refused ${key}: ${beat.reason ?? "refused"} — re-claiming once`);
		}
		let reclaim: { claimed: boolean; reason?: string | undefined };
		try {
			reclaim = await this.deps.substrate.claimAndPersist(this.deps.leases, graphId, nodeId, HOST_SURFACE, sessionId, nowMs);
		} catch (cause) {
			this.log(`[substrate-host] re-claim failed ${key}: ${String(cause)}`);
			return "failed";
		}
		if (reclaim.claimed && this.deps.leases.load(graphId, nodeId)) {
			this.log(`[substrate-host] lease re-claimed for ${key}: yes`);
			return "reclaimed";
		}
		this.log(`[substrate-host] re-claim refused ${key}: ${reclaim.reason ?? "refused"}`);
		return "failed";
	}

	/**
	 * One tick for a running turn: idle when the turn already ended, fail-closed (mark failed
	 * + single release) when the lease is gone and the one re-claim refused.
	 */
	async heartbeatTick(graphId: string, nodeId: string): Promise<HeartbeatTick> {
		const key = `${graphId}/${nodeId}`;
		const record = this.deps.store.get(graphId, nodeId);
		if (!record?.turn_in_flight || record.released || record.exit_code !== null) return "idle";
		// Both are "while the turn runs" duties: an untapped approval auto-denies fail-closed
		// here even when no heartbeat is due, so a parked waiting turn never waits forever.
		await this.sweepApprovalTimeouts(graphId, nodeId);
		const outcome = await this.heartbeatOrReclaim(graphId, nodeId, record.session_id);
		if (outcome !== "failed") return outcome;
		this.clearHeartbeat(graphId, nodeId);
		await this.releaseOnce(graphId, nodeId);
		this.update(graphId, nodeId, (r) => {
			r.turn_in_flight = false;
			r.last_error = "lease lost";
			r.exit_code = 1;
			r.hold_reason ??= "lease lost";
			r.hold_seq = (r.hold_seq ?? 0) + 1;
		});
		this.log(`[substrate-host] turn failed ${key}: lease lost`);
		return "failed-closed";
	}

	/**
	 * Complete the node through the DoD gate with the persisted `lease_id` (D32-03): the
	 * server drops the lease on success, so the record is marked released and no later path
	 * re-releases it. A released record completes nothing — the guard is the double-release
	 * protection, not an error.
	 */
	async complete(graphId: string, nodeId: string, input: CompleteInput): Promise<CompleteResult> {
		const key = `${graphId}/${nodeId}`;
		const record = this.deps.store.get(graphId, nodeId);
		if (!record) return { completed: false, reason: "unknown task" };
		if (record.released) return { completed: false, reason: "already released" };
		const summary = input.summary.trim().slice(0, DOD_SUMMARY_MAX);
		if (summary === "") return { completed: false, reason: "dod-required" };
		const dod: Dod = {
			summary,
			tests_pass: input.tests_pass,
			...(input.review_pass !== undefined ? { review_pass: input.review_pass } : {}),
		};
		const lease = this.deps.leases.load(graphId, nodeId);
		let reply: { completed: boolean; reason?: string };
		try {
			reply = await this.deps.substrate.graphComplete(graphId, nodeId, lease?.lease_id ?? null, dod);
		} catch (cause) {
			return { completed: false, reason: String(cause) };
		}
		if (!reply.completed) return { completed: false, reason: reply.reason ?? "refused" };
		// Landing needs the graph node itself completed (the same gate the settle paths enforce);
		// a completed reply whose node still reads uncompleted lands nothing. Never infer
		// landing from the reply payload: it may be stale or mismatched.
		const evidence = await this.settleCompletionEvidence(graphId, nodeId);
		if (!evidence) return { completed: false, reason: "graph_complete without a completed graph node" };
		this.clearHeartbeat(graphId, nodeId);
		this.update(graphId, nodeId, (r) => {
			r.turn_in_flight = false;
			r.released = true;
			r.landed_evidence = evidence;
			r.hold_reason = null;
			if (r.last_stop_reason === null) r.last_stop_reason = "end_turn";
			r.exit_code = r.last_error ? 1 : 0;
		});
		this.log(`[substrate-host] task completed ${key}`);
		return { completed: true };
	}


	/** Research Pattern 2: validate → existing? → graph_get → graph_claim → brief → seed → open → prompt (not awaited). */
	async openTask(body: unknown): Promise<OpenResult> {
		const validation = validateOpenRequest(body);
		if (!validation.ok) return { status: 400, body: { error: validation.error } };
		const req = validation.request;
		const { graph_id: gid, node_id: nid } = req;

		const key = `${gid}/${nid}`;
		if (this.launching.has(key) || this.reproposing.has(key)) return { status: 409, body: { error: "a launch or repropose of this task is already running" } };
		const existing = this.deps.store.get(gid, nid);
		if (existing) return { status: 200, body: await this.statusOf(existing) };
		return this.launch(req, null);
	}

	/**
	 * Run a held task again as a new attempt: re-claim, re-seed, re-open and prompt. The held record is replaced
	 * only once the new attempt is ready to prompt, so a failure before that leaves the task held as it was.
	 */
	async repropose(graphId: string, nodeId: string): Promise<OpenResult> {
		const key = `${graphId}/${nodeId}`;
		const record = this.deps.store.get(graphId, nodeId);
		// Captured as primitives before any await: a kill in the evidence/launch windows bumps
		// hold_seq (and may set hold_reason), and the re-checks below must refuse to relaunch.
		const holdSeqAtStart = record?.hold_seq ?? 0;
		const holdReasonAtStart = record?.hold_reason ?? null;
		if (!record) return { status: 404, body: { error: `no task ${key}` } };
		if (phaseOf(record) !== "held") return { status: 409, body: { error: `task is ${phaseOf(record)}; only a held task can be reproposed` } };
		if (this.reproposing.has(key)) return { status: 409, body: { error: "a repropose of this task is already running" } };
		this.reproposing.add(key);
		try {
			// Retry an unavailable graph read like the settle path; if it stays unknown, do not
			// re-launch a node that may already be completed — leave the task held to retry.
			let lookup = await this.completionLookup(graphId, nodeId);
			for (let attempt = 0; lookup.unknown && !lookup.evidence && attempt + 1 < COMPLETION_EVIDENCE_ATTEMPTS; attempt++) {
				await new Promise<void>((resolve) => { const t = setTimeout(resolve, 100); t.unref?.(); });
				lookup = await this.completionLookup(graphId, nodeId);
			}
			if (lookup.unknown && !lookup.evidence) return { status: 409, body: { error: "completion check unavailable; the held task was not reproposed" } };
			if (lookup.evidence) {
				// Bind the evidence to this task's claim: a completed node read proves
				// nothing about this attempt if its lease is gone (lost/released or
				// completed by another attempt/session). Without its own lease file the
				// evidence is not this task's, so leave it held instead of landing it.
				const freshBound = this.deps.store.get(graphId, nodeId);
				// A concurrent settle may have landed the task during the lookup await
				// (hold_reason cleared): report the landing, not a misleading not-bound 409.
				if (freshBound && (freshBound.attempt ?? 1) === (record.attempt ?? 1) && freshBound.landed_evidence) {
					await this.flushTransitions(graphId, nodeId);
					return { status: 409, body: { error: "the graph node is already completed; the task has landed" } };
				}
				// Bound by attempt+hold generation, and by a live lease OR a legitimate release
				// (complete()/releaseOnce set released and a lease store may evict on release):
				// a completed held task must still land, not stay held forever for a missing file.
				const bound = !!freshBound && (freshBound.attempt ?? 1) === (record.attempt ?? 1) && (freshBound.hold_seq ?? 0) === holdSeqAtStart && (freshBound.hold_reason ?? null) === holdReasonAtStart && (this.deps.leases.load(graphId, nodeId) !== null || freshBound.released === true);
				if (!bound) return { status: 409, body: { error: "completion evidence is not bound to this task's claim; the held task was not landed" } };
				this.update(graphId, nodeId, (r) => {
					r.landed_evidence = "graph_complete";
					r.hold_reason = null;
				});
				await this.flushTransitions(graphId, nodeId);
				return { status: 409, body: { error: "the graph node is already completed; the task has landed" } };
			}
			// Re-read after the evidence await: a concurrent terminate/kill/repropose may have moved it.
			const fresh = this.deps.store.get(graphId, nodeId);
			if (!fresh || phaseOf(fresh) !== "held" || (fresh.attempt ?? 1) !== (record.attempt ?? 1) || (fresh.hold_seq ?? 0) !== holdSeqAtStart || (fresh.hold_reason ?? null) !== holdReasonAtStart) {
				return { status: 409, body: { error: `task is ${fresh ? phaseOf(fresh) : "gone"}; only a held task can be reproposed` } };
			}
			const req = { graph_id: graphId, node_id: nodeId, identifier: fresh.identifier, repo: fresh.repo, worktree: worktreeFor(graphId) };
			return await this.launch(req, fresh);
		} finally {
			this.reproposing.delete(key);
		}
	}

	/** graph_get → graph_claim → brief → seed → open → prompt (not awaited); `previous` is the held attempt, if any. */
	private async launch(req: OpenRequest, previous: TaskRecord | null): Promise<OpenResult> {
		const key = `${req.graph_id}/${req.node_id}`;
		if (this.launching.has(key)) return { status: 409, body: { error: "a launch of this task is already running" } };
		this.launching.add(key);
		try {
			return await this.launchInner(req, previous);
		} finally {
			this.launching.delete(key);
		}
	}

	private async launchInner(req: OpenRequest, previous: TaskRecord | null): Promise<OpenResult> {
		// Primitives captured before any await: a kill during the awaits below bumps hold_seq, and the re-checks must abort rather than overwrite it.
		const prevHoldSeq = previous?.hold_seq ?? 0;
		const prevHoldReason = previous?.hold_reason ?? null;
		const heldUnchanged = (r: TaskRecord | null): boolean =>
			!!previous && !!r && phaseOf(r) === "held" && (r.attempt ?? 1) === (previous.attempt ?? 1) && (r.hold_seq ?? 0) === prevHoldSeq && (r.hold_reason ?? null) === prevHoldReason;
		const { graph_id: gid, node_id: nid } = req;
		const attempt = (previous?.attempt ?? 0) + 1;
		const graph = await this.deps.substrate.graphGet(gid);
		if (!graph) return { status: 400, body: { error: `graph ${gid} is not registered` } };
		const node = graph.nodes?.find((n) => n.node_id === nid);
		if (!node) return { status: 400, body: { error: `graph ${gid} has no node ${nid}` } };
		if (node.claimed_by && node.claimed_by !== HOST_SURFACE) {
			return { status: 409, body: { error: `node is claimed by ${node.claimed_by} session ${node.claim_session}` } };
		}

		const claim = await this.deps.substrate.claimAndPersist(this.deps.leases, gid, nid, HOST_SURFACE, nid, this.now().getTime());
		if (!claim.claimed) return { status: 409, body: { error: claim.reason ?? "claim refused" } };
		// A held record already reads as released, so a claim taken for a repropose that fails before the new
		// record is saved is released directly.
		let promptStarted = false;
		let claimReleased = false;
		// Key off store state, not a local flag set after persist(): a save that lands in
		// the store but throws on return still leaves the new attempt unreadably saved.
		const savedInStore = (): boolean => {
			const c = this.deps.store.get(gid, nid);
			return !!c && (c.attempt ?? 1) === attempt;
		};
		const abandonClaim = async (): Promise<void> => {
			if (claimReleased) return;
			claimReleased = true;
			const current = this.deps.store.get(gid, nid);
			if (current && (current.attempt ?? 1) === attempt && current.released) return;
			// Saved (the new record reads released:false) and unsaved-fresh go through releaseOnce scoped
			// to this attempt, so a stale released flag can never skip releasing the new claim; only an
			// unsaved repropose (the held record still reads released:true) releases directly, once.
			if (!previous || savedInStore()) return this.releaseOnce(gid, nid, attempt);
			await this.deps.substrate
				.graphRelease(gid, nid, HOST_SURFACE, nid)
				.catch((cause: unknown) => this.log(`[substrate-host] release ${gid}/${nid} failed: ${String(cause)}`));
		};
		// Persist-then-verify (D32-04): a grant without a readable lease file releases the
		// claim and answers 502 through the same release path as any failed open — a restart
		// must never face a held claim it cannot fence.
		if (!this.deps.leases.load(gid, nid)) {
			await abandonClaim();
			this.log(`[substrate-host] open ${gid}/${nid} failed after claim: lease persist verification failed`);
			return { status: 502, body: { error: "lease persist verification failed" } };
		}
		this.log(`[substrate-host] lease persisted for ${gid}/${nid}: yes`);

		let handle: VmHandle | undefined;
		try {
			const brief = await this.deps.substrate.brief(gid, req.repo);
			handle = this.deps.vmFor(gid);
			await this.deps.ensureModelRoute(handle, gid);

			const prompt = renderPrompt({
				identifier: req.identifier,
				graphId: gid,
				nodeId: nid,
				repo: req.repo,
				sessionId: nid,
				route: this.deps.route,
				testsRoute: this.deps.testsRoute,
			});
			const files = seedFiles({
				brief,
				skills: this.deps.skills,
				trackers: this.deps.trackers,
				graph,
				nodeId: nid,
				route: this.deps.route,
				prompt,
			});
			const seeded: SeededFile[] = [];
			const dirs = new Set(files.map((f) => f.path.slice(0, f.path.lastIndexOf("/"))));
			for (const dir of dirs) await handle.filesystem.mkdir(dir, { recursive: true });
			for (const file of files) {
				await handle.filesystem.writeFile(file.path, file.content);
				const back = await handle.filesystem.readFile(file.path);
				const digest = sha256(back);
				if (digest !== sha256(file.content)) throw new Error(`seed read-back mismatch for ${file.path}`);
				seeded.push({ path: file.path, sha256: digest, bytes: back.byteLength });
			}

			if (previous) {
				// Cancel/unload first: a held task whose prompt never settles on its own must not
				// block repropose forever awaiting `prior`. Then give the prior turn a bounded
				// window to fold in before its record is replaced (a late settle is attempt-scoped
				// out), and re-check it is still the held attempt being reproposed.
				await handle.sessions.cancelPrompt({ sessionId: nid }).catch((cause: unknown) => this.log(`[substrate-host] repropose ${gid}/${nid} cancel: ${String(cause)}`));
				await handle.sessions.unload({ sessionId: nid }).catch((cause: unknown) => this.log(`[substrate-host] repropose ${gid}/${nid} unload: ${String(cause)}`));
				const prior = this.turns.get(`${gid}/${nid}`);
				if (prior) {
					await Promise.race([
						prior.catch(() => undefined),
						new Promise<void>((resolve) => { const t = setTimeout(resolve, PRIOR_TURN_SETTLE_TIMEOUT_MS); t.unref?.(); }),
					]);
				}
				const current = this.deps.store.get(gid, nid);
				if (!heldUnchanged(current)) throw new Error("task is no longer held; repropose aborted before prompting");
			}
			await handle.sessions.open({
				sessionId: nid,
				agent: "claude",
				cwd: VM_WORK,
				env: sessionEnv({ model: this.deps.model, graphId: gid, nodeId: nid }),
				mcpServers:
					this.deps.route.s === "mcp" ? [{ type: "http", name: "substrate", url: SUBSTRATE_PROXY_URL, headers: [] }] : [],
				permissionPolicy: "ask",
				additionalInstructions: ADDITIONAL_INSTRUCTIONS,
			});

			const record: TaskRecord = {
				graph_id: gid,
				node_id: nid,
				identifier: req.identifier,
				repo: req.repo,
				session_id: nid,
				prompt_count: 1,
				turn_in_flight: true,
				last_stop_reason: null,
				exit_code: null,
				released: false,
				pending_approvals: [],
				opened_at: this.now().toISOString(),
				last_error: null,
				seeded,
				resumes: 0,
				stale_approvals: 0,
				// The branch and its pull request outlive an attempt.
				pr_url: previous?.pr_url ?? null,
				pr_number: previous?.pr_number ?? null,
				synced_at: previous?.synced_at ?? null,
				sync_by: previous?.sync_by ?? null,
				approvals_allowed: 0,
				approvals_denied: 0,
				phase: "proposed",
				hold_reason: null,
				landed_evidence: null,
				attempt,
				history: previous ? [...(previous.history ?? []), archive(previous)] : [],
				transition_seq: previous?.transition_seq ?? 0,
				outbox: [...(previous?.outbox ?? [])],
			};
			if (previous) this.queueTransition(record, "held", "proposed", "reproposed");
			this.persist(record);

			await this.deps.ensureModelRoute(handle, gid);
			this.startPrompt(handle, record, prompt, `${keyPrefix(record)}:1`);
			promptStarted = true;
			this.log(`[substrate-host] task opened ${gid}/${nid} (${req.identifier})`);
			// Status construction is separated from the prompt start: a post-prompt
			// statusOf failure must not roll back (cancel/fence/hold/release) a turn
			// that was already sent — the caller gets 202 with the local record view.
			try {
				return { status: 202, body: await this.statusOf(record) };
			} catch (cause) {
				this.log(`[substrate-host] status construction ${gid}/${nid} failed after prompt start: ${String(cause)}`);
				// The record was persisted before the prompt (saved=true), so the store re-read is non-null here.
				const current = this.deps.store.get(gid, nid) as TaskRecord;
				return { status: 202, body: { ...current, phase: phaseOf(current), exit_code: pollCode(current), state: "unknown", latest_sequence: null, history_events: null } };
			}
		} catch (cause) {
			if (promptStarted) {
				this.log(`[substrate-host] launch ${gid}/${nid} error after prompt start (turn left running): ${String(cause)}`);
				const current = this.deps.store.get(gid, nid) as TaskRecord;
				return { status: 202, body: { ...current, phase: phaseOf(current), exit_code: pollCode(current), state: "unknown", latest_sequence: null, history_events: null } };
			}
			if (savedInStore()) {
				// The task exists but was never (fully) prompted: record the outcome, or it would read as running forever.
				this.clearHeartbeat(gid, nid);
				// Cancel/unload any prompt started before the throw (like the repropose prior-turn
				// path) and give it a bounded window to settle, so the update/release below cannot
				// race a still-running prompt a later repropose would then collide with.
				if (handle) {
					await handle.sessions.cancelPrompt({ sessionId: nid }).catch((cause: unknown) => this.log(`[substrate-host] launch failure ${gid}/${nid} cancel: ${String(cause)}`));
					await handle.sessions.unload({ sessionId: nid }).catch((cause: unknown) => this.log(`[substrate-host] launch failure ${gid}/${nid} unload: ${String(cause)}`));
				}
				const started = this.turns.get(key);
				if (started) {
					let turnSettled = false;
					await Promise.race([
						started.catch(() => undefined).then(() => { turnSettled = true; }),
						new Promise<void>((resolve) => { const t = setTimeout(resolve, PRIOR_TURN_SETTLE_TIMEOUT_MS); t.unref?.(); }),
					]);
					if (!turnSettled) {
						// Fence the still-pending turn: bump its generation so the late settle is superseded (same-attempt fencing alone would let it overwrite this held record and re-run backstopSync).
						this.turnEpochs.set(key, (this.turnEpochs.get(key) ?? 0) + 1);
						if (this.turns.get(key) === started) this.turns.delete(key);
					}
				}
				try {
					this.update(gid, nid, (r) => {
						r.turn_in_flight = false;
						r.last_error = String(cause);
						r.exit_code = 1;
						if (r.landed_evidence) r.hold_reason = null;
						else r.hold_reason = `launch failed: ${String(cause)}`;
					});
				} catch (updateCause) {
					this.log(`[substrate-host] launch failure ${gid}/${nid} hold persist failed: ${String(updateCause)}`);
				}
			}
			await abandonClaim();
			this.log(`[substrate-host] open ${gid}/${nid} failed after claim: ${String(cause)}`);
			return { status: 502, body: { error: String(cause) } };
		}
	}

	/**
	 * Start a turn without awaiting it; the record is updated when the prompt settles. The
	 * heartbeat tick arms here and clears on every settle path, and every non-shutdown settle
	 * releases the claim once (D32-02/D32-03) — a settled turn holds no lease, so a later
	 * `complete` must precede the settle and a later boot never resumes it.
	 */
	startPrompt(handle: VmHandle, record: TaskRecord, text: string, idempotencyKey: string): void {
		const key = `${record.graph_id}/${record.node_id}`;
		this.startHeartbeat(record.graph_id, record.node_id);
		const { graph_id: gid, node_id: nid } = record;
		const attempt = record.attempt ?? 1;
		const epoch = (this.turnEpochs.get(key) ?? 0) + 1;
		this.turnEpochs.set(key, epoch);
		// A turn of an attempt that was since reproposed — or a generation the launch-failure path abandoned after its settle timeout — must not touch the record.
		const superseded = () => (this.deps.store.get(gid, nid)?.attempt ?? 1) !== attempt || this.turnEpochs.get(key) !== epoch;
		// Only the prompt await sits in the try: bookkeeping (release/backstop/store save) runs
		// in its own try below, so a throw there is logged, never re-caught as a prompt failure
		// (which would rewrite a successful turn to exit_code=1/last_error and possibly hold it).
		const settled = (async () => {
			let result: { stopReason: string } | undefined;
			let failure: unknown;
			let failed = false;
			try {
				result = await handle.sessions.prompt({ sessionId: record.session_id, idempotencyKey, content: [{ type: "text", text }] });
			} catch (cause) {
				failed = true;
				failure = cause;
			}
			try {
				if (superseded()) return;
				this.clearHeartbeat(gid, nid);
				if (failed && this.stopping) {
					// D-07: the host is going down; the turn is interrupted, not failed, so the next boot resumes it.
					this.log(`[substrate-host] prompt interrupted by shutdown ${key}: ${String(failure)}`);
					return;
				}
				const evidence = await this.settleCompletionEvidence(gid, nid);
				if (superseded()) return;
				if (!failed && result) {
					this.updateIfAttempt(gid, nid, attempt, (r) => {
						r.turn_in_flight = false;
						r.last_stop_reason = result!.stopReason;
						r.exit_code = pollCode(r);
						if (evidence) r.landed_evidence ??= evidence;
						if (r.landed_evidence) r.hold_reason = null;
						else r.hold_reason ??= result!.stopReason === "end_turn" ? "turn ended without completion evidence" : `turn stopped: ${result!.stopReason}`;
					});
					this.log(`[substrate-host] turn ended ${key} stop=${result.stopReason}`);
				} else {
					this.updateIfAttempt(gid, nid, attempt, (r) => {
						r.turn_in_flight = false;
						r.last_error = String(failure);
						r.exit_code = 1;
						if (evidence) r.landed_evidence ??= evidence;
						if (r.landed_evidence) r.hold_reason = null;
						else r.hold_reason ??= `prompt failed: ${String(failure)}`;
					});
					this.log(`[substrate-host] prompt failed ${key}: ${String(failure)}`);
				}
				await this.releaseOnce(gid, nid, attempt);
				// Superseded during evidence/release: the new attempt owns the record now,
				// so the old turn must not sync state belonging to it.
				if (superseded()) return;
				await this.backstopSync(gid, nid);
			} catch (cause) {
				this.clearHeartbeat(gid, nid);
				this.log(`[substrate-host] turn settle bookkeeping failed ${key}: ${String(cause)}`);
			}
		})().finally(() => {
			if (this.turns.get(key) === settled) this.turns.delete(key);
		});
		this.turns.set(key, settled);
	}

	/**
	 * D-10 backstop, on every route, once per task: a settled turn whose record holds a pr_url
	 * (recorded by the host's own pr-create) that is still unsynced. On tracker_route vm_mcp the
	 * model's in-VM ultrathink-sync is verified read-only first (both trackers hold the URL →
	 * sync_by model_mcp, no write); otherwise — and on tracker_route host always — the host writes
	 * the PR fields itself (sync_by host, the D-10 deviation 03-10 records). synced_at is set after
	 * one run whatever the trackers answered, so a later settle never repeats it; the outcome is in
	 * the journal.
	 */
	async backstopSync(graphId: string, nodeId: string): Promise<void> {
		const sync = this.deps.sync;
		const record = this.deps.store.get(graphId, nodeId);
		if (!sync || !record?.pr_url || record.pr_number === null || record.synced_at !== null) return;
		const key = `${graphId}/${nodeId}`;
		const prUrl = record.pr_url;
		const prNumber = record.pr_number;
		try {
			const graph = await this.deps.substrate.graphGet(graphId);
			const node = graph?.nodes?.find((n) => n.node_id === nodeId);
			if (!graph || !node) {
				this.log(`[substrate-host] sync backstop ${key}: graph or node missing from the index`);
				return;
			}
			let by: SyncBy = "host";
			if (trackerRoute(this.deps.route) === "vm_mcp") {
				const seen = await sync.verifyModelSync({ graphId, node, prUrl });
				if (seen.notion && seen.linear) by = "model_mcp";
			}
			if (by === "host") {
				const result = await sync.syncPr({ graphId, nodeId, prUrl, prNumber, repo: graph.repo ?? record.repo, branch: `substrate/${graphId}`, node });
				this.log(`[substrate-host] sync by host for ${key}`);
				this.log(`[substrate-host] sync result ${key}: notion ${result.notion}, linear ${result.linear}`);
			} else {
				this.log(`[substrate-host] sync by model (mcp) for ${key}`);
			}
			this.update(graphId, nodeId, (r) => {
				r.synced_at = this.now().toISOString();
				r.sync_by = by;
			});
		} catch (cause) {
			this.log(`[substrate-host] sync backstop ${key} failed: ${String(cause)}`);
		}
	}

	/**
	 * D-07, once per process at boot: every task whose turn the previous host process left in
	 * flight gets exactly one continuation prompt, keyed `<gid>:<nid>:resume:<n>` so a repeated
	 * boot cannot replay it (T-03-06-01). rivet restores the session itself (resume → load →
	 * bounded-history fallback); the host only sends the next prompt. Approval requests of the dead
	 * turn can never be answered, so they leave pending_approvals as a stale count (T-03-06-02).
	 * The model route is re-established first (on a:hostfn_proxy the restart killed the in-VM relay),
	 * then the persisted lease is heartbeat-or-reclaimed (D32-06); a task whose route, lease or
	 * prompt fails is marked failed on its own and the others still resume.
	 * Returns the number of continuation prompts sent.
	 */
	async resumeInterrupted(): Promise<number> {
		if (this.resumedThisBoot) return 0;
		this.resumedThisBoot = true;
		let sent = 0;
		for (const snapshot of this.deps.store.list()) {
			const { graph_id: gid, node_id: nid } = snapshot;
			// Await the drain before any hold/release update on this record: a fire-and-forget
			// flush races those updates and can persist a stale whole-record snapshot over them.
			if (snapshot.outbox?.length) await this.flushTransitions(gid, nid);
			// Re-read: the awaited flush (and live-reference stores) may have moved the record.
			const record = this.deps.store.get(gid, nid) ?? snapshot;
			// Released mid-turn (terminate, then a restart before the turn settled): no prompt will ever report it.
			if (record.turn_in_flight && record.released && record.exit_code === null) {
				this.holdFailed(gid, nid, "released while the turn was in flight");
				await this.releaseOnce(gid, nid);
			}
		}
		for (const interrupted of interruptedTasks(this.deps.store.list())) {
			const { graph_id: gid, node_id: nid } = interrupted;
			// Re-read: the pre-loop may have just held this record (live-reference stores alias the snapshot).
			const fresh = this.deps.store.get(gid, nid);
			if (!fresh?.turn_in_flight || fresh.released || fresh.exit_code !== null) continue;
			const key = `${gid}/${nid}`;
			if (fresh.resumes >= MAX_RESUMES) {
				this.holdFailed(gid, nid, `resume limit reached (${MAX_RESUMES})`);
				await this.releaseOnce(gid, nid);
				this.log(`[substrate-host] resume ${key} held: resume limit reached`);
				continue;
			}
			let handle: VmHandle;
			try {
				handle = this.deps.vmFor(gid);
				await this.deps.ensureModelRoute(handle, gid);
			} catch (cause) {
				this.holdFailed(gid, nid, String(cause));
				await this.releaseOnce(gid, nid);
				this.log(`[substrate-host] resume ${key} failed before the prompt: ${String(cause)}`);
				continue;
			}
			// D32-06: the restarted turn is a running turn — heartbeat-or-reclaim the persisted
			// lease before the continuation. A refused re-claim fails that task alone (no prompt,
			// no resume bump) and the loop continues over the remaining tasks.
			const leaseCheck = await this.heartbeatOrReclaim(gid, nid, interrupted.session_id);
			if (leaseCheck === "failed") {
				this.holdFailed(gid, nid, "lease lost");
				await this.releaseOnce(gid, nid);
				this.log(`[substrate-host] resume ${key} failed on the lease: re-claim refused`);
				continue;
			}
			const record = this.update(gid, nid, (r) => {
				r.resumes += 1;
				r.prompt_count += 1;
				r.stale_approvals += r.pending_approvals.length;
				r.pending_approvals = [];
				r.turn_in_flight = true;
			});
			if (!record) continue;
			const idempotencyKey = `${keyPrefix(record)}:resume:${record.resumes}`;
			this.startPrompt(handle, record, RESUME_TEXT, idempotencyKey);
			this.log(`[substrate-host] resumed ${key} key ${idempotencyKey}`);
			sent += 1;
		}
		return sent;
	}

	/** End a turn that cannot continue: failed for the dispatcher, held for a later repropose. */
	private holdFailed(graphId: string, nodeId: string, reason: string): void {
		this.update(graphId, nodeId, (r) => {
			r.turn_in_flight = false;
			r.last_error = reason;
			r.exit_code = 1;
			r.stale_approvals += r.pending_approvals.length;
			r.pending_approvals = [];
			if (r.landed_evidence) r.hold_reason = null;
			else r.hold_reason = reason;
		});
	}

	/** Completion evidence from the graph itself; unreadable reads as none, and repropose checks again. */
	private async completionEvidence(graphId: string, nodeId: string): Promise<string | null> {
		return (await this.completionLookup(graphId, nodeId)).evidence;
	}

	/** One graph read classified for the settle path: `unknown` (read failed/graph or node missing) is not evidence of non-completion. */
	private async completionLookup(graphId: string, nodeId: string): Promise<{ evidence: string | null; unknown: boolean }> {
		try {
			const graph = await this.deps.substrate.graphGet(graphId);
			const node = graph?.nodes?.find((n) => n.node_id === nodeId);
			if (!graph || !node) return { evidence: null, unknown: true };
			return node.state === "completed" ? { evidence: "graph_complete", unknown: false } : { evidence: null, unknown: false };
		} catch (cause) {
			this.log(`[substrate-host] completion check ${graphId}/${nodeId} failed: ${String(cause)}`);
			return { evidence: null, unknown: true };
		}
	}

	/**
	 * Settle-path evidence: wait for the graph read rather than racing it against a short
	 * timeout, and retry an unavailable read — a slow read must not misclassify a completed
	 * node as held. Only a definitive not-completed read returns null without retrying;
	 * still-unknown after the retries returns null and repropose re-checks.
	 */
	private async settleCompletionEvidence(graphId: string, nodeId: string): Promise<string | null> {
		for (let attempt = 0; attempt < COMPLETION_EVIDENCE_ATTEMPTS; attempt++) {
			const lookup = await this.completionLookup(graphId, nodeId);
			if (lookup.evidence || !lookup.unknown) return lookup.evidence;
			if (attempt + 1 < COMPLETION_EVIDENCE_ATTEMPTS) await new Promise<void>((resolve) => { const t = setTimeout(resolve, 100); t.unref?.(); });
		}
		return null;
	}

	private queueTransition(record: TaskRecord, from: TaskPhase, to: TaskPhase, reason: string): void {
		record.outbox ??= [];
		const outbox = record.outbox;
		record.transition_seq = (record.transition_seq ?? 0) + 1;
		outbox.push({ seq: record.transition_seq, from, to, at: this.now().toISOString(), reason });
		if (outbox.length > OUTBOX_MAX) {
			// Terminal transitions are never droppable, and neither are their non-terminal
			// predecessors: dropping held->proposed->active under a landed would emit
			// active->landed from a state the ledger never reached. A droppable item is the
			// oldest non-terminal with no landed downstream, a successor to coalesce into, and
			// a coalesced edge (dropped.from -> successor.to) the continuum accepts; dropping
			// rewrites successor.from to dropped.from so the queued chain stays continuous.
			// (held->active/gated is excluded: whether RESUME may land there depends on the
			// hold's origin, which the record does not carry.) If nothing is droppable, retain
			// over the soft cap and log — never crash persist over a ledger backlog.
			const firstLanded = outbox.findIndex((pending) => pending.to === "landed");
			const coalesceSafe = (from: TaskPhase, to: TaskPhase): boolean => {
				if (from === "landed") return false;
				if (to === "landed") return from === "active";
				if (from === "proposed") return true;
				if (from === "active") return to !== "proposed";
				if (from === "gated") return to !== "proposed";
				return to === "held" || to === "proposed";
			};
			// Fail safe unless the queued chain from the ledger's accepted state (the head
			// item's `from` — everything before it was accepted and removed by the drain)
			// continuously reaches the dropped item and its successor: after earlier
			// drops/re-emits a broken chain must never emit the successor from a state
			// the ledger never reached. Retaining over the cap is safe; a corrupt
			// coalesced edge is not.
			const chainReaches = (index: number): boolean => {
				let cursor: TaskPhase = outbox[0]?.from as TaskPhase;
				for (let i = 0; i <= index; i++) {
					if (outbox[i]?.from !== cursor) return false;
					cursor = outbox[i]?.to as TaskPhase;
				}
				return outbox[index + 1]?.from === cursor;
			};
			const dropIndex = outbox.findIndex((pending, index) => {
				const successor = outbox[index + 1];
				return pending.to !== "landed" && successor !== undefined && (firstLanded < 0 || firstLanded < index) && coalesceSafe(pending.from, successor.to) && chainReaches(index);
			});
			if (dropIndex < 0) {
				// Log once at the crossing, not on every persist while over the soft cap.
				if (outbox.length === OUTBOX_MAX + 1) this.log(`[substrate-host] transition outbox full ${record.graph_id}/${record.node_id}: retaining terminal transition seq ${record.transition_seq} and its predecessors; ${outbox.length} queued until the ledger drains`);
				return;
			}
			const dropped = outbox.splice(dropIndex, 1)[0];
			outbox[dropIndex].from = dropped.from;
			this.log(`[substrate-host] transition outbox full ${record.graph_id}/${record.node_id}: dropped seq ${dropped.seq}`);
		}
	}

	/** The one writer of `phase`: queue the edge, save both in one write, then send. */
	private persist(record: TaskRecord): void {
		const from = record.phase ?? "proposed";
		const to = phaseOf(record);
		// No hold_reason is stamped here: held must already carry one from the path that
		// ended the turn. Stamping one for every non-terminal record with no turn in
		// flight would spuriously hold proposed/mid-launch records.
		if (from !== to) {
			try {
				// Only an active node can land: walk through active explicitly, advancing phase between edges.
				if (to === "landed") record.hold_reason = null;
				if (to === "landed" && from !== "active") {
					this.queueTransition(record, from, "active", "completed");
					record.phase = "active";
				} else if (to === "held" && from === "proposed") {
					// PHASE_QUEUED has no direct edge to held in the continuum; walk via active.
					this.queueTransition(record, from, "active", record.hold_reason ?? "active");
					record.phase = "active";
				}
				this.queueTransition(record, record.phase ?? from, to, record.hold_reason ?? record.landed_evidence ?? to);
			} catch (cause) {
				// A ledger backlog must not lose the phase change: the transition stays queued
				// on the record (queueTransition pushes before it can fail) and the save proceeds.
				this.log(`[substrate-host] transition queue ${record.graph_id}/${record.node_id} failed: ${String(cause)} (transition retained in outbox)`);
			}
			record.phase = to;
		}
		this.deps.store.save(record);
		if (record.outbox?.length) void this.flushTransitions(record.graph_id, record.node_id);
	}

	/** Send the task's queued transitions as `loop.transition` events; what is not accepted stays queued. */
	flushTransitions(graphId: string, nodeId: string): Promise<void> {
		const key = `${graphId}/${nodeId}`;
		const tail: Promise<void> = (this.flushes.get(key) ?? Promise.resolve())
			.then(() => this.drainOutbox(graphId, nodeId))
			.catch((cause: unknown) => this.log(`[substrate-host] transition emit ${key} failed: ${String(cause)}`))
			.finally(() => {
				if (this.flushes.get(key) === tail) this.flushes.delete(key);
			});
		this.flushes.set(key, tail);
		return tail;
	}

	private async drainOutbox(graphId: string, nodeId: string): Promise<void> {
		if (!this.deps.substrate.call) return;
		for (const item of [...(this.deps.store.get(graphId, nodeId)?.outbox ?? [])]) {
			// A landed item queued without real evidence (stored-phase plant) must never
			// emit passed: drop it queued-only instead of citing the literal 'landed'.
			if (item.to === "landed" && (!item.reason || item.reason === "landed")) {
				const current = this.deps.store.get(graphId, nodeId);
				if (!current) return;
				current.outbox = (current.outbox ?? []).filter((pending) => pending.seq !== item.seq);
				this.deps.store.save(current);
				continue;
			}
			const base = { kind: "note", graph_id: graphId, node_id: nodeId, session_id: nodeId };
			const evidence: string[] = [];
			if (item.to === "landed") {
				// A landing cites a stored event of this graph. The receipt id is persisted on the queued
				// item after the receipt emit (persist-before-emit is impossible for a receipt), so a crash
				// between emit and save loses it; dedupe then relies solely on the stable idempotency key,
				// which the ledger must honour on re-emit. The persisted receipt only helps after a saved emit.
				let receipt = item.receipt;
				if (!receipt) {
					// Only a stored receipt may be cited: a buffered id is not on the ledger yet,
					// so abort this drain (the item stays queued and retries under the same key).
					const emitted = await this.emitEvent({
						...base,
						summary: `host task ${nodeId} completed`,
						payload: { action: "host.task.landed", evidence: item.reason, idempotency_key: `host:${sha256(`${graphId}/${nodeId}`).slice(0, 32)}:receipt:${item.seq}` },
					});
					if (!emitted.stored) throw new Error(`landing receipt ${emitted.id} buffered, not stored; will retry`);
					receipt = emitted.id;
					// Save directly, re-reading current state synchronously: update()/persist()
					// would re-derive the phase, queue a transition, and recursively flush
					// mid-drain — re-entrancy that can clobber or reorder the drain. The
					// get+mutate+save here is synchronous, so no concurrent write interleaves.
					const current = this.deps.store.get(graphId, nodeId);
					if (current) {
						for (const pending of current.outbox ?? []) if (pending.seq === item.seq) pending.receipt = receipt;
						this.deps.store.save(current);
					}
				}
				evidence.push(`event:${receipt}`);
			}
			await this.emit({
				...base,
				summary: `host task ${nodeId}: ${item.from} -> ${item.to} (${item.reason})`.slice(0, 500),
				payload: {
					action: "loop.transition",
					graph_id: graphId,
					node_id: nodeId,
					phase: "execute",
					from_state: LOOP_STATE[item.from],
					to_state: LOOP_STATE[item.to],
					correlation_id: `${graphId}:${nodeId}`,
					actor: "substrate-host",
					evidence_refs: evidence,
					idempotency_key: `host:${sha256(`${graphId}/${nodeId}`).slice(0, 32)}:${item.seq}`,
					wall_ts: item.at,
					seq: item.seq,
					schema_version: "1",
				},
			});
			// Direct save (see receipt persist above): persist() here would queue/flush
			// recursively mid-drain. Re-read synchronously so a concurrent write's
			// whole-record snapshot is never restored over newer state.
			const current = this.deps.store.get(graphId, nodeId);
			if (!current) return;
			current.outbox = (current.outbox ?? []).filter((pending) => pending.seq !== item.seq);
			this.deps.store.save(current);
		}
	}

	/** events_emit; returns the event id and whether the ledger stored it (vs merely buffered it). */
	private async emitEvent(event: Record<string, unknown>): Promise<{ id: string; stored: boolean }> {
		const reply = (await this.deps.substrate.call?.("events_emit", event)) as { id?: unknown; stored?: unknown; buffered?: unknown; deduped?: unknown; duplicate?: unknown; error?: unknown } | undefined;
		// A deduped re-emit (crash between the first emit and saving its receipt) returns the
		// original id without stored:true; that event IS on the ledger, so cite it instead of
		// aborting the drain forever or storing a duplicate receipt.
		const deduped = reply?.deduped === true || reply?.duplicate === true;
		if (typeof reply?.id !== "string" || (reply.stored !== true && reply.buffered !== true && !deduped)) {
			throw new Error(`events_emit not stored: ${String(reply?.error ?? "no reply")}`);
		}
		return { id: reply.id, stored: reply.stored === true || deduped };
	}

	/** events_emit for a transition: throws unless stored/deduped, like the receipt path —
	 * accepting a buffered transition would drop it from the outbox unstored and lose it. */
	private async emit(event: Record<string, unknown>): Promise<string> {
		const emitted = await this.emitEvent(event);
		if (!emitted.stored) throw new Error(`transition ${emitted.id} buffered, not stored; will retry`);
		return emitted.id;
	}

	update(graphId: string, nodeId: string, change: (record: TaskRecord) => void): TaskRecord | null {
		const record = this.deps.store.get(graphId, nodeId);
		if (!record) return null;
		change(record);
		this.persist(record);
		return record;
	}

	/** update() that refuses after the attempt was replaced, so a late settle never writes into the new attempt. */
	private updateIfAttempt(graphId: string, nodeId: string, attempt: number, change: (record: TaskRecord) => void): TaskRecord | null {
		const record = this.deps.store.get(graphId, nodeId);
		if (!record || (record.attempt ?? 1) !== attempt) return null;
		change(record);
		this.persist(record);
		return record;
	}

	/** onSessionEvent → permission_request: recorded with a deadline, logged, never answered (D-13 floor). */
	recordApproval(graphId: string, sessionId: string, requestId: string, tool: string): void {
		const at = this.now();
		const deadlineMs = at.getTime() + (this.deps.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS);
		this.update(graphId, sessionId, (r) => {
			if (!r.pending_approvals.some((p) => p.request_id === requestId)) {
				r.pending_approvals.push({ request_id: requestId, tool, at: at.toISOString(), deadlineMs });
			}
		});
		this.log(`[substrate-host] approval pending ${graphId}/${sessionId} request ${requestId} (telegram approvals off)`);
	}

	/** onSessionEvent → permission_response: the request is no longer pending, whoever resolved it. */
	resolveApproval(graphId: string, sessionId: string, requestId: string): void {
		this.update(graphId, sessionId, (r) => {
			r.pending_approvals = r.pending_approvals.filter((p) => p.request_id !== requestId);
		});
	}

	/**
	 * The only code path that answers a permission request (D-13). Called only after an
	 * authorised callback. allow_always is refused here as well as at the button layer.
	 *
	 * Single-answer semantics: the request is claimed out of pending synchronously, before
	 * the first await, so a concurrent answer (a tap racing the timeout sweep) finds nothing
	 * and reads not_pending. A refused transport restores the claim and also reads not_pending.
	 */
	async respondApproval(graphId: string, sessionId: string, requestId: string, optionId: string): Promise<"answered" | "not_pending"> {
		if (optionId !== "allow_once" && optionId !== "reject_once") return "not_pending";
		let had = false;
		this.update(graphId, sessionId, (r) => {
			const index = r.pending_approvals.findIndex((p) => p.request_id === requestId);
			if (index >= 0) {
				r.pending_approvals.splice(index, 1);
				had = true;
			}
		});
		if (!had) return "not_pending";
		const handle = this.deps.vmFor(graphId);
		let result: { status: string };
		try {
			result = await handle.respondPermission({ sessionId, requestId, optionId });
		} catch {
			this.restoreApproval(graphId, sessionId, requestId);
			return "not_pending";
		}
		if (result.status !== "accepted") {
			this.restoreApproval(graphId, sessionId, requestId);
			return "not_pending";
		}
		this.update(graphId, sessionId, (r) => {
			if (optionId === "allow_once") r.approvals_allowed += 1;
			else r.approvals_denied += 1;
		});
		return "answered";
	}

	/** Put back a claimed approval the transport refused, so a later tap or sweep can answer it. */
	private restoreApproval(graphId: string, sessionId: string, requestId: string): void {
		this.update(graphId, sessionId, (r) => {
			if (!r.pending_approvals.some((p) => p.request_id === requestId)) {
				r.pending_approvals.push({
					request_id: requestId, tool: "unknown",
					at: this.now().toISOString(),
					deadlineMs: this.now().getTime() + (this.deps.approvalTimeoutMs ?? APPROVAL_TIMEOUT_MS),
				});
			}
		});
	}

	/**
	 * Auto-deny every approval past its deadline through the respondApproval path (D33-04):
	 * the same deny call, the same approvals_denied increment, the same pending-clearing,
	 * plus a timeout log line carrying ids only. Entries without a numeric deadline (records
	 * written before deadlines existed) never expire — fail open toward the old behavior.
	 * Returns the number of requests settled by this sweep.
	 */
	async sweepApprovalTimeouts(graphId: string, nodeId: string): Promise<number> {
		const key = `${graphId}/${nodeId}`;
		const record = this.deps.store.get(graphId, nodeId);
		if (!record?.turn_in_flight || record.released || record.exit_code !== null) return 0;
		const nowMs = this.now().getTime();
		const expired = record.pending_approvals
			.filter((p) => typeof p.deadlineMs === "number" && p.deadlineMs <= nowMs)
			.map((p) => p.request_id);
		let settled = 0;
		for (const requestId of expired) {
			const outcome = await this.respondApproval(graphId, record.session_id, requestId, "reject_once");
			settled += 1;
			this.log(`[substrate-host] approval timeout ${key} request ${requestId} (${outcome})`);
		}
		return settled;
	}

	/** Every stored field plus the live session view; later plans' record fields appear unchanged. */
	async statusOf(record: TaskRecord): Promise<TaskStatus> {
		let state = "unknown";
		let latest: number | null = null;
		let history: number | null = null;
		if (!record.released) {
			try {
				const handle = this.deps.vmFor(record.graph_id);
				const info = await handle.sessions.get({ sessionId: record.session_id });
				state = info.state.status;
				latest = info.latestSequence;
				const page = await handle.sessions.readHistory({ sessionId: record.session_id });
				history = page.events.length;
			} catch (cause) {
				this.log(`[substrate-host] session read ${record.graph_id}/${record.node_id} failed: ${String(cause)}`);
			}
		} else {
			state = "unloaded";
		}
		return {
			...record,
			phase: phaseOf(record),
			exit_code: pollCode(record, state),
			state,
			latest_sequence: latest,
			history_events: history,
		};
	}

	async status(graphId: string, nodeId: string): Promise<TaskStatus | null> {
		const record = this.deps.store.get(graphId, nodeId);
		return record ? this.statusOf(record) : null;
	}

	async list(): Promise<TaskStatus[]> {
		const out: TaskStatus[] = [];
		for (const record of this.deps.store.list()) out.push(await this.statusOf(record));
		return out;
	}

	/**
	 * Cancel the running turn; the prompt promise then settles with its stop reason. The tick
	 * clears here and the claim releases here (D32-03) — the later settle finds the `released`
	 * flag and re-releases nothing, but still folds the stop reason into the record.
	 */
	async terminate(graphId: string, nodeId: string): Promise<boolean> {
		const record = this.deps.store.get(graphId, nodeId);
		if (!record) return false;
		this.clearHeartbeat(graphId, nodeId);
		await this.deps
			.vmFor(graphId)
			.sessions.cancelPrompt({ sessionId: record.session_id })
			.catch((cause: unknown) => this.log(`[substrate-host] terminate ${graphId}/${nodeId}: ${String(cause)}`));
		await this.releaseOnce(graphId, nodeId);
		return true;
	}

	/** Cancel, unload the session and release the claim; the VM and its history stay (not delete). */
	async kill(graphId: string, nodeId: string): Promise<boolean> {
		const record = this.deps.store.get(graphId, nodeId);
		if (!record) return false;
		const handle = this.deps.vmFor(graphId);
		this.clearHeartbeat(graphId, nodeId);
		await handle.sessions
			.cancelPrompt({ sessionId: record.session_id })
			.catch((cause: unknown) => this.log(`[substrate-host] kill cancel ${graphId}/${nodeId}: ${String(cause)}`));
		await handle.sessions
			.unload({ sessionId: record.session_id })
			.catch((cause: unknown) => this.log(`[substrate-host] kill unload ${graphId}/${nodeId}: ${String(cause)}`));
		await this.releaseOnce(graphId, nodeId);
		this.update(graphId, nodeId, (r) => {
			r.turn_in_flight = false;
			if (r.last_stop_reason === null) r.last_stop_reason = "killed";
			r.exit_code = pollCode(r);
			if (!r.landed_evidence) {
				r.hold_reason ??= "killed";
				r.hold_seq = (r.hold_seq ?? 0) + 1;
			}
		});
		this.log(`[substrate-host] task killed ${graphId}/${nodeId}`);
		return true;
	}
}
