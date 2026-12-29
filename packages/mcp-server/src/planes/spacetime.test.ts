import { describe, expect, test } from "bun:test";
import type { PlaneCallSample } from "@substrate/observability";
import { PlaneConfigError } from "./plane-kit.ts";
import { loadSpacetimeSettings, SPACETIME_MAX_PENDING, SPACETIME_TEXT_MAX, SpacetimePlane, type SpacetimeSettings } from "./spacetime.ts";

const SECRET = "ghp_abcdefghijklmnopqrstuvwxyz0123456789ABCD";
const settings = (mode: "shadow" | "on" = "on"): SpacetimeSettings => ({ mode, database: "substrate-live-board", token: "test-token" });

interface Call {
	url: string;
	authorization: string | null;
	body: string;
}

function fakeService(answer: () => Promise<Response> = async () => new Response(null, { status: 200 })) {
	const calls: Call[] = [];
	return {
		calls,
		fetch: (url: string, init: RequestInit): Promise<Response> => {
			calls.push({ url, authorization: new Headers(init.headers).get("authorization"), body: String(init.body) });
			return answer();
		},
	};
}

function writeAll(plane: SpacetimePlane): void {
	plane.publishPresence({ surface: "omp", sessionId: "s1", repo: "owner/name", files: ["a.ts"], intent: "refactor", ttlS: 900 });
	plane.openHuddle({ graphId: "g1", huddleId: "h1", openedBy: "omp", participants: ["omp", "muse"], question: "which?", ttlS: 60 });
	plane.post({ graphId: "g1", huddleId: "h1", sender: "muse", recipient: "room", body: "this one" });
	plane.closeHuddle({ graphId: "g1", huddleId: "h1", closedBy: "omp", summary: "done" });
	plane.clearPresence({ surface: "omp", sessionId: "s1" });
}

describe("settings", () => {
	test("unset and off build nothing, whatever else is set", () => {
		for (const SUBSTRATE_SPACETIME of [undefined, "", " OFF "]) expect(loadSpacetimeSettings({ SUBSTRATE_SPACETIME, SUBSTRATE_SPACETIME_DB: "x", SUBSTRATE_SPACETIME_TOKEN: "y" })).toBeNull();
	});

	test("a live mode needs a plain database name and a token; other values are refused", () => {
		const env = { SUBSTRATE_SPACETIME: "Shadow", SUBSTRATE_SPACETIME_DB: "board", SUBSTRATE_SPACETIME_TOKEN: "t" };
		expect(loadSpacetimeSettings(env)).toEqual({ mode: "shadow", database: "board", token: "t" });
		for (const bad of [{ SUBSTRATE_SPACETIME: "enforce" }, { SUBSTRATE_SPACETIME_DB: "" }, { SUBSTRATE_SPACETIME_DB: "a/../b" }, { SUBSTRATE_SPACETIME_TOKEN: " " }]) {
			expect(() => loadSpacetimeSettings({ ...env, ...bad })).toThrow(PlaneConfigError);
		}
	});
});

