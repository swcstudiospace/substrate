// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * SpacetimeDB presence mirror — core (W3, resource-uplift programme).
 *
 * Live omp sessions are the estate's agent presence. This module keeps
 * three views of them, in strict authority order:
 *
 *   1. The FILE RECORD is the store of record for the whole tranche:
 *      one JSON file per session in the state dir
 *      (`<session_id>.json` with session_id, principal, surface,
 *      first_seen, last_seen, source). It is written every cycle,
 *      whether or not SpacetimeDB is reachable.
 *   2. The SpacetimeDB module `substrate-control-plane` (maincloud) is
 *      the MIRROR: `register_session` on appear and every cycle (the
 *      reducer is an upsert that refreshes `last_seen_at` — that is the
 *      60s heartbeat), `close_session` after a session has been absent
 *      for 2 consecutive cycles. Presence needs no schema change:
 *      `cp_session` already expresses it.
 *   3. JetStream events on CONTINUUM_MACHINES (`continuum.presence.*`)
 *      announce transitions; they are notifications, never the record.
 *
 * Fallback-first: any spacetime failure starts an outage episode — the
 * file record keeps updating, one `mirror.fallback` event is emitted
 * per episode, and the first successful cycle afterwards RESYNCS the
 * mirror from the file record (register every live session; close
 * every open cp_session row with no live file record — stale proof
 * rows closing is correct behaviour, not data loss).
 *
 * Live-session discovery: a session is live iff a running process
 * holds it — an omp process whose cmdline names the session file
 * (`--resume=<path>`) or which has the file open (fd scan; covers
 * `omp --yolo`, which names no file on its cmdline). Session files
 * live under `~/.omp/agent/sessions/` and per-agent subdirs
 * (`~/.omp/agent/<agent>/sessions/`); both are found through /proc,
 * so no directory walk is needed. The session id is the suffix of the
 * file name (`<ISO timestamp>_<id>.jsonl`); the file's own
 * `{"type":"session","id":…}` line carries the same id.
 *
 * Discovery is a trust boundary (the daemon registers what it finds
 * in the mirror and emits events for it), so a candidate path is
 * accepted only when the file exists, is owned by the referencing
 * process's uid AND by this daemon's own uid (a session another local
 * user fabricates in their own home is never mirrored — presence is
 * this service user's agents, nobody else's), and its header block
 * carries the session record naming the same id; the number of discovered sessions is
 * capped. A path that fails any check is ignored (fail closed).
 * A deleted-but-open file (an fd target reading "<path> (deleted)")
 * is stat'd and read through the /proc/<pid>/fd/<n> link itself: the
 * stripped path no longer exists, but the link still reaches the
 * inode the live process holds.
 *
 * This module is pure apart from the injected ports and the file
 * record; the daemon entry (`spacetime-presence-run.ts`) wires the
 * real CLI/NATS ports.
 */
