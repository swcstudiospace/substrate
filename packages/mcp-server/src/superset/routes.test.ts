/** XFD-49 and the HTTP side of XFD-48, over a real socket: the flag, the identity, and what the page says and sends. */
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, test } from "bun:test";
import { FABRIC_OUTBOX_DEPTH_METRIC, PLANE_BREAKER_METRIC } from "@substrate/observability";
import { ConfigError, loadConfig } from "../config.ts";
import { createObservability } from "../observe.ts";
import { createHttpServer } from "../server.ts";
import { Substrate } from "../service.ts";
import { fakeSuperset } from "./fake-superset.test-support.ts";
import { renderView, viewRoute } from "./routes.ts";

const TOKENS = { SUBSTRATE_TOKEN_OMP: "tok-omp" };
const HERMES_TOKEN = ["tok", "hermes"].join("-");
const BEARER = { authorization: "Bearer tok-omp" };
const closing: (() => void)[] = [];
afterAll(() => {
	for (const close of closing) close();
});

async function until(predicate: () => boolean): Promise<void> {
	for (let i = 0; i < 200 && !predicate(); i++) await Bun.sleep(5);
}

async function start(env: Record<string, string | undefined>, nowFn?: () => number) {
	const config = loadConfig(env);
	const observability = createObservability(config, env);
	const substrate = new Substrate(config, { index: null, greptime: null }, observability.observer);
	const server = createHttpServer(substrate, config, observability, nowFn ? { now: nowFn } : {});
	const listening = Promise.withResolvers<void>();
	server.listen(0, "127.0.0.1", () => listening.resolve());
	await listening.promise;
	closing.push(() => void server.close());
	return { observability, server, url: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

function twin() {
	const superset = fakeSuperset();
	closing.push(superset.stop);
	return { superset, env: { ...TOKENS, SUBSTRATE_OPERATOR_TOKENS: "tok-omp", SUBSTRATE_TOKEN_HERMES: HERMES_TOKEN, SUBSTRATE_SUPERSET: "on", SUBSTRATE_SUPERSET_URL: superset.url, SUBSTRATE_SUPERSET_USER: "svc", SUBSTRATE_SUPERSET_PASSWORD: "pw" } };
}
const alert = { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: "a", header: { chart_id: 1 } }) };

describe("the flag", () => {
	test("off: both routes answer 404 to a caller the API knows", async () => {
		const { url } = await start(TOKENS);
		expect((await fetch(`${url}/superset/view?dashboard=ledger`, { headers: BEARER })).status).toBe(404);
		expect((await fetch(`${url}/superset/alert`, { ...alert, headers: { ...alert.headers, ...BEARER } })).status).toBe(404);
	});

	test("on without a URL, user or password refuses boot and names the variable, never a value", () => {
		const on = { SUBSTRATE_SUPERSET: "on", SUBSTRATE_SUPERSET_URL: "https://s.example", SUBSTRATE_SUPERSET_USER: "svc", SUBSTRATE_SUPERSET_PASSWORD: "hunter2" };
		expect(loadConfig(on).superset?.url).toBe("https://s.example");
		for (const name of ["SUBSTRATE_SUPERSET_URL", "SUBSTRATE_SUPERSET_USER", "SUBSTRATE_SUPERSET_PASSWORD"]) expect(() => loadConfig({ ...on, [name]: "" })).toThrow(ConfigError);
		expect(() => loadConfig({ ...on, SUBSTRATE_SUPERSET_URL: "http://hunter2.example" })).toThrow(/^SUBSTRATE_SUPERSET_URL must be/);
		expect(loadConfig({ ...on, SUBSTRATE_SUPERSET: "true" }).superset).toBeNull();
		// Credentials are verbatim: whitespace is part of the password, not trimmed away.
		expect(loadConfig({ ...on, SUBSTRATE_SUPERSET_PASSWORD: " hunter2 " }).superset?.password).toBe(" hunter2 ");
	});
});