describe("mirror", () => {
	test("off makes no calls", async () => {
		const service = fakeService();
		const plane = new SpacetimePlane({ settings: null, fetch: service.fetch });
		writeAll(plane);
		await plane.drain();
		await plane.probe();
		expect(service.calls).toEqual([]);
	});

	for (const mode of ["shadow", "on"] as const) {
		test(`${mode} calls each reducer in order with the token`, async () => {
			const service = fakeService();
			const plane = new SpacetimePlane({ settings: settings(mode), fetch: service.fetch });
			writeAll(plane);
			await plane.drain();
			const base = "https://maincloud.spacetimedb.com/v1/database/substrate-live-board/call/";
			expect(service.calls.map((call) => call.url)).toEqual(["presence_publish", "huddle_open", "huddle_post", "huddle_close", "presence_clear"].map((name) => base + name));
			expect(service.calls.every((call) => call.authorization === "Bearer test-token")).toBe(true);
			expect(service.calls.map((call) => JSON.parse(call.body))).toEqual([
				["omp", "s1", "owner/name", ["a.ts"], "refactor", 900],
				["g1", "h1", "omp", ["omp", "muse"], "which?", 60],
				["g1", "h1", "muse", "room", "this one"],
				["g1", "h1", "omp", "done"],
				["omp", "s1"],
			]);
		});
	}

	test("only the named fields leave, redacted and capped", async () => {
		const service = fakeService();
		const plane = new SpacetimePlane({ settings: settings(), fetch: service.fetch });
		const dirty = `token ${SECRET}`;
		const extra = { private: "never-sent" };
		plane.publishPresence({ ...extra, surface: "omp", sessionId: "s1", repo: "owner/name", files: [dirty], intent: dirty, ttlS: 30 });
		plane.openHuddle({ ...extra, graphId: "g1", huddleId: "h1", openedBy: "omp", participants: [], question: dirty, ttlS: 60 });
		plane.post({ ...extra, graphId: "g1", huddleId: "", sender: "omp", recipient: "room", body: "x".repeat(SPACETIME_TEXT_MAX + 1) });
		plane.post({ ...extra, graphId: "g1", huddleId: "", sender: "omp", recipient: "room", body: dirty });
		plane.closeHuddle({ ...extra, graphId: "g1", huddleId: "h1", closedBy: "omp", summary: dirty });
		await plane.drain();
		const sent = service.calls.map((call) => call.body).join("\n");
		expect(service.calls).toHaveLength(5);
		expect(sent).not.toContain(SECRET);
		expect(sent).not.toContain("never-sent");
		expect(JSON.parse(service.calls[2]?.body ?? "[]")[4]).toHaveLength(SPACETIME_TEXT_MAX);
	});

	test("failures and hangs never reach the caller, open the breaker and are observed", async () => {
		const samples: PlaneCallSample[] = [];
		let call = 0;
		const service = fakeService(async () => {
			call += 1;
			if (call === 1) throw new Error("network down");
			if (call === 2) return new Promise<Response>(() => {});
			return new Response("no", { status: 500 });
		});
		const plane = new SpacetimePlane({ settings: settings(), fetch: service.fetch, deadlineMs: 20, observe: (sample) => samples.push(sample) });
		for (let i = 0; i < 6; i += 1) expect(() => plane.clearPresence({ surface: "omp", sessionId: "s1" })).not.toThrow();
		await plane.drain();
		expect(samples.map((sample) => sample.outcome)).toEqual(["error", "timeout", "error", "error", "error", "open"]);
		expect(service.calls).toHaveLength(5);
		expect(plane.snapshot()).toMatchObject({ breaker: "open", failed: 6, succeeded: 0 });
	});

	test("a stalled service drops writes past the queue bound", async () => {
		const gate = Promise.withResolvers<Response>();
		const service = fakeService(() => gate.promise);
		const plane = new SpacetimePlane({ settings: settings(), fetch: service.fetch, deadlineMs: 5_000 });
		for (let i = 0; i < SPACETIME_MAX_PENDING + 3; i += 1) plane.clearPresence({ surface: "omp", sessionId: "s1" });
		expect(plane.dropped).toBe(3);
		gate.resolve(new Response(null, { status: 200 }));
		await plane.drain();
		expect(service.calls).toHaveLength(SPACETIME_MAX_PENDING);
	});
});

describe("stale mirror (CDP-163-04)", () => {
	test("a lost write marks the mirror stale from the first loss until a write lands", async () => {
		let up = false;
		const service = fakeService(async () => new Response(null, { status: up ? 200 : 503 }));
		const plane = new SpacetimePlane({ settings: settings(), fetch: service.fetch });
		expect(plane.snapshot().staleSince).toBeUndefined();
		plane.holdHuddle({ graphId: "g1", huddleId: "h1" });
		await plane.drain();
		const since = plane.snapshot().staleSince;
		expect(since).toBeString();
		plane.clearPresence({ surface: "omp", sessionId: "s1" });
		await plane.drain();
		expect(plane.snapshot().staleSince).toBe(since);
		up = true;
		plane.clearPresence({ surface: "omp", sessionId: "s1" });
		await plane.drain();
		expect(plane.snapshot().staleSince).toBeUndefined();
		expect(service.calls[0]?.url.endsWith("/call/huddle_hold")).toBe(true);
		expect(JSON.parse(service.calls[0]?.body ?? "[]")).toEqual(["g1", "h1"]);
	});
});

