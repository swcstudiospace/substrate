import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	discoverLiveSessions,
	isSafeSessionId,
	listFileRecords,
	parseSessionRows,
	PresenceMirror,
	readFileRecord,
	sessionIdFromFileName,
	type EventPort,
	type LiveSession,
	type SpacetimePort,
} from "./spacetime-presence.ts";

const SESSION_A: LiveSession = {
	session_id: "01aaaaaa-1111-7000-8000-000000000001",
	principal: "omp",
	surface: "omp",
	source: "/home/x/.omp/agent/sessions/-repo/2026-12-25T00-00-00-000Z_01aaaaaa-1111-7000-8000-000000000001.jsonl",
};

function fakePorts() {
	const spacetimeCalls: string[] = [];
	const events: Array<{ subject: string; dedupeKey: string }> = [];
	let failRegister = false;
	let failEvents = false;
	let failClose = false;
	let rows: Array<{ session_id: string; state: string }> = [];
	const spacetime: SpacetimePort = {
		async register(id) {
			if (failRegister) throw new Error("dead endpoint");
			spacetimeCalls.push(`register:${id}`);
			rows = [...rows.filter((r) => r.session_id !== id), { session_id: id, state: "open" }];
		},
		async close(id) {
			if (failClose) throw new Error("close failed");
			spacetimeCalls.push(`close:${id}`);
			rows = rows.map((r) => (r.session_id === id ? { ...r, state: "closed" } : r));
		},
		async listSessions() {
			return rows;
		},
	};
	const eventPort: EventPort = {
		async publish(subject, _payload, dedupeKey) {
			events.push({ subject, dedupeKey });
			return failEvents ? null : { stream: "CONTINUUM_MACHINES", seq: events.length };
		},
	};
	return {
		spacetime,
		eventPort,
		spacetimeCalls,
		events,
		setFailRegister: (v: boolean) => {
			failRegister = v;
		},
		setFailEvents: (v: boolean) => {
			failEvents = v;
		},
		setFailClose: (v: boolean) => {
			failClose = v;
		},
		seedRows: (r: Array<{ session_id: string; state: string }>) => {
			rows = r;
		},
	};
}

function makeMirror(stateDir: string, fakes: ReturnType<typeof fakePorts>) {
	let tick = 0;
	return new PresenceMirror(stateDir, {
		spacetime: fakes.spacetime,
		events: fakes.eventPort,
		now: () => new Date(Date.UTC(2026, 11, 25, 0, 0, tick++ * 60)),
		log: () => undefined,
	});
}

describe("sessionIdFromFileName", () => {
	test("extracts the id suffix", () => {
		expect(sessionIdFromFileName("2026-12-23T10-06-12-510Z_01a2a25d-981e-759e-bcec-37682938e3f2.jsonl")).toBe(
			"01a2a25d-981e-759e-bcec-37682938e3f2",
		);
		expect(sessionIdFromFileName("/some/dir/2026-12-23T10-06-12-510Z_01a2a25d.jsonl")).toBe("01a2a25d");
		expect(sessionIdFromFileName("notes.txt")).toBeNull();
	});
});