describe("the embedded view needs the API's own identity", () => {
	test("no bearer, an unknown bearer, and an untokened caller on an open server are refused before Superset is asked", async () => {
		const { superset, env } = twin();
		const closed = await start(env);
		const open = await start({ ...env, SUBSTRATE_ALLOW_ANONYMOUS: "1" });
		for (const { url } of [closed, open]) for (const headers of [{}, { authorization: "Bearer nobody" }]) {
			expect((await fetch(`${url}/superset/view?dashboard=ledger`, { headers })).status).toBe(401);
			expect((await fetch(`${url}/superset/alert`, { ...alert, headers: { ...alert.headers, ...headers } })).status).toBe(401);
		}
		expect(superset.requests).toEqual([]);
	});

	test("a known surface gets the page, with a guest token for that one dashboard in its own name", async () => {
		const { superset, env } = twin();
		const { url } = await start(env);
		const response = await fetch(`${url}/superset/view?dashboard=ledger`, { headers: BEARER });
		expect(response.status).toBe(200);
		expect(superset.guests).toEqual([{ user: { username: "omp" }, resources: [{ type: "dashboard", id: "d30fae7b-0c2a-438c-89de-73a268d11962" }], rls: [] }]);
		expect(response.headers.get("cache-control")).toBe("no-store");
		const policy = response.headers.get("content-security-policy") ?? "";
		const nonce = /script-src 'nonce-([^']+)'/.exec(policy)?.[1] ?? "";
		expect(policy).toContain(`default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; frame-src ${superset.url};`);
		expect(nonce.length).toBeGreaterThan(20);

		const page = await response.text();
		// The token cannot close the script it sits in, and is handed to Superset's origin alone.
		expect(page.split("</script>")).toHaveLength(2);
		expect(page).toContain(`handshake: "port transfer" }, "${superset.url}"`);
		expect(page).not.toContain("svc");
		// Accessible status: the live region is in the page from the start, the frame is named, and focus is never moved.
		expect(page).toContain('<html lang="en">');
		expect(page).toContain("<h1>Ledger</h1>");
		expect(page).toMatch(/<p id="status" role="status" aria-live="polite">[^<]+<\/p>/);
		expect(page).toContain('title="Ledger dashboard"');
		for (const said of ["The dashboard is open.", "has not loaded", "This view has ended."]) expect(page).toContain(said);
		expect(page).not.toMatch(/\.focus\(|autofocus|tabindex/);
	});

	test("a dashboard outside the list is refused, and a Superset that fails is a 503 that repeats nothing it said", async () => {
		const { superset, env } = twin();
		const { url } = await start(env);
		for (const name of ["", "?dashboard=", "?dashboard=../x", "?dashboard=constructor"]) expect((await fetch(`${url}/superset/view${name}`, { headers: BEARER })).status).toBe(400);
		expect(superset.requests).toEqual([]);
		const down = fakeSuperset({ down: true });
		closing.push(down.stop);
		const broken = await start({ ...env, SUBSTRATE_SUPERSET_URL: down.url });
		const response = await fetch(`${broken.url}/superset/view?dashboard=ledger`, { headers: BEARER });
		expect([response.status, await response.json()]).toEqual([503, { error: "Superset did not answer", reason: "error" }]);
	});

	test("an alert with NATS off is answered 409, which Superset does not retry", async () => {
		const { url } = await start(twin().env);
		const response = await fetch(`${url}/superset/alert`, { ...alert, headers: { ...alert.headers, ...BEARER } });
		expect([response.status, await response.json()]).toEqual([409, { outcome: "nats-off" }]);
		// An ordinary authenticated surface suffices for both routes.
		expect((await fetch(`${url}/superset/alert`, { ...alert, headers: { ...alert.headers, authorization: `Bearer ${HERMES_TOKEN}` } })).status).toBe(409);
		expect((await fetch(`${url}/superset/view?dashboard=ledger`, { headers: { authorization: `Bearer ${HERMES_TOKEN}` } })).status).toBe(200);
	});
});

