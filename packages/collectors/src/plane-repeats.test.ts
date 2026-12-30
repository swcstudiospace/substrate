/** Collectors pass every few seconds: what an unchanged pass may cost the server, against a plane that counts calls. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "bun:test";
import { attestHooks, FormatDrift, mirrorCheckpoint, type Plane, type Rec, type Reply, reportBrief, reportSessions, restoreCheckpoint, serveRescans, SourceLease, submitManifest, syncIdentities } from "./plane.ts";

/** herdr and grok pass at this cadence. */
const PASS_MS = 5000;
const PASSES_AN_HOUR = 720;

const record = (key: string, state: string, data: Record<string, unknown> = {}): Rec => ({ key, state, data });
const taken = (made: Rec): Reply => ({ ok: true, record: made, replayed: false });
const REFUSED: Reply = { ok: false, code: "dataplane.refused", error: "no" };

/** A server that takes every call but the creates, acts and lists a test says otherwise about. */
function fakePlane() {
	const calls = new Map<string, number>();
	const refused = new Set<string>();
	const mappings: Rec[] = [];
	const rescans: Rec[] = [];
	const count = (name: string): void => void calls.set(name, (calls.get(name) ?? 0) + 1);
	const plane: Plane = {
		surface: "omp",
		create: async (feature, input) => {
			count(`create ${feature}`);
			const name = String(input["sessionId"] ?? input["rawName"] ?? input["hook"] ?? input["repo"] ?? feature);
			return refused.has(name) ? REFUSED : taken(record(name, "free", { fence: 1 }));
		},
		act: async (feature, key, action) => {
			count(`${action} ${feature}`);
			return refused.has(`${action} ${key}`) ? REFUSED : taken(record(key, "held", { fence: 1 }));
		},
		list: async (feature) => {
			count(`list ${feature}`);
			return feature === "CF-COLLECTORS-14" ? [...mappings] : feature === "CF-COLLECTORS-02" ? [...rescans] : [];
		},
		query: async (feature) => {
			count(`query ${feature}`);
			return [];
		},
		report: async (action) => {
			count(action);
			return true;
		},
	};
	/** The calls made since the last look. */
	const since = (): Record<string, number> => {
		const made = Object.fromEntries(calls);
		calls.clear();
		return made;
	};
	return { plane, refused, mappings, rescans, since };
}

test("An hour of unchanged passes costs a bounded number of calls, refused creates included, and a change is sent on the next pass.", async () => {
	const server = fakePlane();
	const { plane, since } = server;
	// A session and an agent name the server will not take.
	server.refused.add("herdr:old").add("qwen");
	const lease = new SourceLease(plane, "h1", "herdr", "sock");
	const drift = new FormatDrift("herdr");
	const registered = new Set<string>();
	const sessions = ["herdr:new", "herdr:old"];
	const positions: Record<string, string> = { "p1|t1": "1" };
	const unmapped = new Map([["qwen", 1]]);
	let now = 0;
	const pass = async (): Promise<Map<string, string> | null> => {
		now += PASS_MS;
		await lease.tick(now);
		await restoreCheckpoint(plane, lease, now);
		await drift.flush(plane, now);
		await mirrorCheckpoint(plane, lease, positions, now);
		await reportSessions(plane, lease, sessions, registered, now);
		await serveRescans(plane, lease, async () => "missing", now);
		return syncIdentities(plane, "herdr-agent", unmapped, now);
	};

	for (let i = 0; i < PASSES_AN_HOUR; i += 1) await pass();
	expect(since()).toEqual({
		"create CF-COLLECTORS-04": 1,
		"acquire CF-COLLECTORS-04": 1,
		"renew CF-COLLECTORS-04": 179,
		"list CF-COLLECTORS-03": 1,
		"create CF-COLLECTORS-03": 1,
		// One taken; the refused one after waits of 30 s doubling.
		"create CF-COLLECTORS-05": 8,
		"collector.session.snapshot": 3,
		"create CF-COLLECTORS-14": 7,
		"list CF-COLLECTORS-14": 12,
		"query CF-COLLECTORS-15": 12,
		"list CF-COLLECTORS-02": 60,
	});

	// Past every slow resend, so that only the changes below are due.
	await pass();
	since();
	sessions.push("herdr:third");
	positions["p3|t3"] = "3";
	unmapped.set("devin", 1);
	await pass();
	const changed = since();
	expect(changed["create CF-COLLECTORS-05"]).toBe(1);
	expect(changed["collector.session.snapshot"]).toBe(1);
	expect(changed["collector.checkpoint.report"]).toBe(1);
	expect(changed["create CF-COLLECTORS-14"]).toBe(1);
	await pass();
	await pass();
	await pass();
	expect(since()["collector.session.snapshot"]).toBe(2);
});

