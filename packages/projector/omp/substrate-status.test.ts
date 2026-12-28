import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import substrateStatus, {
	applySnapshot,
	busStatus,
	coverageRows,
	createState,
	diffTotals,
	formatSummary,
	knownClients,
	type OmpContext,
	type OmpPi,
	parseHealthz,
	parseMetrics,
	PROBE_TIMEOUT_MS,
	probe,
	readTokenNames,
	refresh,
	resolveToken,
	safeText,
	shouldPoll,
	SUBSTRATE_STATUS_CHANNEL,
	SUBSTRATE_STATUS_REQUEST,
	surfaceTotals,
	type FetchLike,
	type ProbeDeps,
	type Snapshot,
	type State,
	type SubstrateBusStatus,
} from "./substrate-status.ts";

const TOKEN = "TEST-TOKEN-VALUE";
const STARTED = "2026-10-13T21:32:58.788Z";
const LATER = "2026-10-14T08:00:00.000Z";
/** Real timers on purpose, the rare exception to deterministic time control: these cases check the 3000 ms client timeout against the platform clock, the behaviour the spec names. */
const SLOW_TEST_MS = 10_000;

/** Synthetic GET /metrics body, field names as the real payload uses them. */
function metricsFixture(startedAt: string, omp: { req: number; emit: number; tool: number }) {
	return {
		startedAt,
		metrics: [
			{
				kind: "counter",
				name: "substrate.request.total",
				points: [
					{ attributes: { surface: "omp", route: "/brief", status: "2xx" }, value: omp.req },
					{ attributes: { surface: "omp", route: "/healthz", status: "2xx" }, value: 999 },
					{ attributes: { surface: "grok-bot", route: "/brief", status: "2xx" }, value: 7 },
				],
			},
			{
				kind: "counter",
				name: "substrate.emit.total",
				points: [{ attributes: { surface: "omp", kind: "note", outcome: "stored" }, value: omp.emit }],
			},
			{
				kind: "counter",
				name: "substrate.tool.calls",
				points: [{ attributes: { surface: "omp", tool: "brief", decision: "allowed" }, value: omp.tool }],
			},
			{
				kind: "histogram",
				name: "substrate.request.duration",
				points: [
					{ attributes: { surface: "omp", route: "/brief", status: "2xx" }, count: omp.req, sum: 500, min: 1, max: 9, bucketCounts: [0, 1] },
					{ attributes: { surface: "omp", route: "/metrics", status: "2xx" }, count: 50, sum: 900, min: 1, max: 9, bucketCounts: [] },
				],
			},
			{
				kind: "histogram",
				name: "substrate.brief.duration",
				points: [{ attributes: { surface: "omp", outcome: "ok" }, count: omp.req, sum: 300, min: 1, max: 9, bucketCounts: [] }],
			},
		],
	};
}

/** Synthetic GET /healthz body with planes, cache and capacity.ledger.tables. */
function healthFixture(lightragOk = true) {
	return {
		index: true,
		greptime: true,
		planes: {
			greptime: { ok: true, breaker: { plane: "greptime", state: "closed", failures: 0, openedAt: null, lastErrorAt: null, lastError: null }, lastErrorAt: null },
			index: { ok: true, breaker: { state: "closed" } },
			lightrag: { ok: lightragOk, breaker: { state: lightragOk ? "closed" : "open" } },
		},
		cache: { enabled: true, connected: true, mode: "on", hits: 74, misses: 471, bypasses: 0, errors: 0, cooldownUntil: null },
		capacity: {
			index: null,
			ledger: {
				bytes: 2966041,
				rows: 27914,
				tables: [
					{ name: "agent_events", rows: 15466 },
					{ name: "anchors", rows: 0 },
				],
			},
		},
	};
}

function snapshot(at: number, startedAt: string, omp: { req: number; emit: number; tool: number }, lightragOk = true): Snapshot {
	const metrics = parseMetrics(metricsFixture(startedAt, omp));
	const health = parseHealthz(healthFixture(lightragOk));
	if (!metrics || !health) throw new Error("fixture did not parse");
	return { at, metrics, health };
}

/** A snapshot whose request counter is given per surface, for coverage and change tests. */
function countsBySurface(at: number, counts: Record<string, number>): Snapshot {
	const metrics = parseMetrics({
		startedAt: STARTED,
		metrics: [
			{
				kind: "counter",
				name: "substrate.request.total",
				points: Object.entries(counts).map(([surface, value]) => ({ attributes: { surface, route: "/brief", status: "2xx" }, value })),
			},
		],
	});
	const health = parseHealthz(healthFixture());
	if (!metrics || !health) throw new Error("fixture did not parse");
	return { at, metrics, health };
}