describe("denials (XFD-84)", () => {
	test("a caller substrate does not know is denied with a record, on a closed server and on an open one", async () => {
		for (const extra of [{}, { SUBSTRATE_ALLOW_ANONYMOUS: "1" }]) {
			const { url, observability } = await start({ ...twin().env, ...extra });
			expect((await fetch(`${url}/superset/view?dashboard=ledger`)).status).toBe(401);
			expect((await fetch(`${url}/superset/alert`, { ...alert, headers: { ...alert.headers, authorization: "Bearer tok-nobody" } })).status).toBe(401);
			await until(() => observability.audit.recent().length >= 2);
			expect(observability.audit.recent().map(({ tool, decision, surface, reason }) => ({ tool, decision, surface, reason }))).toEqual([
				{ tool: "superset_view", decision: "denied", surface: "unknown", reason: "unauthenticated" },
				{ tool: "superset_alert", decision: "denied", surface: "unknown", reason: "unauthenticated" },
			]);
		}
	});

	test("the records are capped, so an unauthenticated flood cannot grow the chain without bound", async () => {
		const { url, observability } = await start(twin().env);
		for (let i = 0; i < 35; i++) await fetch(`${url}/superset/view?dashboard=ledger`);
		await until(() => observability.audit.recent().filter((record) => record.tool === "superset_view").length >= 30);
		expect(observability.audit.recent().filter((record) => record.tool === "superset_view")).toHaveLength(30);
	});

	test("suppressed denials are flushed on window rollover, and exactly one record lands per request", async () => {
		let at = Date.now();
		const { url, observability } = await start({ ...twin().env, SUBSTRATE_ALLOW_ANONYMOUS: "1" }, () => at);
		for (let i = 0; i < 35; i++) await fetch(`${url}/superset/view?dashboard=ledger`);
		await until(() => observability.audit.recent().length >= 30);
		at += 60_000;
		await fetch(`${url}/superset/view?dashboard=ledger`);
		await until(() => observability.audit.recent().length >= 32);
		const records = observability.audit.recent().filter((record) => record.tool === "superset_view");
		expect(records).toHaveLength(32);
		expect(records.some((record) => (record.args as { suppressed?: number } | undefined)?.suppressed === 5)).toBe(true);
	});

	test("a wrong method to a superset path on a closed server is an audited 401 denial, not an unaudited probe", async () => {
		const { url, observability } = await start(twin().env);
		expect((await fetch(`${url}/superset/view?dashboard=ledger`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(401);
		expect((await fetch(`${url}/superset/alert`)).status).toBe(401);
		await until(() => observability.audit.recent().filter((record) => record.tool.startsWith("superset_")).length >= 2);
		expect(observability.audit.recent().filter((record) => record.tool.startsWith("superset_")).map(({ tool, decision, reason }) => ({ tool, decision, reason }))).toEqual([
			{ tool: "superset_view", decision: "denied", reason: "unauthenticated" },
			{ tool: "superset_alert", decision: "denied", reason: "unauthenticated" },
		]);
	});

	test("mixed suppressed denials flush one summary per tool, and the timer is not stranded by a request-side rollover", async () => {
		let at = Date.now();
		const { url, observability } = await start({ ...twin().env, SUBSTRATE_ALLOW_ANONYMOUS: "1" }, () => at);
		for (let i = 0; i < 20; i++) await fetch(`${url}/superset/view?dashboard=ledger`);
		for (let i = 0; i < 20; i++) await fetch(`${url}/superset/alert`, { ...alert });
		for (let i = 0; i < 10; i++) await fetch(`${url}/superset/view?dashboard=ledger`);
		await until(() => observability.audit.recent().length >= 30);
		at += 60_000;
		await fetch(`${url}/superset/view?dashboard=ledger`);
		await until(() => observability.audit.recent().length >= 33);
		const summaries = observability.audit.recent().map((record) => ({ tool: record.tool, suppressed: (record.args as { suppressed?: number } | undefined)?.suppressed })).filter((record) => record.suppressed !== undefined);
		expect(summaries).toContainEqual({ tool: "superset_view", suppressed: 10 });
		expect(summaries).toContainEqual({ tool: "superset_alert", suppressed: 10 });
		// Window two: suppress near its end so the flush timer is due in 1ms of real time. A request-side rollover
		// must not strand it: after the clock passes the window, the timer alone flushes the summary.
		at += 59_999;
		for (let i = 0; i < 35; i++) await fetch(`${url}/superset/view?dashboard=ledger`);
		await Bun.sleep(30);
		at += 2;
		await until(() => observability.audit.recent().some((record) => record.tool === "superset_view" && (record.args as { suppressed?: number } | undefined)?.suppressed === 6));
		expect(observability.audit.recent().some((record) => record.tool === "superset_view" && (record.args as { suppressed?: number } | undefined)?.suppressed === 6)).toBe(true);
	});

	test("a timer that fires early reschedules when only superset_alert denials are suppressed", async () => {
		let at = Date.now();
		const { url, observability } = await start({ ...twin().env, SUBSTRATE_ALLOW_ANONYMOUS: "1" }, () => at);
		for (let i = 0; i < 30; i++) await fetch(`${url}/superset/alert`, { ...alert });
		at += 59_999;
		for (let i = 0; i < 5; i++) await fetch(`${url}/superset/alert`, { ...alert });
		await Bun.sleep(30);
		at += 2;
		await until(() => observability.audit.recent().some((record) => record.tool === "superset_alert" && (record.args as { suppressed?: number } | undefined)?.suppressed === 5));
		expect(observability.audit.recent().some((record) => record.tool === "superset_alert" && (record.args as { suppressed?: number } | undefined)?.suppressed === 5)).toBe(true);
	});

	test("closing the server flushes suppressed denials instead of stranding them on the timer", async () => {
		const { url, observability, server } = await start(twin().env);
		for (let i = 0; i < 35; i++) await fetch(`${url}/superset/view?dashboard=ledger`);
		await until(() => observability.audit.recent().filter((record) => record.tool === "superset_view").length >= 30);
		await new Promise<void>((resolve) => server.close(() => resolve()));
		await until(() => observability.audit.recent().some((record) => record.tool === "superset_view" && (record.args as { suppressed?: number } | undefined)?.suppressed === 5));
		expect(observability.audit.recent().some((record) => record.tool === "superset_view" && (record.args as { suppressed?: number } | undefined)?.suppressed === 5)).toBe(true);
	});

	test("a failed summary append restores its suppressed count instead of dropping it", async () => {
		let at = Date.now();
		const { url, observability } = await start({ ...twin().env, SUBSTRATE_ALLOW_ANONYMOUS: "1" }, () => at);
		for (let i = 0; i < 35; i++) await fetch(`${url}/superset/view?dashboard=ledger`);
		await until(() => observability.audit.recent().length >= 30);
		const original = observability.audit.append.bind(observability.audit);
		observability.audit.append = (async () => ({ written: false })) as unknown as typeof observability.audit.append;
		at += 60_000;
		await fetch(`${url}/superset/view?dashboard=ledger`);
		await Bun.sleep(50);
		observability.audit.append = original;
		at += 60_000;
		await fetch(`${url}/superset/view?dashboard=ledger`);
		await until(() => observability.audit.recent().some((record) => (record.args as { suppressed?: number } | undefined)?.suppressed === 5));
		expect(observability.audit.recent().some((record) => (record.args as { suppressed?: number } | undefined)?.suppressed === 5)).toBe(true);
	});

	test("a hung audit append does not delay the 401", async () => {
		const { url, observability } = await start(twin().env);
		const original = observability.audit.append.bind(observability.audit);
		observability.audit.append = (() => new Promise(() => undefined)) as typeof observability.audit.append;
		const outcome = await Promise.race([
			fetch(`${url}/superset/view?dashboard=ledger`).then((response) => response.status),
			Bun.sleep(2_000).then(() => 0),
		]);
		observability.audit.append = original;
		expect(outcome).toBe(401);
	});
});

describe("the embedded view's iframe src", () => {
	const view = { title: "Ledger", token: "tok", nonce: "nonce" };

	test("a non-http(s) embed URL is refused however it is spelled, and the route answers 503 for one", async () => {
		for (const embedUrl of ["javascript:alert(1)", "  JaVaScRiPt:alert(1)", "java\tscript:alert(1)", "data:text/html,<script>1</script>", "not a url", "//evil.example/x"]) {
			expect(() => renderView({ ...view, embedUrl })).toThrow();
		}
		const door = { plane: { guestView: async () => ({ ok: true as const, value: { token: "tok", embedUrl: "javascript:alert(1)" } }) }, alerts: { deliver: async () => "published" as const } };
		expect([ (await viewRoute(door, { surface: "omp" }, "ledger", "nonce")).status, await Promise.resolve(viewRoute(door, { surface: "omp" }, "ledger", "nonce")).then((a) => a.body) ]).toEqual([503, JSON.stringify({ error: "Superset did not answer", reason: "error" })]);
		// The route itself refuses a caller with no authenticated surface.
		expect((await viewRoute(door, { surface: "anonymous" }, "ledger", "nonce")).status).toBe(401);
		expect((await viewRoute(door, { surface: null }, "ledger", "nonce")).status).toBe(401);
	});

	test("quotes and spaces in an https embed URL, and a hostile nonce, cannot break out of their attributes", () => {
		const page = renderView({ ...view, embedUrl: `https://s.example/embedded/x" onclick="alert(1)`, nonce: `n"><script>alert(1)</script>` });
		expect(page).toContain('src="https://s.example/embedded/x%22%20onclick=%22alert(1)"');
		expect(page).not.toContain('" onclick="');
		expect(page.split("</script>")).toHaveLength(2);
	});
});

describe("OTLP wiring in the running server (XFD-41, XFD-42)", () => {
	const metricNames = async (url: string): Promise<string[]> => ((await (await fetch(`${url}/metrics`, { headers: BEARER })).json()) as { metrics: { name: string }[] }).metrics.map((metric) => metric.name);

	test("with an exporter set, a plane call is a child span of its request, and the scrape has the plane gauges", async () => {
		const { env } = twin();
		const { url, observability } = await start({ ...env, OTEL_EXPORTER_OTLP_ENDPOINT: "http://127.0.0.1:9" });
		await fetch(`${url}/superset/view?dashboard=ledger`, { headers: { ...BEARER, traceparent: `00-${"a".repeat(32)}-${"b".repeat(16)}-01` } });
		await Bun.sleep(20);
		const spans = observability.tracer.drain();
		const call = spans.find((span) => span.name === "plane superset");
		const request = spans.find((span) => span.name === "GET /superset/view");
		expect(call?.attributes).toEqual({ "substrate.plane": "superset", "substrate.plane.op_class": "guest.token", "substrate.plane.outcome": "ok" });
		expect([call?.traceId, call?.parentSpanId]).toEqual(["a".repeat(32), request?.spanId]);
		const names = await metricNames(url);
		expect(names).toContain(PLANE_BREAKER_METRIC);
		expect(names).toContain(FABRIC_OUTBOX_DEPTH_METRIC);
		expect(observability.snapshot().find((metric) => metric.name === PLANE_BREAKER_METRIC)?.points).toContainEqual({ attributes: { plane: "superset" }, value: 0 });
	});

	test("with none, no plane span is kept and /metrics names no new gauge", async () => {
		const { url, observability } = await start(twin().env);
		await fetch(`${url}/superset/view?dashboard=ledger`, { headers: BEARER });
		await Bun.sleep(20);
		expect(observability.tracer.drain().filter((span) => span.name.startsWith("plane "))).toEqual([]);
		expect((await metricNames(url)).filter((name) => /breaker_state|sync_lag_seconds|outbox\.depth/.test(name))).toEqual([]);
	});
});