test("An approved mapping is picked up within five minutes, and the last one is kept in between.", async () => {
	const server = fakePlane();
	expect(await syncIdentities(server.plane, "herdr-agent", new Map(), 0)).toEqual(new Map());
	server.mappings.push(record("k", "approved", { rawName: "kimi", surface: "codex" }));
	expect(await syncIdentities(server.plane, "herdr-agent", new Map(), 299_000)).toEqual(new Map());
	expect(await syncIdentities(server.plane, "herdr-agent", new Map(), 300_000)).toEqual(new Map([["kimi", "codex"]]));
});

test("A standby that is refused the lease asks again once a ttl, not every pass.", async () => {
	const server = fakePlane();
	server.refused.add("acquire CF-COLLECTORS-04");
	const lease = new SourceLease(server.plane, "h1", "grok", "root");
	for (let i = 0; i < 24; i += 1) expect(await lease.tick(i * PASS_MS)).toBe("refused");
	expect(server.since()).toEqual({ "create CF-COLLECTORS-04": 2, "acquire CF-COLLECTORS-04": 2 });
});

test("A rescan the server will not let this collector claim is not claimed again on every look.", async () => {
	const server = fakePlane();
	server.rescans.push(record("r1", "requested", { sourceId: "log", fromOffset: 0, toOffset: 1 }));
	server.refused.add("claim r1");
	const lease = new SourceLease(server.plane, "h1", "grok", "root");
	for (let i = 0; i < 5; i += 1) await serveRescans(server.plane, lease, async () => "missing", i * 60_000);
	// At 0, 60, 120 and 240 s.
	expect(server.since()).toEqual({ "list CF-COLLECTORS-02": 5, "claim CF-COLLECTORS-02": 4 });
});

test("A refused hook attestation, brief or manifest is not created again on the next pass.", async () => {
	const server = fakePlane();
	const { plane, since } = server;
	const dir = mkdtempSync(join(tmpdir(), "plane-repeats-"));
	try {
		const target = join(dir, "redact.ts");
		writeFileSync(target, "one\n");
		server.refused.add("muse-redactor").add("acme/app");
		const brief = (at: number, quality: "live" | "degraded") => ({ host: "h1", repo: "acme/app", etag: null, quality, writtenAt: new Date(at).toISOString(), failure: null });
		const commit = { repo: "acme/app", sha: "a".repeat(40), branch: "main", committedAt: new Date(0).toISOString(), subject: "s", files: [], filesTruncated: false };
		const sent = new Set<string>();
		const pass = async (at: number): Promise<void> => {
			await attestHooks(plane, "h1", [{ hook: "muse-redactor", target }], at);
			await reportBrief(plane, brief(at, "live"));
			await submitManifest(plane, [commit], sent);
		};
		for (let i = 0; i < 5; i += 1) await pass(i * 1000);
		expect(since()).toEqual({ "create CF-COLLECTORS-16": 1, "create CF-COLLECTORS-17": 1, "create CF-COLLECTORS-07": 1 });

		writeFileSync(target, "two\n");
		await attestHooks(plane, "h1", [{ hook: "muse-redactor", target }], 5000);
		await reportBrief(plane, brief(5000, "degraded"));
		expect(since()).toEqual({ "create CF-COLLECTORS-16": 1, "create CF-COLLECTORS-17": 1 });
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
});