describe("review regressions", () => {
	test("the probe calls the writer-only reducer, so a refused token reads as down", async () => {
		const service = fakeService(async () => new Response(null, { status: 403 }));
		const plane = new SpacetimePlane({ settings: settings(), fetch: service.fetch });
		expect(await plane.probe()).toMatchObject({ ok: false });
		expect(service.calls.map((call) => [call.url, call.body])).toEqual([["https://maincloud.spacetimedb.com/v1/database/substrate-live-board/call/ping", "[]"]]);
	});

	test("every string argument is redacted and capped, not only the free text", async () => {
		const service = fakeService();
		const plane = new SpacetimePlane({ settings: settings(), fetch: service.fetch });
		plane.publishPresence({ surface: SECRET, sessionId: "s1", repo: SECRET, files: [], intent: "", ttlS: 30 });
		plane.openHuddle({ graphId: SECRET, huddleId: SECRET, openedBy: SECRET, participants: [SECRET], question: "q", ttlS: 60 });
		plane.post({ graphId: "g1", huddleId: "", sender: SECRET, recipient: SECRET, body: "b" });
		plane.closeHuddle({ graphId: "g1", huddleId: "h1", closedBy: SECRET, summary: "s" });
		plane.post({ graphId: "g1", huddleId: "", sender: "x".repeat(SPACETIME_TEXT_MAX + 1), recipient: "room", body: "b" });
		await plane.drain();
		expect(service.calls).toHaveLength(5);
		expect(service.calls.map((call) => call.body).join("\n")).not.toContain(SECRET);
		expect(JSON.parse(service.calls[4]?.body ?? "[]")[2]).toHaveLength(SPACETIME_TEXT_MAX);
	});

	test("a body that fails to cancel changes neither a landed write nor a refused one", async () => {
		const samples: PlaneCallSample[] = [];
		let status = 200;
		const service = fakeService(async () => {
			const body = new ReadableStream({
				cancel() {
					throw new Error("stream reset");
				},
			});
			return new Response(body, { status });
		});
		const plane = new SpacetimePlane({ settings: settings(), fetch: service.fetch, observe: (sample) => samples.push(sample) });
		plane.clearPresence({ surface: "omp", sessionId: "s1" });
		await plane.drain();
		status = 500;
		plane.clearPresence({ surface: "omp", sessionId: "s1" });
		await plane.drain();
		expect(samples.map((sample) => sample.outcome)).toEqual(["ok", "error"]);
	});

	test("a throwing observer never reaches the caller when a write is dropped", async () => {
		const gate = Promise.withResolvers<Response>();
		const service = fakeService(() => gate.promise);
		const observe = (): void => {
			throw new Error("observer down");
		};
		const plane = new SpacetimePlane({ settings: settings(), fetch: service.fetch, deadlineMs: 5_000, observe });
		for (let i = 0; i < SPACETIME_MAX_PENDING; i += 1) plane.clearPresence({ surface: "omp", sessionId: "s1" });
		expect(() => plane.clearPresence({ surface: "omp", sessionId: "s1" })).not.toThrow();
		expect(plane.dropped).toBe(1);
		gate.resolve(new Response(null, { status: 200 }));
		await plane.drain();
	});

	test("close sends nothing new, and abandons what is still queued at its deadline", async () => {
		const gate = Promise.withResolvers<Response>();
		const service = fakeService(() => gate.promise);
		const plane = new SpacetimePlane({ settings: settings(), fetch: service.fetch, deadlineMs: 20 });
		plane.clearPresence({ surface: "omp", sessionId: "s1" });
		plane.clearPresence({ surface: "omp", sessionId: "s2" });
		await plane.close();
		plane.clearPresence({ surface: "omp", sessionId: "s3" });
		gate.resolve(new Response(null, { status: 200 }));
		await plane.drain();
		expect(service.calls).toHaveLength(1);
	});
});