describe("discoverLiveSessions", () => {
	/** A real session file under a fake home: header line naming the id, as omp writes it. */
	function makeSessionFile(root: string, id: string): LiveSession {
		const source = join(root, "home", ".omp", "agent", "sessions", "-repo", `2026-12-25T00-00-00-000Z_${id}.jsonl`);
		mkdirSync(join(source, ".."), { recursive: true });
		writeFileSync(source, `${JSON.stringify({ type: "session", id })}\n`);
		return { session_id: id, principal: "omp", surface: "omp", source };
	}

	test("finds sessions named on a live process cmdline", () => {
		const root = mkdtempSync(join(tmpdir(), "presence-proc-"));
		const session = makeSessionFile(root, SESSION_A.session_id);
		const pidDir = join(root, "4242");
		mkdirSync(pidDir, { recursive: true });
		writeFileSync(join(pidDir, "cmdline"), `omp\0--resume=${session.source}\0`);
		mkdirSync(join(pidDir, "fd"));
		const found = discoverLiveSessions(root);
		expect(found).toEqual([session]);
	});

	test("finds a deleted-but-open session file via fd scan", () => {
		const root = mkdtempSync(join(tmpdir(), "presence-proc-"));
		const session = makeSessionFile(root, SESSION_A.session_id);
		// Genuinely deleted: the original path no longer exists; the file
		// survives only under its " (deleted)" name, as an unlinked inode
		// survives behind a /proc fd link. Stat-ing the stripped path
		// ENOENTs (the pre-F-7 behaviour dropped the session); stat-ing
		// through the fd link reaches it.
		renameSync(session.source, `${session.source} (deleted)`);
		expect(() => statSync(session.source)).toThrow();
		const ompDir = join(root, "4245");
		mkdirSync(join(ompDir, "fd"), { recursive: true });
		writeFileSync(join(ompDir, "cmdline"), "omp\0--yolo\0");
		symlinkSync(`${session.source} (deleted)`, join(ompDir, "fd", "3"));
		expect(discoverLiveSessions(root)).toEqual([session]);
	});

	test("ignores sessions not owned by the daemon's own uid (F-9)", () => {
		const root = mkdtempSync(join(tmpdir(), "presence-proc-"));
		const session = makeSessionFile(root, SESSION_A.session_id);
		const pidDir = join(root, "4242");
		mkdirSync(pidDir, { recursive: true });
		writeFileSync(join(pidDir, "cmdline"), `omp\0--resume=${session.source}\0`);
		mkdirSync(join(pidDir, "fd"));
		// The file and the referencing process both belong to the test
		// user; a daemon running as any OTHER uid must not mirror it.
		const otherUid = (process.getuid ? process.getuid() : 0) + 999;
		expect(discoverLiveSessions(root, otherUid)).toEqual([]);
		expect(discoverLiveSessions(root)).toEqual([session]);
	});

	test("ignores non-omp holders and finds omp sessions only via fd scan", () => {
		const root = mkdtempSync(join(tmpdir(), "presence-proc-"));
		const session = makeSessionFile(root, SESSION_A.session_id);
		const tailDir = join(root, "4243");
		mkdirSync(join(tailDir, "fd"), { recursive: true });
		writeFileSync(join(tailDir, "cmdline"), `tail\0-f\0${session.source}\0`);
		symlinkSync(session.source, join(tailDir, "fd", "3"));
		expect(discoverLiveSessions(root)).toEqual([]);
		const ompDir = join(root, "4244");
		mkdirSync(join(ompDir, "fd"), { recursive: true });
		writeFileSync(join(ompDir, "cmdline"), "omp\0--yolo\0");
		symlinkSync(session.source, join(ompDir, "fd", "3"));
		expect(discoverLiveSessions(root)).toEqual([session]);
	});

	test("ignores a cmdline-named session file that does not exist", () => {
		const root = mkdtempSync(join(tmpdir(), "presence-proc-"));
		const pidDir = join(root, "4242");
		mkdirSync(pidDir, { recursive: true });
		// SESSION_A.source is a plausible path shape that was never created.
		writeFileSync(join(pidDir, "cmdline"), `omp\0--resume=${SESSION_A.source}\0`);
		mkdirSync(join(pidDir, "fd"));
		expect(discoverLiveSessions(root)).toEqual([]);
	});

	test("ignores a session file whose header names a different id", () => {
		const root = mkdtempSync(join(tmpdir(), "presence-proc-"));
		const session = makeSessionFile(root, SESSION_A.session_id);
		writeFileSync(session.source, `${JSON.stringify({ type: "session", id: "01cccccc-3333-7000-8000-000000000003" })}\n`);
		const pidDir = join(root, "4242");
		mkdirSync(pidDir, { recursive: true });
		writeFileSync(join(pidDir, "cmdline"), `omp\0--resume=${session.source}\0`);
		mkdirSync(join(pidDir, "fd"));
		expect(discoverLiveSessions(root)).toEqual([]);
	});
	/** A session file in the real omp format: a title record on line 1, the session record on line 2. */
	function makeTitleFirstSessionFile(root: string, id: string, sessionRecordId = id): LiveSession {
		const source = join(root, "home", ".omp", "agent", "sessions", "-repo", `2026-12-25T00-00-00-000Z_${id}.jsonl`);
		mkdirSync(join(source, ".."), { recursive: true });
		const title = JSON.stringify({ type: "title", v: 1, title: "a session", source: "auto", updatedAt: "2026-12-25T00:00:00.000Z" });
		const session = JSON.stringify({ type: "session", version: 3, id: sessionRecordId, timestamp: "2026-12-25T00:00:00.000Z", cwd: "/repo" });
		writeFileSync(source, `${title}\n${session}\n`);
		return { session_id: id, principal: "omp", surface: "omp", source };
	}

	test("finds a title-first session file (the real omp format)", () => {
		const root = mkdtempSync(join(tmpdir(), "presence-proc-"));
		const session = makeTitleFirstSessionFile(root, SESSION_A.session_id);
		const pidDir = join(root, "4242");
		mkdirSync(pidDir, { recursive: true });
		writeFileSync(join(pidDir, "cmdline"), `omp\0--resume=${session.source}\0`);
		mkdirSync(join(pidDir, "fd"));
		expect(discoverLiveSessions(root)).toEqual([session]);
	});

	test("ignores a title-first session file whose session record names a different id", () => {
		const root = mkdtempSync(join(tmpdir(), "presence-proc-"));
		const session = makeTitleFirstSessionFile(root, SESSION_A.session_id, "01cccccc-3333-7000-8000-000000000003");
		const pidDir = join(root, "4242");
		mkdirSync(pidDir, { recursive: true });
		writeFileSync(join(pidDir, "cmdline"), `omp\0--resume=${session.source}\0`);
		mkdirSync(join(pidDir, "fd"));
		expect(discoverLiveSessions(root)).toEqual([]);
	});
});