/** A fake fetch that answers /metrics and /healthz from the fixtures and records each Authorization header. */
function fakeFetch(seen: Array<string | undefined>, metrics = metricsFixture(STARTED, { req: 10, emit: 4, tool: 3 })): FetchLike {
	return async (url, init) => {
		const headers = init.headers as Record<string, string>;
		seen.push(headers.authorization);
		const body = url.endsWith("/metrics") ? metrics : healthFixture();
		return new Response(JSON.stringify(body), { status: 200 });
	};
}

/** Delays every answer by `delayMs` before handing the request to `inner`. */
function delayed(inner: FetchLike, delayMs: number): FetchLike {
	return async (url, init) => {
		await new Promise<void>((resolve) => setTimeout(resolve, delayMs));
		return inner(url, init);
	};
}

const refusedFetch: FetchLike = async () => {
	throw new TypeError("connection refused");
};

const denyFetch: FetchLike = async () => new Response("", { status: 401 });

describe("parsing", () => {
	test("surface totals sum per surface and skip monitoring routes", () => {
		const parsed = parseMetrics(metricsFixture(STARTED, { req: 10, emit: 4, tool: 3 }));
		if (!parsed) throw new Error("metrics fixture did not parse");
		const omp = surfaceTotals(parsed, "omp");
		expect(omp.req).toBe(10);
		expect(omp.emit).toBe(4);
		expect(omp.tool).toBe(3);
		expect(omp.requestDuration).toEqual({ count: 10, sum: 500 });
		expect(omp.briefDuration).toEqual({ count: 10, sum: 300 });
		expect(surfaceTotals(parsed, "grok-bot").req).toBe(7);
		expect(surfaceTotals(parsed, "absent").req).toBe(0);
	});

	test("parseMetrics rejects a body without startedAt", () => {
		expect(parseMetrics({ metrics: [] })).toBeNull();
	});

	test("parseHealthz reads planes, breaker state, cache and the anchors row", () => {
		const health = parseHealthz(healthFixture(false));
		expect(health).not.toBeNull();
		expect(health?.planes).toEqual([
			{ name: "greptime", state: "up", breaker: "closed" },
			{ name: "index", state: "up", breaker: "closed" },
			{ name: "lightrag", state: "down", breaker: "open" },
		]);
		expect(health?.cacheHits).toBe(74);
		expect(health?.cacheMisses).toBe(471);
		expect(health?.ledgerRows).toBe(27914);
		expect(health?.anchorRows).toBe(0);
		expect(parseHealthz({})).toBeNull();
	});
});

describe("diff and restart", () => {
	test("diffTotals gives the per-field difference", () => {
		expect(diffTotals({ req: 10, emit: 4, tool: 3 }, { req: 15, emit: 4, tool: 5 })).toEqual({ req: 5, emit: 0, tool: 2 });
	});

	test("diffTotals never returns a negative delta", () => {
		expect(diffTotals({ req: 100, emit: 0, tool: 0 }, { req: 5, emit: 0, tool: 0 }).req).toBe(0);
	});

	test("a changed startedAt resets the baseline: the restart itself is not activity", () => {
		const state = createState("session-1");
		applySnapshot(state, snapshot(1_000, STARTED, { req: 3, emit: 0, tool: 0 }), 1_000);
		applySnapshot(state, snapshot(2_000, LATER, { req: 50, emit: 0, tool: 0 }), 2_000);
		expect(state.last?.metrics.startedAt).toBe(LATER);
		expect(busStatus(state, 2_000).usage).toBe("NOT_OBSERVED_IN_WINDOW");
		applySnapshot(state, snapshot(3_000, LATER, { req: 52, emit: 0, tool: 0 }), 3_000);
		expect(busStatus(state, 3_000).usage).toBe("IN_USE");
	});
});