import { chmodSync, closeSync, existsSync, openSync, readdirSync, readFileSync, readlinkSync, readSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

export interface LiveSession {
	session_id: string;
	principal: string;
	surface: string;
	/** Absolute path of the omp session file this session was observed in. */
	source: string;
}

export interface FileRecord {
	session_id: string;
	principal: string;
	surface: string;
	first_seen: string;
	last_seen: string;
	source: string;
}

export interface SpacetimePort {
	register(session_id: string, principal: string, surface: string): Promise<void>;
	close(session_id: string): Promise<void>;
	listSessions(): Promise<Array<{ session_id: string; state: string }>>;
}

export interface EventPort {
	publish(subject: string, payload: Record<string, string | number | boolean | null>, dedupeKey: string): Promise<{ stream: string; seq: number } | null>;
}

export interface PresencePorts {
	spacetime: SpacetimePort;
	events: EventPort;
	now: () => Date;
	log: (message: string) => void;
}

export const SUBJECT_OPEN = "continuum.presence.session.open";
export const SUBJECT_CLOSE = "continuum.presence.session.close";
export const SUBJECT_FALLBACK = "continuum.presence.mirror.fallback";
export const SUBJECT_RESYNC = "continuum.presence.mirror.resync";

/** Filename-safe session id: the same shape `sessionIdFromFileName` extracts. */
export const SAFE_SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{7,}$/;

export function isSafeSessionId(session_id: string): boolean {
	return SAFE_SESSION_ID_RE.test(session_id);
}

/** Session id from an omp session file name: `<timestamp>_<id>.jsonl`. */
export function sessionIdFromFileName(name: string): string | null {
	const match = /_([A-Za-z0-9][A-Za-z0-9-]{7,})\.jsonl$/.exec(basename(name));
	return match?.[1] ?? null;
}

/**
 * Discover live sessions from /proc: every process cmdline argument or
 * open fd that names a `sessions/*.jsonl` file under an omp agent dir
 * marks that session live. `procRoot` is injectable for tests.
 */
function isOmpProcess(args: string[], exe: string | null): boolean {
	const base = (p: string) => p.split("/").pop() ?? p;
	if (exe && base(exe) === "omp") return true;
	const argv0 = args[0] ?? "";
	if (base(argv0) === "omp") return true;
	// `bun|node omp ...` wrappers: a later non-session argument naming omp.
	if (["bun", "node", "bunx", "deno"].includes(base(argv0))) {
		return args.slice(1).some((arg) => !arg.endsWith(".jsonl") && !arg.startsWith("--resume=") && (base(arg) === "omp" || /(^|\/)omp(\.[tj]s)?$/.test(arg)));
	}
	return false;
}

/** Discovery cap: bounds what one cycle can register/emit, however many candidate paths /proc carries. */
export const MAX_DISCOVERED_SESSIONS = 512;

/** Leading lines scanned as a session file's header block. */
const HEADER_BLOCK_LINES = 8;
/** Bytes read for the header-block scan (the real header records are a few hundred bytes each). */
const HEADER_READ_BYTES = 8192;

/**
 * The file's header block must carry its `{"type":"session","id":…}`
 * record naming the same id. Real omp files open with a
 * `{"type":"title",…}` record on line 1 and the session record on
 * line 2, so the scan covers the first HEADER_BLOCK_LINES lines
 * rather than line 1 alone — requiring line 1 discovered zero real
 * sessions on this estate (W3 record, round 3). The first session
 * record in the block is decisive: its id must match. A header line
 * that does not parse, or a block with no session record, fails
 * closed.
 */
function sessionFileHeaderMatches(path: string, session_id: string): boolean {
	let fd: number;
	try {
		fd = openSync(path, "r");
	} catch {
		return false;
	}
	try {
		const buffer = Buffer.alloc(HEADER_READ_BYTES);
		const read = readSync(fd, buffer, 0, buffer.length, 0);
		const lines = buffer.toString("utf8", 0, read).split("\n");
		for (const line of lines.slice(0, HEADER_BLOCK_LINES)) {
			if (!line) continue;
			let parsed: unknown;
			try {
				parsed = JSON.parse(line);
			} catch {
				return false;
			}
			if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return false;
			const record = parsed as Record<string, unknown>;
			if (record.type === "session") return record.id === session_id;
		}
		return false;
	} catch {
		return false;
	} finally {
		closeSync(fd);
	}
}

export function discoverLiveSessions(procRoot = "/proc", ownUid: number | null = typeof process.getuid === "function" ? process.getuid() : null): LiveSession[] {
	const byId = new Map<string, LiveSession>();
	const consider = (rawPath: string, ownerUid: number | null, viaPath?: string) => {
		// An fd symlink to a deleted-but-open file reads back "<path> (deleted)".
		const deleted = rawPath.endsWith(" (deleted)");
		const path = deleted ? rawPath.slice(0, -" (deleted)".length) : rawPath;
		if (!path.includes("/.omp/agent/") || !path.includes("/sessions/") || !path.endsWith(".jsonl")) return;
		const session_id = sessionIdFromFileName(path);
		if (!session_id || byId.has(session_id) || byId.size >= MAX_DISCOVERED_SESSIONS) return;
		// Trust checks (see the module doc): the file must exist, belong
		// to the referencing process's uid and to this daemon's own uid,
		// and carry the session record in its header block naming this id. A cmdline string
		// alone proves nothing. A deleted-but-open file is reached
		// through the fd link (`viaPath`), never the stripped path.
		const accessPath = deleted && viaPath ? viaPath : path;
		let stat: ReturnType<typeof statSync>;
		try {
			stat = statSync(accessPath);
		} catch {
			return;
		}
		if (!stat.isFile()) return;
		if (ownerUid === null || stat.uid !== ownerUid) return;
		if (ownUid !== null && stat.uid !== ownUid) return;
		if (!sessionFileHeaderMatches(accessPath, session_id)) return;
		byId.set(session_id, { session_id, principal: "omp", surface: "omp", source: path });
	};
	let pids: string[];
	try {
		pids = readdirSync(procRoot).filter((entry) => /^\d+$/.test(entry));
	} catch {
		return [];
	}
	for (const pid of pids) {
		let args: string[];
		try {
			args = readFileSync(join(procRoot, pid, "cmdline"), "utf8").split("\0");
		} catch {
			// Process exited or cmdline unreadable: cannot verify it is omp, so skip (fail closed).
			continue;
		}
		let exe: string | null = null;
		try {
			exe = readlinkSync(join(procRoot, pid, "exe"));
		} catch {
			// No exe link (fake proc roots, other user); fall back to cmdline only.
		}
		if (!isOmpProcess(args, exe)) continue;
		let ownerUid: number | null = null;
		try {
			ownerUid = statSync(join(procRoot, pid)).uid;
		} catch {
			// Cannot establish the process owner: its references stay unverified.
		}
		for (const arg of args) {
			if (arg.startsWith("--resume=")) consider(arg.slice("--resume=".length), ownerUid);
			else if (arg.endsWith(".jsonl")) consider(arg, ownerUid);
		}
		try {
			const fdDir = join(procRoot, pid, "fd");
			for (const fd of readdirSync(fdDir)) {
				try {
					consider(readlinkSync(join(fdDir, fd)), ownerUid, join(fdDir, fd));
				} catch {
					// Not a symlink we can read (socket/pipe/other user); skip.
				}
			}
		} catch {
			// No fd access for this pid (other user / exited).
		}
	}
	return [...byId.values()].sort((a, b) => a.session_id.localeCompare(b.session_id));
}

/** Parse `spacetime sql` output rows of `"session_id" | "state"`. */
export function parseSessionRows(output: string): Array<{ session_id: string; state: string }> {
	const rows: Array<{ session_id: string; state: string }> = [];
	for (const line of output.split("\n")) {
		const match = /"([^"]+)"\s*\|\s*"([^"]+)"/.exec(line);
		if (match?.[1] && match[2]) rows.push({ session_id: match[1], state: match[2] });
	}
	return rows;
}

export function readFileRecord(stateDir: string, session_id: string): FileRecord | null {
	// session_id may come from SpacetimeDB rows (untrusted): never join the
	// state dir with an id that could traverse out of it.
	if (!isSafeSessionId(session_id)) return null;
	const path = join(stateDir, `${session_id}.json`);
	if (!existsSync(path)) return null;
	try {
		const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;
		const r = parsed as Record<string, unknown>;
		// Validate shape and identity: a corrupt/mismatched record is absent,
		// never spread into a write for another (or `undefined`) session.
		if (r.session_id !== session_id) return null;
		if (typeof r.principal !== "string" || typeof r.surface !== "string" || typeof r.source !== "string") return null;
		if (typeof r.first_seen !== "string" || !r.first_seen || typeof r.last_seen !== "string" || !r.last_seen) return null;
		return {
			session_id,
			principal: r.principal,
			surface: r.surface,
			first_seen: r.first_seen,
			last_seen: r.last_seen,
			source: r.source,
		};
	} catch {
		return null;
	}
}

export function writeFileRecord(stateDir: string, record: FileRecord): void {
	if (!isSafeSessionId(record.session_id)) throw new Error("unsafe session_id in file record write");
	const path = join(stateDir, `${record.session_id}.json`);
	const tmp = `${path}.tmp`;
	// Records hold absolute home/repo source paths: keep them private
	// regardless of umask or a pre-existing tmp file's mode.
	writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
	chmodSync(tmp, 0o600);
	renameSync(tmp, path);
}

export function listFileRecords(stateDir: string): FileRecord[] {
	let names: string[];
	try {
		names = readdirSync(stateDir);
	} catch {
		return [];
	}
	const records: FileRecord[] = [];
	for (const name of names) {
		if (!name.endsWith(".json") || name.startsWith("_")) continue;
		const record = readFileRecord(stateDir, name.slice(0, -".json".length));
		if (record) records.push(record);
	}
	return records.sort((a, b) => a.session_id.localeCompare(b.session_id));
}

interface MirrorState {
	known: Record<string, { misses: number; open: boolean; lastSeen?: string; closeStamp?: string }>;
	/**
	 * DB-row session ids that fail the safe-id shape. The CLI port
	 * refuses them (they could be consumed as CLI flags), so attempting
	 * their close throws on every cycle and one such row would wedge
	 * resync forever, ahead of every legitimate stale row. They are
	 * quarantined once — logged, persisted, never retried — and the
	 * mirror moves on; removing one takes a DB-side fix plus a state
	 * edit, which is the operator's call, not the mirror's.
	 */
	quarantined?: string[];
	outage: boolean;
	episodeStartedAt: string | null;
	/** True once the FALLBACK event for the current episode was PUBACKed. */
	fallbackEmitted?: boolean;
	/**
	 * Legacy state-file field, still written but no longer the gate:
	 * the startup reconcile runs on every process start (see
	 * `startupReconciled`), because a row created in a cycle that died
	 * before `saveState` has no `known` entry after its session ends,
	 * and only a per-startup reconcile ever closes it.
	 */
	bootstrapped?: boolean;
}

export interface CycleReport {
	live: number;
	registered: number;
	closed: number;
	mirrorOk: boolean;
	resynced: boolean;
}

const MIRROR_STATE_FILE = "_mirror.json";

export class PresenceMirror {
	private state: MirrorState;
	/** True once THIS process has run the startup unknown-row reconcile (or a resync, which supersedes it). */
	private startupReconciled = false;
	/** Ids the module refuses for good (closed; a resumed session keeps its id). */
	private readonly refused = new Set<string>();

	constructor(
		private readonly stateDir: string,
		private readonly ports: PresencePorts,
		private readonly closeAfterMisses = 2,
	) {
		this.state = this.loadState();
	}

	private loadState(): MirrorState {
		try {
			const parsed: unknown = JSON.parse(readFileSync(join(this.stateDir, MIRROR_STATE_FILE), "utf8"));
			if (parsed !== null && typeof parsed === "object" && (parsed as MirrorState).known) {
				const state = parsed as MirrorState;
				// `known` is keyed by session ids that can come from DB rows:
				// a plain object would read inherited names ("toString",
				// "constructor", "__proto__") as existing entries. Rebuild
				// it null-prototype so every key is a real entry.
				return { ...state, known: Object.assign(Object.create(null) as MirrorState["known"], state.known) };
			}
		} catch {
			// First run: empty state.
		}
		return { known: Object.create(null) as MirrorState["known"], outage: false, episodeStartedAt: null, bootstrapped: false };
	}

	private saveState(): void {
		const path = join(this.stateDir, MIRROR_STATE_FILE);
		const tmp = `${path}.tmp`;
		writeFileSync(tmp, `${JSON.stringify(this.state, null, 2)}\n`, { mode: 0o600 });
		chmodSync(tmp, 0o600);
		renameSync(tmp, path);
	}

	/** Quarantine an unsafe DB-row id once: log it and remember it across restarts. */
	private quarantine(session_id: string): void {
		if (!this.state.quarantined) this.state.quarantined = [];
		const list = this.state.quarantined;
		if (list.includes(session_id)) return;
		if (list.length < 1024) list.push(session_id);
		this.ports.log(`quarantining unsafe session_id from a DB row (never passed to the CLI): ${JSON.stringify(session_id)}`);
	}

	/**
	 * Register (or heartbeat) one session. A closed row can never be
	 * re-registered, so that refusal returns false instead of starting
	 * an outage that would repeat for as long as the session lives.
	 * Every other failure propagates.
	 */
	private async register(session: LiveSession): Promise<boolean> {
		if (this.refused.has(session.session_id)) return false;
		try {
			await this.ports.spacetime.register(session.session_id, session.principal, session.surface);
			return true;
		} catch (cause) {
			const reason = cause instanceof Error ? cause.message : String(cause);
			if (!/is closed; register a new id/.test(reason)) throw cause;
			this.refused.add(session.session_id);
			this.ports.log(`session ${session.session_id} is not mirrored: ${reason}`);
			return false;
		}
	}

	private async emit(subject: string, session_id: string | null, dedupeKey: string, extra: Record<string, string | number | boolean | null> = {}): Promise<void> {
		const ack = await this.ports.events.publish(
			subject,
			{
				type: subject.replace("continuum.", ""),
				ts: this.ports.now().toISOString(),
				surface: "substrate-presence",
				...(session_id ? { session_id } : {}),
				...extra,
			},
			dedupeKey,
		);
		// PUBACK-required: a null ack is a failed cycle, not a log line.
		// Callers emit before advancing mirror state, so the throw routes
		// to the outage path with the transition unadvanced and the retry
		// re-emits under the same dedupe key.
		if (ack === null) throw new Error(`event publish not acked: ${subject} (${dedupeKey})`);
	}

	/**
	 * Emit the per-episode FALLBACK event and mark it emitted only on
	 * PUBACK (emit throws otherwise), so a later cycle retries it under
	 * the episode's stable dedupe key instead of skipping it because
	 * `outage` is already true.
	 */
	private async emitFallbackPending(reason: string): Promise<void> {
		const episode = this.state.episodeStartedAt;
		if (!episode) throw new Error("fallback emit without episode start");
		await this.emit(SUBJECT_FALLBACK, null, `presence-fallback:${episode}`, { reason: reason.slice(0, 200) });
		this.state.fallbackEmitted = true;
	}

	/**
	 * Reset `first_seen` on close so the next open of the same session
	 * file gets a fresh per-episode OPEN dedupe key (the OPEN key is
	 * derived from `first_seen`, which is otherwise never reset and
	 * would make a legitimate reopen dedupe-collide with the first open).
	 */
	private resetFirstSeenOnClose(session_id: string, stamp: string): void {
		const record = readFileRecord(this.stateDir, session_id);
		if (!record) return;
		writeFileRecord(this.stateDir, { ...record, first_seen: stamp });
	}

	/** Stable per-episode stamp for a close dedupe key: survives a crash-before-save retry. */
	private closeStamp(session_id: string, knownStamp: string | undefined, fallback: string): string {
		const entry = this.state.known[session_id];
		if (entry?.closeStamp) return entry.closeStamp;
		if (knownStamp) return knownStamp;
		const record = readFileRecord(this.stateDir, session_id);
		const recorded = record?.last_seen ?? record?.first_seen;
		if (recorded) return recorded;
		// Record-less stale row: persist the fallback stamp BEFORE the caller
		// emits, so a retry after emit-but-failed-close (or a crash) reuses it
		// and consumer dedupe collapses the duplicate CLOSE.
		this.state.known[session_id] = {
			...entry,
			misses: entry?.misses ?? 0,
			open: entry?.open ?? true,
			lastSeen: entry?.lastSeen ?? fallback,
			closeStamp: fallback,
		};
		this.saveState();
		return fallback;
	}

	/**
	 * Record that a CLOSE was PUBACKed before the DB close is attempted:
	 * clearing `open` (keeping the close stamp for dedupe on DB-close
	 * retry) means a revival before that retry re-emits OPEN instead of
	 * being suppressed as already-open, and resetting `first_seen`
	 * gives that OPEN a fresh dedupe key.
	 */
	private markCloseEmitted(session_id: string, stamp: string, nowIso: string): void {
		const entry = this.state.known[session_id];
		this.state.known[session_id] = {
			...entry,
			misses: entry?.misses ?? 0,
			open: false,
			lastSeen: entry?.lastSeen ?? stamp,
			closeStamp: stamp,
		};
		this.resetFirstSeenOnClose(session_id, nowIso);
		this.saveState();
	}

	/** One mirror cycle: update the file record, then mirror + emit. Never throws. */
	async cycle(live: LiveSession[]): Promise<CycleReport> {
		const nowIso = this.ports.now().toISOString();
		const liveIds = new Set(live.map((s) => s.session_id));
		let registered = 0;
		let closed = 0;
		let fallbackAttempted = false;
		try {
			// 1. File record first — it is authoritative and never blocked by the mirror.
			// Inside the try so a write failure (ENOSPC/EACCES/ENOENT) enters the outage path instead of escaping.
			for (const session of live) {
				const existing = readFileRecord(this.stateDir, session.session_id);
				writeFileRecord(this.stateDir, {
					session_id: session.session_id,
					principal: session.principal,
					surface: session.surface,
					first_seen: existing?.first_seen ?? nowIso,
					last_seen: nowIso,
					source: session.source,
				});
			}
			if (this.state.outage && !this.state.fallbackEmitted) {
				// Retry a FALLBACK whose first publish was not acked, before
				// the resync clears the episode (a successful resync never
				// reaches the catch, so retrying only there would lose it).
				if (!this.state.episodeStartedAt) this.state.episodeStartedAt = nowIso;
				fallbackAttempted = true;
				try {
					await this.emitFallbackPending("mirror outage");
					this.saveState();
				} catch (cause) {
					// The event plane is still down (null PUBACK), but the
					// mirror may be reachable: aborting here would freeze
					// register heartbeats and closes for the whole outage.
					// Log and still attempt the resync below; the episode
					// stays open and `fallbackEmitted` stays false, so a
					// later cycle retries the emit under the same key.
					this.ports.log(`fallback emit retry failed (continuing to resync): ${cause instanceof Error ? cause.message : String(cause)}`);
				}
			}
			if (this.state.outage) {
				// Resync: register every live session, close every open mirror
				// row that has no live file record.
				for (const session of live) {
					if (!(await this.register(session))) continue;
					registered++;
					if (!this.state.known[session.session_id]?.open) {
						const record = readFileRecord(this.stateDir, session.session_id);
						await this.emit(SUBJECT_OPEN, session.session_id, `presence-open:${session.session_id}:${record?.first_seen ?? nowIso}`, { resync: true });
					}
					this.state.known[session.session_id] = { misses: 0, open: true, lastSeen: nowIso };
				}
				const rows = await this.ports.spacetime.listSessions();
				for (const row of rows) {
					if (row.state === "open" && !liveIds.has(row.session_id)) {
						if (!isSafeSessionId(row.session_id)) {
							// The CLI port refuses unsafe ids: attempting
							// this close would throw and wedge the resync
							// on this row every cycle. Quarantine it and
							// keep closing the legitimate stale rows.
							this.quarantine(row.session_id);
							continue;
						}
						// Emit before closing/deleting state: a failed publish
						// leaves the row open and `known` intact for retry.
						const stamp = this.closeStamp(row.session_id, this.state.known[row.session_id]?.lastSeen, nowIso);
						await this.emit(SUBJECT_CLOSE, row.session_id, `presence-close:${row.session_id}:${stamp}`, { resync: true });
						this.markCloseEmitted(row.session_id, stamp, nowIso);
						await this.ports.spacetime.close(row.session_id);
						closed++;
						this.resetFirstSeenOnClose(row.session_id, nowIso);
						delete this.state.known[row.session_id];
					}
				}
				// Known sessions that vanished during the outage close too.
				for (const id of Object.keys(this.state.known)) {
					if (!liveIds.has(id)) {
						this.resetFirstSeenOnClose(id, nowIso);
						delete this.state.known[id];
					}
				}
				const episode = this.state.episodeStartedAt ?? nowIso;
				// Emit before clearing the episode, and only clear it once the
				// state save succeeds: if either throws, the catch keeps
				// outage/episodeStartedAt, so the retry re-emits RESYNC under
				// the same dedupe key instead of a fresh per-episode key.
				await this.emit(SUBJECT_RESYNC, null, `presence-resync:${episode}`, { episode_started_at: episode, live: live.length, closed_stale: closed });
				this.state.outage = false;
				this.state.episodeStartedAt = null;
				this.state.fallbackEmitted = false;
				this.state.bootstrapped = true;
				this.startupReconciled = true;
				try {
					this.saveState();
				} catch (saveCause) {
					this.state.outage = true;
					this.state.episodeStartedAt = episode;
					this.state.fallbackEmitted = true;
					throw saveCause;
				}
				return { live: live.length, registered, closed, mirrorOk: true, resynced: true };
			}
			// Normal cycle: heartbeat every live session; open events for new ones.
			for (const session of live) {
				const isNew = !this.state.known[session.session_id]?.open;
				if (!(await this.register(session))) continue;
				registered++;
				// Emit before marking open: a null PUBACK throws here with
				// `known` unadvanced, so the resync retry re-emits OPEN.
				if (isNew) {
					const record = readFileRecord(this.stateDir, session.session_id);
					await this.emit(SUBJECT_OPEN, session.session_id, `presence-open:${session.session_id}:${record?.first_seen ?? nowIso}`);
				}
				this.state.known[session.session_id] = { misses: 0, open: true, lastSeen: nowIso };
			}
			// Startup reconcile (fresh/lost mirror state): close open DB rows that
			// are neither live nor known — the absent loop below only iterates
			// `known`, so probe/stale rows would otherwise stay open forever.
			// Known-but-absent sessions keep their miss-count grace below.
			if (!this.startupReconciled) {
				const rows = await this.ports.spacetime.listSessions();
				for (const row of rows) {
					if (row.state === "open" && !liveIds.has(row.session_id) && !this.state.known[row.session_id]) {
						if (!isSafeSessionId(row.session_id)) {
							this.quarantine(row.session_id);
							continue;
						}
						const stamp = this.closeStamp(row.session_id, undefined, nowIso);
						await this.emit(SUBJECT_CLOSE, row.session_id, `presence-close:${row.session_id}:${stamp}`, { resync: true });
						this.markCloseEmitted(row.session_id, stamp, nowIso);
						await this.ports.spacetime.close(row.session_id);
						closed++;
						this.resetFirstSeenOnClose(row.session_id, nowIso);
						delete this.state.known[row.session_id];
					}
				}
				this.state.bootstrapped = true;
				this.startupReconciled = true;
			}
			// `open=false` absent entries are zombies of a close whose CLOSE
			// was acked and persisted by markCloseEmitted before the DB close
			// ran. A crash there leaves outage=false, so the resync branch
			// never revisits the row and the startup reconcile has already
			// run this process: reconcile it against the DB here instead
			// of assuming the close completed.
			const zombieIds = Object.entries(this.state.known)
				.filter(([id, entry]) => !entry.open && !liveIds.has(id))
				.map(([id]) => id);
			if (zombieIds.length > 0) {
				const rows = await this.ports.spacetime.listSessions();
				const openIds = new Set(rows.filter((r) => r.state === "open").map((r) => r.session_id));
				for (const id of zombieIds) {
					if (openIds.has(id) && isSafeSessionId(id)) {
						await this.ports.spacetime.close(id);
						closed++;
					} else if (openIds.has(id)) {
						this.quarantine(id);
					}
					delete this.state.known[id];
				}
			}
			// Absent sessions: close after N consecutive missed cycles.
			for (const [id, entry] of Object.entries(this.state.known)) {
				if (liveIds.has(id)) continue;
				if (!entry.open) {
					delete this.state.known[id];
					continue;
				}
				entry.misses++;
				if (entry.misses >= this.closeAfterMisses && entry.open) {
					// Emit before closing/deleting: a null PUBACK throws with
					// the entry still open, so the retry re-emits CLOSE.
					const stamp = this.closeStamp(id, entry.lastSeen, nowIso);
					await this.emit(SUBJECT_CLOSE, id, `presence-close:${id}:${stamp}`);
					this.markCloseEmitted(id, stamp, nowIso);
					await this.ports.spacetime.close(id);
					closed++;
					this.resetFirstSeenOnClose(id, nowIso);
					delete this.state.known[id];
				}
			}
			this.saveState();
			return { live: live.length, registered, closed, mirrorOk: true, resynced: false };
		} catch (cause) {
			// Fallback-first: emit fallback once per outage episode and keep
			// cycling. Nothing in here may throw out of cycle().
			const reason = cause instanceof Error ? cause.message : String(cause);
			try {
				if (!this.state.outage) {
					this.state.outage = true;
					this.state.episodeStartedAt = nowIso;
					this.state.fallbackEmitted = false;
					try {
						this.saveState();
					} catch (saveCause) {
						this.ports.log(`mirror state save failed: ${saveCause instanceof Error ? saveCause.message : String(saveCause)}`);
					}
				}
				if (!this.state.fallbackEmitted && !fallbackAttempted) {
					fallbackAttempted = true;
					await this.emitFallbackPending(reason);
					try {
						this.saveState();
					} catch (saveCause) {
						this.ports.log(`mirror state save failed: ${saveCause instanceof Error ? saveCause.message : String(saveCause)}`);
					}
				}
			} catch (inner) {
				try {
					this.ports.log(`mirror fallback emit failed: ${inner instanceof Error ? inner.message : String(inner)}`);
				} catch {
					// Log port itself failed; cycle() still must not throw.
				}
			}
			try {
				this.ports.log(`mirror cycle failed (outage episode ${this.state.episodeStartedAt ?? nowIso}): ${reason}`);
			} catch {
				// See above.
			}
			return { live: live.length, registered, closed, mirrorOk: false, resynced: false };
		}
	}
}
