import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	discoverLiveSessions,
	listFileRecords,
	parseSessionRows,
	PresenceMirror,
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
	let rows: Array<{ session_id: string; state: string }> = [];
	const spacetime: SpacetimePort = {
		async register(id) {
			if (failRegister) throw new Error("dead endpoint");
			spacetimeCalls.push(`register:${id}`);
			rows = [...rows.filter((r) => r.session_id !== id), { session_id: id, state: "open" }];
		},
		async close(id) {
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
			return { stream: "CONTINUUM_MACHINES", seq: events.length };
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
	test("finds sessions named on a live process cmdline", () => {
		const root = mkdtempSync(join(tmpdir(), "presence-proc-"));
		const pidDir = join(root, "4242");
		mkdirSync(pidDir, { recursive: true });
		writeFileSync(join(pidDir, "cmdline"), `omp\0--resume=${SESSION_A.source}\0`);
		mkdirSync(join(pidDir, "fd"));
		const found = discoverLiveSessions(root);
		expect(found).toEqual([SESSION_A]);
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
});