describe("usage, coverage and /substrate", () => {
	test("the summary states the usage definition on screen", () => {
		const state = createState("session-1");
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		const text = formatSummary(state, 1_000).join("\n");
		expect(text).toContain("IN_USE");
		expect(text).toContain("NOT_OBSERVED_IN_WINDOW");
		expect(text).toContain("last 5 min");
	});

	test("a known client with no counters is NOT_INSTRUMENTED; one with counters is not", () => {
		const state = createState("session-1");
		state.tokenNames = ["omp", "grok-bot", "codex"];
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		const coverage = Object.fromEntries(coverageRows(state, 1_000).map((row) => [row.name, row.coverage]));
		expect(coverage.codex).toBe("NOT_INSTRUMENTED");
		expect(coverage["grok-bot"]).not.toBe("NOT_INSTRUMENTED");
		expect(coverage.omp).not.toBe("NOT_INSTRUMENTED");
	});

	test("a client with a change in the window is OBSERVED, and NO_ACTIVITY_IN_WINDOW after five minutes", () => {
		const state = createState("session-1");
		state.tokenNames = ["omp", "grok-bot"];
		applySnapshot(state, countsBySurface(1_000, { omp: 10, "grok-bot": 7 }), 1_000);
		applySnapshot(state, countsBySurface(2_000, { omp: 10, "grok-bot": 9 }), 2_000);
		const grokAt = (now: number) => coverageRows(state, now).find((row) => row.name === "grok-bot")?.coverage;
		expect(grokAt(2_500)).toBe("OBSERVED");
		expect(grokAt(2_000 + 5 * 60_000)).toBe("NO_ACTIVITY_IN_WINDOW");
	});

	test("a counted surface outside the known list is flagged, not dropped", () => {
		const state = createState("session-1");
		state.tokenNames = ["omp"];
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		const flagged = coverageRows(state, 1_000).find((row) => row.name === "grok-bot");
		expect(flagged?.coverage).toBe("UNREGISTERED_CLIENT");
	});

	test("partial coverage names the NOT_INSTRUMENTED clients", () => {
		const state = createState("session-1");
		state.tokenNames = ["omp", "codex"];
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		const text = formatSummary(state, 1_000).join("\n");
		expect(text).toContain("NOT_INSTRUMENTED: codex");
		expect(text).toContain("covers observed clients only");
	});

	test("control characters in a surface name are not printed", () => {
		const state = createState("session-1");
		state.tokenNames = ["omp"];
		applySnapshot(state, countsBySurface(1_000, { omp: 10, "ev\u001b[2Jil": 3 }), 1_000);
		const text = formatSummary(state, 1_000).join("\n");
		expect(text).not.toContain("\u001b");
		expect(text).toContain("unregistered");
	});

	test("a credential-like value in a health record never reaches the summary or the bar status", () => {
		const state = createState("session-1");
		const raw = healthFixture();
		const health = parseHealthz({
			...raw,
			token: "CANARY-TOKEN-VALUE",
			planes: { ...raw.planes, lightrag: { ok: true, breaker: { state: "closed" }, token: "CANARY-TOKEN-VALUE" } },
		});
		const metrics = parseMetrics(metricsFixture(STARTED, { req: 10, emit: 4, tool: 3 }));
		if (!health || !metrics) throw new Error("fixture did not parse");
		applySnapshot(state, { at: 1_000, metrics, health }, 1_000);
		expect(formatSummary(state, 1_000).join("\n")).not.toContain("CANARY-TOKEN-VALUE");
		expect(JSON.stringify(busStatus(state, 1_000))).not.toContain("CANARY-TOKEN-VALUE");
	});

	test("an error shows last-known counters labelled as such, a retry line, and no usage claim", async () => {
		const state = createState("session-1");
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		await refresh(state, { fetchImpl: refusedFetch, env: {}, readFile: () => null, now: () => 2_000 });
		const text = formatSummary(state, 2_000).join("\n");
		expect(text).toContain("last known");
		expect(text).toContain("retry: run /substrate again");
		expect(text).toContain("omp: UNKNOWN");
	});

	test("an error before any good poll prints no counters", async () => {
		const state = createState("session-1");
		await refresh(state, { fetchImpl: refusedFetch, env: {}, readFile: () => null, now: () => 1_000 });
		const text = formatSummary(state, 1_000).join("\n");
		expect(text).toContain("ERROR");
		expect(text).not.toMatch(/req \d/);
	});

	test("access denied prints no counters", async () => {
		const state = createState("session-1");
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		await refresh(state, { fetchImpl: denyFetch, env: {}, readFile: () => null, now: () => 2_000 });
		const text = formatSummary(state, 2_000).join("\n");
		expect(text).toContain("ACCESS_DENIED");
		expect(text).not.toMatch(/req \d/);
	});

	test("a counted surface outside the known list keeps its counters in the summary", () => {
		const state = createState("session-1");
		state.tokenNames = ["omp"];
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		expect(formatSummary(state, 1_000).join("\n")).toContain("grok-bot req 7, emit 0, tool 0");
	});

	test("after a failed poll, each client's coverage stays as it was at the last good poll", async () => {
		const state = createState("session-1");
		state.tokenNames = ["omp"];
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		applySnapshot(state, snapshot(2_000, STARTED, { req: 12, emit: 4, tool: 3 }), 2_000);
		const later = 2_000 + 10 * 60_000;
		await refresh(state, { fetchImpl: refusedFetch, env: {}, readFile: () => null, now: () => later });
		expect(formatSummary(state, later).join("\n")).toContain("omp: OBSERVED");
	});
});