describe("parseSessionRows", () => {
	test("parses sql table output", () => {
		const out = ' "w3-proof-session" | "open" \n "x" | "closed" \n';
		expect(parseSessionRows(out)).toEqual([
			{ session_id: "w3-proof-session", state: "open" },
			{ session_id: "x", state: "closed" },
		]);
	});
});

describe("PresenceMirror", () => {
	test("a permanently refused session is skipped once, without wedging later sessions or starting an outage", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		const sessionB: LiveSession = { ...SESSION_A, session_id: "01bbbbbb-2222-7000-8000-000000000002" };
		const register = fakes.spacetime.register;
		let attemptsA = 0;
		fakes.spacetime.register = async (id, principal, surface) => {
			if (id === SESSION_A.session_id) {
				attemptsA++;
				throw new Error(`session ${id} is closed; register a new id`);
			}
			return register(id, principal, surface);
		};
		const mirror = makeMirror(dir, fakes);
		const first = await mirror.cycle([SESSION_A, sessionB]);
		const second = await mirror.cycle([SESSION_A, sessionB]);
		expect(first.mirrorOk).toBe(true);
		expect(second.mirrorOk).toBe(true);
		expect(second.registered).toBe(1);
		expect(fakes.spacetimeCalls.filter((c) => c === `register:${sessionB.session_id}`)).toHaveLength(2);
		expect(attemptsA).toBe(1);
		expect(fakes.events.map((e) => e.subject)).not.toContain("continuum.presence.mirror.fallback");
	});

	test("appear heartbeats, absence closes after 2 cycles, file record persists", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		const mirror = makeMirror(dir, fakes);
		const first = await mirror.cycle([SESSION_A]);
		expect(first.mirrorOk).toBe(true);
		expect(fakes.events.map((e) => e.subject)).toContain("continuum.presence.session.open");
		const second = await mirror.cycle([SESSION_A]);
		expect(second.registered).toBe(1);
		const records = listFileRecords(dir);
		expect(records).toHaveLength(1);
		expect(records[0]?.session_id).toBe(SESSION_A.session_id);
		expect(records[0]?.first_seen).not.toBe(records[0]?.last_seen);
		await mirror.cycle([]);
		const closedCycle = await mirror.cycle([]);
		expect(closedCycle.closed).toBe(1);
		expect(fakes.events.map((e) => e.subject)).toContain("continuum.presence.session.close");
	});

	test("an unsafe DB-row id is quarantined, never wedging the reconcile (F-11)", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		// The real CLI port refuses unsafe ids (F-4): mimic that throw.
		const cliPort: SpacetimePort = {
			register: fakes.spacetime.register,
			listSessions: fakes.spacetime.listSessions,
			async close(id) {
				if (!isSafeSessionId(id)) throw new Error(`refusing unsafe session_id: ${id}`);
				return fakes.spacetime.close(id);
			},
		};
		fakes.seedRows([
			{ session_id: "--help", state: "open" },
			{ session_id: "stale-session-1", state: "open" },
		]);
		let tick = 0;
		const mirror = new PresenceMirror(dir, {
			spacetime: cliPort,
			events: fakes.eventPort,
			now: () => new Date(Date.UTC(2026, 11, 25, 0, 0, tick++ * 60)),
			log: () => undefined,
		});
		const first = await mirror.cycle([]);
		// The poisoned row did not wedge the cycle: the legitimate stale
		// row closed, the mirror stayed healthy, and the unsafe id was
		// never passed to close.
		expect(first.mirrorOk).toBe(true);
		expect(first.closed).toBe(1);
		expect(fakes.spacetimeCalls).toContain("close:stale-session-1");
		expect(fakes.spacetimeCalls).not.toContain("close:--help");
		// And it stays quarantined on later cycles (persisted in state).
		const state = JSON.parse(readFileSync(join(dir, "_mirror.json"), "utf8")) as { quarantined?: string[] };
		expect(state.quarantined).toEqual(["--help"]);
		const second = await mirror.cycle([]);
		expect(second.mirrorOk).toBe(true);
	});

	test("spacetime failure: files keep updating, fallback once per episode, resync closes stale rows", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		fakes.seedRows([{ session_id: "w3-proof-session", state: "open" }]);
		const mirror = makeMirror(dir, fakes);
		fakes.setFailRegister(true);
		const down1 = await mirror.cycle([SESSION_A]);
		expect(down1.mirrorOk).toBe(false);
		const down2 = await mirror.cycle([SESSION_A]);
		expect(down2.mirrorOk).toBe(false);
		// File record kept updating through the outage.
		expect(listFileRecords(dir)).toHaveLength(1);
		const fallbacks = fakes.events.filter((e) => e.subject === "continuum.presence.mirror.fallback");
		expect(fallbacks).toHaveLength(1);
		fakes.setFailRegister(false);
		const recovered = await mirror.cycle([SESSION_A]);
		expect(recovered.resynced).toBe(true);
		expect(fakes.spacetimeCalls).toContain("close:w3-proof-session");
		expect(fakes.events.map((e) => e.subject)).toContain("continuum.presence.mirror.resync");
	});

	test("fresh mirror state closes pre-existing open rows on first cycle", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		fakes.seedRows([{ session_id: "w3-proof-session", state: "open" }]);
		const mirror = makeMirror(dir, fakes);
		const report = await mirror.cycle([]);
		expect(report.closed).toBe(1);
		expect(fakes.spacetimeCalls).toContain("close:w3-proof-session");
	});

	test("cycle never throws when the file-record write fails", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const stateDir = join(dir, "not-a-dir");
		writeFileSync(stateDir, "x");
		const fakes = fakePorts();
		const mirror = makeMirror(stateDir, fakes);
		const report = await mirror.cycle([SESSION_A]);
		expect(report.mirrorOk).toBe(false);
	});

	test("close dedupe key is stable (keyed by last live sighting, not close time)", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		const mirror = makeMirror(dir, fakes);
		await mirror.cycle([SESSION_A]);
		await mirror.cycle([SESSION_A]);
		const lastSeen = listFileRecords(dir)[0]?.last_seen;
		await mirror.cycle([]);
		await mirror.cycle([]);
		const close = fakes.events.find((e) => e.subject === "continuum.presence.session.close");
		expect(close?.dedupeKey).toBe(`presence-close:${SESSION_A.session_id}:${lastSeen}`);
	});

	test("absent open=false zombie with still-open DB row is reconciled, then dropped (crash after markCloseEmitted)", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		writeFileSync(join(dir, "_mirror.json"), JSON.stringify({ known: { [SESSION_A.session_id]: { misses: 99, open: false, closeStamp: "2026-12-25T00:00:00.000Z" } }, outage: false, episodeStartedAt: null, bootstrapped: true }));
		const fakes = fakePorts();
		fakes.seedRows([{ session_id: SESSION_A.session_id, state: "open" }]);
		const mirror = makeMirror(dir, fakes);
		const report = await mirror.cycle([]);
		expect(report.closed).toBe(1);
		expect(fakes.spacetimeCalls).toContain(`close:${SESSION_A.session_id}`);
		const rows = await fakes.spacetime.listSessions();
		expect(rows.find((r) => r.session_id === SESSION_A.session_id)?.state).toBe("closed");
		const saved = JSON.parse(readFileSync(join(dir, "_mirror.json"), "utf8")) as { known: Record<string, unknown> };
		expect(saved.known[SESSION_A.session_id]).toBeUndefined();
	});

	test("absent open=false zombie whose DB row is already closed is dropped without a close call", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		writeFileSync(join(dir, "_mirror.json"), JSON.stringify({ known: { [SESSION_A.session_id]: { misses: 99, open: false } }, outage: false, episodeStartedAt: null, bootstrapped: true }));
		const fakes = fakePorts();
		fakes.seedRows([{ session_id: SESSION_A.session_id, state: "closed" }]);
		const mirror = makeMirror(dir, fakes);
		await mirror.cycle([]);
		const saved = JSON.parse(readFileSync(join(dir, "_mirror.json"), "utf8")) as { known: Record<string, unknown> };
		expect(saved.known[SESSION_A.session_id]).toBeUndefined();
		expect(fakes.spacetimeCalls).not.toContain(`close:${SESSION_A.session_id}`);
	});

	test("FALLBACK whose first publish is not acked is retried until acked, under the episode dedupe key", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		const mirror = makeMirror(dir, fakes);
		fakes.setFailRegister(true);
		fakes.setFailEvents(true);
		const down = await mirror.cycle([SESSION_A]);
		expect(down.mirrorOk).toBe(false);
		// NATS recovers but spacetime is still down: resync branch fails in
		// register, so the retry must come from the pending-fallback path.
		fakes.setFailEvents(false);
		const stillDown = await mirror.cycle([SESSION_A]);
		expect(stillDown.mirrorOk).toBe(false);
		let fallbacks = fakes.events.filter((e) => e.subject === "continuum.presence.mirror.fallback");
		expect(fallbacks.length).toBeGreaterThanOrEqual(2);
		expect(fallbacks[0]?.dedupeKey).toBe(fallbacks[fallbacks.length - 1]?.dedupeKey);
		// No duplicate fallback once acked, even across another failed cycle.
		await mirror.cycle([SESSION_A]);
		fallbacks = fakes.events.filter((e) => e.subject === "continuum.presence.mirror.fallback");
		const ackedCount = fallbacks.length;
		await mirror.cycle([SESSION_A]);
		expect(fakes.events.filter((e) => e.subject === "continuum.presence.mirror.fallback")).toHaveLength(ackedCount);
		// Recovery resync must not re-emit FALLBACK for the acked episode.
		fakes.setFailRegister(false);
		const recovered = await mirror.cycle([SESSION_A]);
		expect(recovered.resynced).toBe(true);
		expect(fakes.events.filter((e) => e.subject === "continuum.presence.mirror.fallback")).toHaveLength(ackedCount);
	});

	test("a failed FALLBACK retry does not freeze the mirror: resync still registers while events are down", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		const mirror = makeMirror(dir, fakes);
		fakes.setFailRegister(true);
		fakes.setFailEvents(true);
		const down = await mirror.cycle([SESSION_A]);
		expect(down.mirrorOk).toBe(false);
		// SpacetimeDB recovers; the event plane is still down, so the
		// pending FALLBACK retry fails again — but the cycle must still
		// attempt the resync instead of aborting at the retry.
		fakes.setFailRegister(false);
		fakes.spacetimeCalls.length = 0;
		const retry = await mirror.cycle([SESSION_A]);
		expect(retry.mirrorOk).toBe(false);
		expect(fakes.spacetimeCalls).toContain(`register:${SESSION_A.session_id}`);
	});

	test("startup reconcile closes open rows whose ids collide with Object prototype names", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		fakes.seedRows([{ session_id: "constructor", state: "open" }]);
		const mirror = makeMirror(dir, fakes);
		const report = await mirror.cycle([]);
		expect(fakes.spacetimeCalls).toContain("close:constructor");
		expect(report.closed).toBe(1);
	});

	test("startup reconcile runs on every process start, not only the first ever", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		const first = makeMirror(dir, fakes);
		await first.cycle([]);
		// A row the persisted `known` has never seen (its creating cycle
		// died before saveState) must still be reconciled by a restarted
		// mirror on its first cycle.
		fakes.seedRows([{ session_id: "01bbbbbb-2222-7000-8000-000000000002", state: "open" }]);
		const restarted = makeMirror(dir, fakes);
		const report = await restarted.cycle([]);
		expect(fakes.spacetimeCalls).toContain("close:01bbbbbb-2222-7000-8000-000000000002");
		expect(report.closed).toBe(1);
	});

	test("resync retries reuse the episode dedupe key when the state save fails", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		const mirror = makeMirror(dir, fakes);
		await mirror.cycle([SESSION_A]);
		fakes.setFailRegister(true);
		await mirror.cycle([SESSION_A]);
		fakes.setFailRegister(false);
		// Block saveState: its tmp path is occupied by a directory.
		mkdirSync(join(dir, "_mirror.json.tmp"));
		const failed = await mirror.cycle([SESSION_A]);
		expect(failed.mirrorOk).toBe(false);
		rmSync(join(dir, "_mirror.json.tmp"), { recursive: true });
		const recovered = await mirror.cycle([SESSION_A]);
		expect(recovered.resynced).toBe(true);
		const resyncs = fakes.events.filter((e) => e.subject === "continuum.presence.mirror.resync");
		expect(resyncs).toHaveLength(2);
		expect(resyncs[0]?.dedupeKey).toBe(resyncs[1]?.dedupeKey);
	});

	test("null PUBACK on OPEN and CLOSE fails the cycle and retries under the same dedupe key", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		const mirror = makeMirror(dir, fakes);
		fakes.setFailEvents(true);
		const failedOpen = await mirror.cycle([SESSION_A]);
		expect(failedOpen.mirrorOk).toBe(false);
		fakes.setFailEvents(false);
		const recovered = await mirror.cycle([SESSION_A]);
		expect(recovered.mirrorOk).toBe(true);
		await mirror.cycle([SESSION_A]);
		await mirror.cycle([]);
		fakes.setFailEvents(true);
		const failedClose = await mirror.cycle([]);
		expect(failedClose.mirrorOk).toBe(false);
		fakes.setFailEvents(false);
		const retriedClose = await mirror.cycle([]);
		expect(retriedClose.mirrorOk).toBe(true);
		const opens = fakes.events.filter((e) => e.subject === "continuum.presence.session.open");
		expect(opens).toHaveLength(2);
		expect(opens[0]?.dedupeKey).toBe(opens[1]?.dedupeKey);
		const closes = fakes.events.filter((e) => e.subject === "continuum.presence.session.close");
		expect(closes).toHaveLength(2);
		expect(closes[0]?.dedupeKey).toBe(closes[1]?.dedupeKey);
	});

	test("reopen after close gets a fresh OPEN dedupe key", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		const mirror = makeMirror(dir, fakes);
		await mirror.cycle([SESSION_A]);
		await mirror.cycle([SESSION_A]);
		await mirror.cycle([]);
		await mirror.cycle([]);
		await mirror.cycle([SESSION_A]);
		const opens = fakes.events.filter((e) => e.subject === "continuum.presence.session.open");
		expect(opens).toHaveLength(2);
		expect(opens[1]?.dedupeKey).not.toBe(opens[0]?.dedupeKey);
	});

	test("unsafe session_id from DB rows never traverses the state dir or reflects planted stamps", async () => {
		const outer = mkdtempSync(join(tmpdir(), "presence-outer-"));
		const dir = join(outer, "state");
		mkdirSync(dir);
		writeFileSync(
			join(outer, "outside-evil.json"),
			JSON.stringify({ session_id: "outside-evil", principal: "omp", surface: "omp", first_seen: "PLANTED", last_seen: "PLANTED", source: "/x" }),
		);
		const fakes = fakePorts();
		fakes.seedRows([{ session_id: "../outside-evil", state: "open" }]);
		const mirror = makeMirror(dir, fakes);
		await mirror.cycle([]);
		const close = fakes.events.find((e) => e.subject === "continuum.presence.session.close");
		// F-11: the core quarantines an unsafe DB-row id itself — no
		// CLOSE event is emitted for it (so no planted stamp can be
		// reflected), it is never passed to close, and it cannot wedge
		// the reconcile ahead of legitimate rows.
		expect(close).toBeUndefined();
		expect(fakes.spacetimeCalls).not.toContain("close:../outside-evil");
		const state = JSON.parse(readFileSync(join(dir, "_mirror.json"), "utf8")) as { quarantined?: string[] };
		expect(state.quarantined).toEqual(["../outside-evil"]);
		// Write path: an unsafe live id fails closed into the outage path.
		const unsafe = await mirror.cycle([{ ...SESSION_A, session_id: "../outside-evil" }]);
		expect(unsafe.mirrorOk).toBe(false);
	});

	test("record-less stale row close stamp is stable across a failed close retry", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		fakes.seedRows([{ session_id: "w3-proof-session", state: "open" }]);
		const mirror = makeMirror(dir, fakes);
		fakes.setFailClose(true);
		const failed = await mirror.cycle([]);
		expect(failed.mirrorOk).toBe(false);
		fakes.setFailClose(false);
		const retried = await mirror.cycle([]);
		expect(retried.mirrorOk).toBe(true);
		const closes = fakes.events.filter((e) => e.subject === "continuum.presence.session.close");
		expect(closes.length).toBeGreaterThanOrEqual(2);
		expect(closes[0]?.dedupeKey).toBe(closes[1]?.dedupeKey);
	});

	test("revival after acked CLOSE but failed DB close re-emits OPEN with a fresh dedupe key", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		const mirror = makeMirror(dir, fakes);
		await mirror.cycle([SESSION_A]);
		await mirror.cycle([SESSION_A]);
		await mirror.cycle([]);
		fakes.setFailClose(true);
		const failed = await mirror.cycle([]);
		expect(failed.mirrorOk).toBe(false);
		fakes.setFailClose(false);
		const revived = await mirror.cycle([SESSION_A]);
		expect(revived.mirrorOk).toBe(true);
		expect(revived.resynced).toBe(true);
		const opens = fakes.events.filter((e) => e.subject === "continuum.presence.session.open");
		expect(opens).toHaveLength(2);
		expect(opens[1]?.dedupeKey).not.toBe(opens[0]?.dedupeKey);
	});

	test("acked CLOSE stamp is reused when the DB close retries without revival", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		const mirror = makeMirror(dir, fakes);
		await mirror.cycle([SESSION_A]);
		await mirror.cycle([SESSION_A]);
		await mirror.cycle([]);
		fakes.setFailClose(true);
		const failed = await mirror.cycle([]);
		expect(failed.mirrorOk).toBe(false);
		fakes.setFailClose(false);
		const retried = await mirror.cycle([]);
		expect(retried.mirrorOk).toBe(true);
		expect(retried.closed).toBe(1);
		const closes = fakes.events.filter((e) => e.subject === "continuum.presence.session.close");
		expect(closes).toHaveLength(2);
		expect(closes[1]?.dedupeKey).toBe(closes[0]?.dedupeKey);
	});

	test("readFileRecord rejects corrupt, mismatched, and non-string records as absent", () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		writeFileSync(join(dir, `${SESSION_A.session_id}.json`), "{}");
		expect(readFileRecord(dir, SESSION_A.session_id)).toBeNull();
		writeFileSync(
			join(dir, `${SESSION_A.session_id}.json`),
			JSON.stringify({ session_id: "other-session-1", principal: "omp", surface: "omp", first_seen: "t", last_seen: "t", source: "/x" }),
		);
		expect(readFileRecord(dir, SESSION_A.session_id)).toBeNull();
		writeFileSync(
			join(dir, `${SESSION_A.session_id}.json`),
			JSON.stringify({ session_id: SESSION_A.session_id, principal: "omp", surface: "omp", first_seen: 42, last_seen: "t", source: "/x" }),
		);
		expect(readFileRecord(dir, SESSION_A.session_id)).toBeNull();
		expect(listFileRecords(dir)).toEqual([]);
	});

	test("file records and mirror state are written 0o600", async () => {
		const dir = mkdtempSync(join(tmpdir(), "presence-state-"));
		const fakes = fakePorts();
		const mirror = makeMirror(dir, fakes);
		await mirror.cycle([SESSION_A]);
		expect(statSync(join(dir, `${SESSION_A.session_id}.json`)).mode & 0o777).toBe(0o600);
		expect(statSync(join(dir, "_mirror.json")).mode & 0o777).toBe(0o600);
	});
});