describe("known clients and terminal text", () => {
	test("token file names are the known list, omp first, and names that are not plain are left out", () => {
		const names = knownClients(["codex", "omp", "bad name!", "grok-bot"], null);
		expect(names).toEqual(["omp", "codex", "grok-bot"]);
	});

	test("an unreadable tokens dir with no server list leaves the known clients unavailable, never 1 of 1", () => {
		const state = createState("session-1");
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		expect(busStatus(state, 1_000).coverage).toBeNull();
		const text = formatSummary(state, 1_000).join("\n");
		expect(text).toContain("known clients unavailable");
		expect(text).not.toContain("known clients observed");
		expect(text).toContain("grok-bot req 7, emit 0, tool 0");
	});

	test("the server list alone gives the known clients on the first poll", () => {
		const clients = ["claude", "codex", "cursor", "grok-bot", "hermes", "muse", "omp", "pi", "prime", "zed"];
		const metrics = parseMetrics({ ...metricsFixture(STARTED, { req: 10, emit: 4, tool: 3 }), clients });
		const health = parseHealthz(healthFixture());
		if (!metrics || !health) throw new Error("fixture did not parse");
		const state = createState("session-1");
		applySnapshot(state, { at: 1_000, metrics, health }, 1_000);
		expect(busStatus(state, 1_000).coverage).toEqual({ observed: 2, known: 10 });
	});

	test("the known clients are the union of the server list and the token names, omp first", () => {
		expect(knownClients(["pi", "codex"], ["grok-bot", "codex", "omp"])).toEqual(["omp", "codex", "grok-bot", "pi"]);
	});

	test("parseMetrics keeps only plain client names, and null when the list is absent", () => {
		const body = metricsFixture(STARTED, { req: 1, emit: 0, tool: 0 });
		expect(parseMetrics({ ...body, clients: ["codex", "bad name!", 7] })?.clients).toEqual(["codex"]);
		expect(parseMetrics(body)?.clients).toBeNull();
	});

	test("safeText drops control and bidi-override characters", () => {
		expect(safeText("a\u001b[31mb\u202ec\u0007")).toBe("a[31mbc");
	});

	test("a folder in the tokens dir is not a client; a symlinked token file is", () => {
		const dir = mkdtempSync(join(tmpdir(), "substrate-tokens-"));
		try {
			writeFileSync(join(dir, "codex"), "token");
			mkdirSync(join(dir, "backup"));
			symlinkSync(join(dir, "codex"), join(dir, "pi"));
			expect(readTokenNames(dir)?.sort()).toEqual(["codex", "pi"]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});

describe("poll throttle", () => {
	test("false at 29 s, true at 31 s", () => {
		expect(shouldPoll(29_000, 0, 30_000)).toBe(false);
		expect(shouldPoll(31_000, 0, 30_000)).toBe(true);
	});

	test("true when no poll has run yet", () => {
		expect(shouldPoll(0, null, 30_000)).toBe(true);
	});
});

describe("probe", () => {
	test("the client timeout is 3000 ms", () => {
		expect(PROBE_TIMEOUT_MS).toBe(3000);
	});

	test("a probe that resolves after 2000 ms still succeeds", async () => {
		const started = Date.now();
		const result = await probe({ fetchImpl: delayed(fakeFetch([]), 2000), env: {}, readFile: () => null, now: () => 7 });
		expect(result.ok).toBe(true);
		expect(Date.now() - started).toBeLessThan(PROBE_TIMEOUT_MS);
	}, SLOW_TEST_MS);

	test("a request that never answers is unreachable with reason timeout after the client timeout", async () => {
		const fetchImpl = (_url: string, init: RequestInit): Promise<Response> =>
			new Promise<Response>((_resolve, reject) => {
				init.signal?.addEventListener("abort", () => reject(new Error("aborted")));
			});
		const started = Date.now();
		const result = await probe({ fetchImpl, env: {}, readFile: () => null, now: () => 5 });
		expect(result).toEqual({ ok: false, reason: "timeout" });
		expect(Date.now() - started).toBeGreaterThanOrEqual(PROBE_TIMEOUT_MS - 50);
	}, SLOW_TEST_MS);

	test("a refused connection is unreachable", async () => {
		expect(await probe({ fetchImpl: refusedFetch, env: {}, readFile: () => null })).toEqual({ ok: false, reason: "unreachable" });
	});

	test("a non-2xx answer other than auth gives http <status>", async () => {
		const fetchImpl = async (): Promise<Response> => new Response("", { status: 503 });
		expect(await probe({ fetchImpl, env: {}, readFile: () => null })).toEqual({ ok: false, reason: "http 503" });
	});

	test("a 401 with no token is auth required", async () => {
		expect(await probe({ fetchImpl: denyFetch, env: {}, readFile: () => null })).toEqual({ ok: false, reason: "auth required" });
	});

	test("a 401 with a token sent is auth failed, and the token never appears in the rendered text", async () => {
		const deps: ProbeDeps = { fetchImpl: denyFetch, env: { SUBSTRATE_TOKEN: TOKEN }, readFile: () => null, now: () => 1 };
		const result = await probe(deps);
		expect(result).toEqual({ ok: false, reason: "auth failed" });

		const state = createState("session-1");
		await refresh(state, deps);
		const summary = formatSummary(state, 2).join("\n");
		expect(summary).toContain("auth failed");
		expect(summary).toContain("hint:");
		for (const output of [JSON.stringify(busStatus(state, 2)), summary, JSON.stringify(result)]) {
			expect(output).not.toContain(TOKEN);
		}
	});

	test("the token travels only as the Authorization header and never appears in output", async () => {
		const seen: Array<string | undefined> = [];
		const deps: ProbeDeps = { fetchImpl: fakeFetch(seen), env: { SUBSTRATE_TOKEN: TOKEN }, readFile: () => null, now: () => 42 };
		const result = await probe(deps);
		expect(result.ok).toBe(true);
		expect(seen).toEqual([`Bearer ${TOKEN}`, `Bearer ${TOKEN}`]);

		const state = createState("session-1");
		if (result.ok) applySnapshot(state, result.snapshot, 42);
		const outputs = [JSON.stringify(busStatus(state, 42)), ...formatSummary(state, 42), JSON.stringify(result)];
		for (const output of outputs) expect(output).not.toContain(TOKEN);
	});

	test("two overlapping refresh calls issue one probe, and both see its result", async () => {
		const seen: Array<string | undefined> = [];
		const state = createState("session-1");
		const deps: ProbeDeps = { fetchImpl: fakeFetch(seen), env: {}, readFile: () => null, now: () => 1_000 };
		const first = refresh(state, deps);
		const second = refresh(state, deps);
		expect(second).toBe(first);
		await Promise.all([first, second]);
		expect(seen).toHaveLength(2); // one /metrics and one /healthz
		expect(state.last).not.toBeNull();
	});

	test("refresh keeps the last good snapshot when a later poll fails", async () => {
		const state: State = createState("session-1");
		await refresh(state, { fetchImpl: fakeFetch([]), env: {}, readFile: () => null, now: () => 1_000 });
		expect(state.last).not.toBeNull();
		await refresh(state, { fetchImpl: refusedFetch, env: {}, readFile: () => null, now: () => 2_000 });
		expect(state.lastProbe).toEqual({ ok: false, reason: "unreachable", at: 2_000 });
		expect(state.last).not.toBeNull();
		expect(formatSummary(state, 2_000).join("\n")).toContain("req 10");
	});
});

describe("token resolution", () => {
	test("SUBSTRATE_TOKEN wins over the token file and the tokens dir", () => {
		const calls: string[] = [];
		const readFile = (path: string): string | null => {
			calls.push(path);
			return "from-file";
		};
		expect(resolveToken({ SUBSTRATE_TOKEN: TOKEN, SUBSTRATE_TOKEN_FILE: "/x/y" }, readFile)).toBe(TOKEN);
		expect(calls).toEqual([]);
	});

	test("SUBSTRATE_TOKEN_FILE is read before the tokens dir", () => {
		expect(resolveToken({ SUBSTRATE_TOKEN_FILE: "/x/y" }, (path) => (path === "/x/y" ? "file-token" : null))).toBe("file-token");
	});

	test("falls back to the omp file in the tokens dir, then null", () => {
		expect(resolveToken({ SUBSTRATE_TOKENS_DIR: "/d" }, (path) => (path === "/d/omp" ? "dir-token" : null))).toBe("dir-token");
		expect(resolveToken({}, () => null)).toBeNull();
	});

	test("with no tokens dir configured, ~/.config/substrate/omp.token is the last resort", () => {
		const own = (path: string): string | null => (path === "/home/u/.config/substrate/omp.token" ? "own-token" : null);
		expect(resolveToken({ HOME: "/home/u" }, own)).toBe("own-token");
		expect(resolveToken({ HOME: "/home/u", SUBSTRATE_TOKENS_DIR: "/d" }, own)).toBeNull();
	});
});

describe("Ultrathink bar status", () => {
	const HHMM = /^\d{2}:\d{2}$/;

	test("before any probe the status is checking, with no counts", () => {
		const status = busStatus(createState("session-1"), 1_000);
		expect(status.state).toBe("checking");
		expect(status.usage).toBe("UNKNOWN");
		expect(status.omp).toBeNull();
		expect(status.coverage).toBeNull();
		expect(status.planes).toBeNull();
		expect(status.updatedAt).toBe("");
		expect(status.reason).toBeNull();
	});

	test("after a good snapshot the status is ok, with omp counts, coverage and planes", () => {
		const state = createState("session-1");
		state.tokenNames = ["omp", "codex"];
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		const status = busStatus(state, 1_000);
		expect(status.state).toBe("ok");
		expect(status.usage).toBe("NOT_OBSERVED_IN_WINDOW");
		expect(status.omp).toEqual({ req: 10, emit: 4, tool: 3 });
		expect(status.coverage).toEqual({ observed: 1, known: 2 });
		expect(status.planes).toEqual({ total: 3, up: 3, down: 0, off: 0, unknown: 0 });
		expect(status.updatedAt).toMatch(HHMM);
		expect(status.reason).toBeNull();
	});

	test("usage is NOT_OBSERVED_IN_WINDOW while omp is unchanged, and IN_USE after an omp change", () => {
		const state = createState("session-1");
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		applySnapshot(state, snapshot(2_000, STARTED, { req: 10, emit: 4, tool: 3 }), 2_000);
		expect(busStatus(state, 2_000).usage).toBe("NOT_OBSERVED_IN_WINDOW");
		applySnapshot(state, snapshot(3_000, STARTED, { req: 12, emit: 9, tool: 3 }), 3_000);
		expect(busStatus(state, 3_500).usage).toBe("IN_USE");
		expect(busStatus(state, 3_000 + 5 * 60_000).usage).toBe("NOT_OBSERVED_IN_WINDOW");
	});

	test("a plane that is down is counted, and usage is still reported", () => {
		const state = createState("session-1");
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }, false), 1_000);
		applySnapshot(state, snapshot(2_000, STARTED, { req: 12, emit: 4, tool: 3 }, false), 2_000);
		const status = busStatus(state, 2_500);
		expect(status.planes).toEqual({ total: 3, up: 2, down: 1, off: 0, unknown: 0 });
		// A bar that reads only v1's planesDown keeps working.
		expect({ v: status.v, planesDown: status.planesDown }).toEqual({ v: 1, planesDown: 1 });
		expect(status.usage).toBe("IN_USE");
	});

	test("a failed probe after a good snapshot is error, with the last good counts and the probe reason", async () => {
		const state = createState("session-1");
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		await refresh(state, { fetchImpl: refusedFetch, env: {}, readFile: () => null, now: () => 2_000 });
		const status = busStatus(state, 2_000);
		expect(status.state).toBe("error");
		expect(status.usage).toBe("UNKNOWN");
		expect(status.omp).toEqual({ req: 10, emit: 4, tool: 3 });
		expect(status.reason).toBe(state.lastProbe?.reason ?? null);
		expect(status.updatedAt).toMatch(HHMM);
	});

	test("a failed poll keeps the coverage of the last good poll, not the current known list", () => {
		const state = createState("session-1");
		state.tokenNames = ["omp", "codex"];
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		const good = busStatus(state, 1_000);
		state.tokenNames = ["omp"];
		state.lastProbe = { ok: false, reason: "timeout", at: 2_000 };
		const status = busStatus(state, 2_000);
		expect(status.state).toBe("error");
		expect(status.reason).toBe("timeout");
		expect(status.coverage).toEqual({ observed: 1, known: 2 });
		expect(status.updatedAt).toBe(good.updatedAt);
	});

	test("a failed probe with no good snapshot is error with no counts", async () => {
		const state = createState("session-1");
		await refresh(state, { fetchImpl: refusedFetch, env: {}, readFile: () => null, now: () => 1_000 });
		expect(busStatus(state, 1_000)).toMatchObject({
			state: "error",
			usage: "UNKNOWN",
			omp: null,
			coverage: null,
			planesDown: null,
			planes: null,
			updatedAt: "",
			reason: "unreachable",
		});
	});

	test("an auth failure is access-denied with no counts", async () => {
		const state = createState("session-1");
		applySnapshot(state, snapshot(1_000, STARTED, { req: 10, emit: 4, tool: 3 }), 1_000);
		await refresh(state, { fetchImpl: denyFetch, env: {}, readFile: () => null, now: () => 2_000 });
		const status = busStatus(state, 2_000);
		expect(status.state).toBe("access-denied");
		expect(status.omp).toBeNull();
		expect(status.coverage).toBeNull();
		expect(status.planes).toBeNull();
		expect(status.reason).toBe("auth required");
	});

	test("a reason longer than 40 characters is cut to 40", () => {
		const state = createState("session-1");
		state.lastProbe = { ok: false, reason: "x".repeat(60), at: 2_000 };
		expect(busStatus(state, 2_000).reason).toBe("x".repeat(40));
	});
});

describe("plane roster", () => {
	/** A state holding one good snapshot whose /healthz body is the fixture plus `extra`. */
	function stateWith(extra: Record<string, unknown>): State {
		const metrics = parseMetrics(metricsFixture(STARTED, { req: 10, emit: 4, tool: 3 }));
		const health = parseHealthz({ ...healthFixture(), ...extra });
		if (!metrics || !health) throw new Error("fixture did not parse");
		const state = createState("session-1");
		applySnapshot(state, { at: 1_000, metrics, health }, 1_000);
		return state;
	}

	test("no plane in the roster or the legacy blocks publishes null planes, not 0/0", () => {
		expect(busStatus(stateWith({ planes: {}, planeRoster: [] }), 1_000).planes).toBeNull();
	});

	test("planeRoster wins over the planes map; invalid entries are skipped", () => {
		const state = stateWith({
			planeRoster: [
				{ name: "greptime", state: "up" },
				{ name: "lightrag", state: "down", breaker: "open" },
				{ name: "nats", state: "off" },
				{ name: "anda", state: "unknown" },
				{ name: "qdrant", state: "sideways" },
				{ state: "up" },
				null,
			],
		});
		expect(busStatus(state, 1_000).planes).toEqual({ total: 4, up: 1, down: 1, off: 1, unknown: 1 });
		expect(formatSummary(state, 1_000)).toContain("planes (1/4 up): greptime up, lightrag down (open), nats off, anda unknown");
	});

	test("without a roster, databend and anda are counted and a never-probed plane is not down", () => {
		const state = stateWith({
			planes: { greptime: { ok: true }, cache: { ok: null }, lightrag: { ok: false, breaker: { state: "open" } } },
			databend: { configured: true, ok: false, version: null, breaker: null, lastErrorAt: null },
			anda: { configured: true, ok: false, version: null, breaker: { state: "closed" }, lastErrorAt: null, lifecycle: "connecting" },
		});
		expect(busStatus(state, 1_000).planes).toEqual({ total: 5, up: 1, down: 1, off: 0, unknown: 3 });
		expect(busStatus(state, 1_000).planesDown).toBe(1);
	});

	test("without a roster, a databend or anda failure is down and an unconfigured one is off", () => {
		const failing = stateWith({
			planes: {},
			databend: { configured: true, ok: true, version: "1.2", breaker: { state: "open" }, lastErrorAt: 5 },
			anda: { configured: true, ok: false, version: null, breaker: null, lastErrorAt: null, lifecycle: "failed" },
		});
		expect(busStatus(failing, 1_000).planes).toEqual({ total: 2, up: 0, down: 2, off: 0, unknown: 0 });
		const unconfigured = stateWith({
			planes: {},
			databend: { configured: false, ok: null, version: null },
			anda: { configured: true, ok: true, version: "0.4" },
		});
		expect(busStatus(unconfigured, 1_000).planes).toEqual({ total: 2, up: 1, down: 0, off: 1, unknown: 0 });
	});
});

describe("Ultrathink bar publisher", () => {
	test("a status request is answered at once with the current status on the status channel", () => {
		const handlers = new Map<string, (data: unknown) => void>();
		const emitted: Array<{ channel: string; data: unknown }> = [];
		const pi: OmpPi = {
			on: () => {},
			registerCommand: () => {},
			events: {
				emit: (channel, data) => {
					emitted.push({ channel, data });
				},
				on: (channel, handler) => {
					handlers.set(channel, handler);
					return () => {
						handlers.delete(channel);
					};
				},
			},
		};
		substrateStatus(pi);
		const request = handlers.get(SUBSTRATE_STATUS_REQUEST);
		if (!request) throw new Error("no subscription to the status request");
		request({});
		expect(emitted).toHaveLength(1);
		expect(emitted[0]?.channel).toBe(SUBSTRATE_STATUS_CHANNEL);
		const published = emitted[0];
		if (!published) throw new Error("no status was published");
		expect((published.data as SubstrateBusStatus).state).toBe("checking");
	});

	test("an automatic poll publishes IN_USE, and the extension sets no footer or widget", async () => {
		let metricsBody: unknown = metricsFixture(STARTED, { req: 10, emit: 4, tool: 3 });
		const server = Bun.serve({
			port: 0,
			fetch(req) {
				const path = new URL(req.url).pathname;
				if (path === "/metrics") return Response.json(metricsBody);
				if (path === "/healthz") return Response.json(healthFixture());
				return new Response("not found", { status: 404 });
			},
		});
		const envKeys = ["SUBSTRATE_URL", "SUBSTRATE_TOKENS_DIR", "SUBSTRATE_TOKEN", "SUBSTRATE_TOKEN_FILE"] as const;
		const savedEnv = envKeys.map((key) => [key, process.env[key]] as const);
		const handlers = new Map<string, (event: unknown, ctx: OmpContext) => unknown>();
		const requestHandlers = new Map<string, (data: unknown) => void>();
		const emitted: Array<{ channel: string; data: unknown }> = [];
		const pi: OmpPi = {
			on: (event, handler) => {
				handlers.set(event, handler);
			},
			registerCommand: () => {},
			events: {
				emit: (channel, data) => {
					emitted.push({ channel, data });
				},
				on: (channel, handler) => {
					requestHandlers.set(channel, handler);
					return () => {
						requestHandlers.delete(channel);
					};
				},
			},
		};
		const statusCalls: unknown[] = [];
		const widgetCalls: unknown[] = [];
		const ui = {
			setStatus: (...args: unknown[]) => {
				statusCalls.push(args);
			},
			setWidget: (...args: unknown[]) => {
				widgetCalls.push(args);
			},
			notify: () => {},
		};
		const ctx: OmpContext = { ui, sessionManager: { getSessionId: () => "publisher-test" } };
		const statuses = (): SubstrateBusStatus[] =>
			emitted.filter((entry) => entry.channel === SUBSTRATE_STATUS_CHANNEL).map((entry) => entry.data as SubstrateBusStatus);
		const until = async (done: () => boolean): Promise<void> => {
			for (let i = 0; i < 200 && !done(); i++) await Bun.sleep(25);
			if (!done()) throw new Error("no matching status payload within 5 s");
		};
		try {
			for (const key of envKeys) delete process.env[key];
			process.env.SUBSTRATE_URL = `http://127.0.0.1:${server.port}`;
			process.env.SUBSTRATE_TOKENS_DIR = "/no-such-dir";
			substrateStatus(pi);
			const sessionStart = handlers.get("session_start");
			if (!sessionStart) throw new Error("session hooks were not registered");
			sessionStart({}, ctx);
			expect(statusCalls).toEqual([]);
			expect(widgetCalls).toEqual([]);
			await until(() => statuses().some((status) => status.state === "ok"));
			metricsBody = metricsFixture(STARTED, { req: 13, emit: 4, tool: 3 });
			sessionStart({}, ctx);
			await until(() => statuses().some((status) => status.usage === "IN_USE"));
			expect(emitted.some((entry) => entry.channel === SUBSTRATE_STATUS_REQUEST)).toBe(false);
			handlers.get("agent_end")?.({}, ctx);
			expect(statusCalls).toEqual([]);
			expect(widgetCalls).toEqual([]);
			expect(statuses().some((status) => status.usage === "IN_USE")).toBe(true);
		} finally {
			handlers.get("session_shutdown")?.({}, ctx);
			server.stop(true);
			for (const [key, value] of savedEnv) {
				if (value === undefined) delete process.env[key];
				else process.env[key] = value;
			}
		}
	}, SLOW_TEST_MS);

	test("/substrate still answers with the summary, and sets no footer or widget", async () => {
		const server = Bun.serve({
			port: 0,
			fetch(req) {
				const path = new URL(req.url).pathname;
				if (path === "/metrics") return Response.json(metricsFixture(STARTED, { req: 10, emit: 4, tool: 3 }));
				if (path === "/healthz") return Response.json(healthFixture());
				return new Response("not found", { status: 404 });
			},
		});
		const envKeys = ["SUBSTRATE_URL", "SUBSTRATE_TOKENS_DIR", "SUBSTRATE_TOKEN", "SUBSTRATE_TOKEN_FILE"] as const;
		const savedEnv = envKeys.map((key) => [key, process.env[key]] as const);
		const commands = new Map<string, (args: string, ctx: OmpContext) => Promise<void>>();
		const statusCalls: unknown[] = [];
		const widgetCalls: unknown[] = [];
		const notices: Array<{ message: string; type: string | undefined }> = [];
		const ui = {
			setStatus: (...args: unknown[]) => {
				statusCalls.push(args);
			},
			setWidget: (...args: unknown[]) => {
				widgetCalls.push(args);
			},
			notify: (message: string, type?: string) => {
				notices.push({ message, type });
			},
		};
		const ctx: OmpContext = { ui, sessionManager: { getSessionId: () => "substrate-command-test" } };
		const pi: OmpPi = {
			on: () => {},
			registerCommand: (name, options) => {
				commands.set(name, options.handler);
			},
		};
		try {
			for (const key of envKeys) delete process.env[key];
			process.env.SUBSTRATE_URL = `http://127.0.0.1:${server.port}`;
			process.env.SUBSTRATE_TOKENS_DIR = "/no-such-dir";
			substrateStatus(pi);
			const substrate = commands.get("substrate");
			if (!substrate) throw new Error("/substrate was not registered");
			await substrate("", ctx);
			expect(notices).toHaveLength(1);
			expect(notices[0]?.type).toBe("info");
			expect(notices[0]?.message).toContain("substrate: OK");
			expect(notices[0]?.message).toContain("omp: NOT_OBSERVED_IN_WINDOW · req 10, emit 4, tool 3");
			expect(statusCalls).toEqual([]);
			expect(widgetCalls).toEqual([]);
		} finally {
			server.stop(true);
			for (const [key, value] of savedEnv) {
				if (value === undefined) delete process.env[key];
				else process.env[key] = value;
			}
		}
	}, SLOW_TEST_MS);

	test("without a bus the extension loads and publishes nothing", () => {
		expect(() => substrateStatus({ on: () => {}, registerCommand: () => {} })).not.toThrow();
	});
});
