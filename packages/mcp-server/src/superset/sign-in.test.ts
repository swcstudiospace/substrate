/** The two HTTP Basic sign-ins of the Superset routes, over a real socket: off by default, and each good for one route only. */
import type { AddressInfo } from "node:net";
import { afterAll, describe, expect, test } from "bun:test";
import { loadConfig } from "../config.ts";
import { ConfigError } from "../config-error.ts";
import { createObservability } from "../observe.ts";
import { createHttpServer } from "../server.ts";
import { Substrate } from "../service.ts";
import { fakeSuperset } from "./fake-superset.test-support.ts";

const SECRET = "w".repeat(40);
const TOKEN = ["tok", "omp"].join("-");
const basic = (user: string, password: string) => `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
const closing: (() => void)[] = [];
afterAll(() => {
	for (const close of closing) close();
});

async function start(extra: Record<string, string>) {
	const superset = fakeSuperset();
	const env = { SUBSTRATE_TOKEN_OMP: TOKEN, SUBSTRATE_SUPERSET: "on", SUBSTRATE_SUPERSET_URL: superset.url, SUBSTRATE_SUPERSET_USER: "svc", SUBSTRATE_SUPERSET_PASSWORD: "pw", ...extra };
	const config = loadConfig(env);
	const observability = createObservability(config, env);
	const server = createHttpServer(new Substrate(config, { index: null, greptime: null }, observability.observer), config, observability);
	const listening = Promise.withResolvers<void>();
	server.listen(0, "127.0.0.1", () => listening.resolve());
	await listening.promise;
	closing.push(() => void server.close(), superset.stop);
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
	const alert = async (authorization: string, more: Record<string, string> = {}) =>
		(await fetch(`${url}/superset/alert`, { method: "POST", headers: { "content-type": "application/json", authorization, ...more }, body: JSON.stringify({ name: "a", header: { chart_id: 1 } }) })).status;
	const view = (authorization?: string) => fetch(`${url}/superset/view?dashboard=ledger`, authorization === undefined ? {} : { headers: { authorization } });
	return { url, superset, alert, view };
}

describe("unset", () => {
	test("Basic opens neither route and no browser is asked for a password", async () => {
		const s = await start({});
		expect(await s.alert(basic("superset", SECRET))).toBe(401);
		const refused = await s.view(basic("omp", TOKEN));
		expect([refused.status, refused.headers.get("www-authenticate")]).toEqual([401, null]);
		expect(s.superset.requests).toEqual([]);
	});
});

describe("the webhook secret (XFD-48)", () => {
	test("admits an alert, also through the public edge, and nothing else", async () => {
		const s = await start({ SUBSTRATE_SUPERSET_WEBHOOK_SECRET: SECRET });
		// NATS is off here, so an admitted delivery is answered 409.
		expect(await s.alert(basic("superset", SECRET))).toBe(409);
		expect(await s.alert(basic("superset", SECRET), { "x-substrate-edge": "public" })).toBe(409);
		expect(await s.alert(basic("superset", `${SECRET}x`))).toBe(401);
		expect(await s.alert(basic("admin", SECRET))).toBe(401);
		expect(await s.alert(`Bearer ${SECRET}`)).toBe(401);
		expect((await s.view(basic("superset", SECRET))).status).toBe(401);
		expect((await fetch(`${s.url}/events/query`, { method: "POST", headers: { "content-type": "application/json", authorization: basic("superset", SECRET) }, body: "{}" })).status).toBe(401);
	});

	test("a secret that is short or would need escaping in a URL refuses boot without repeating it", () => {
		const on = { SUBSTRATE_SUPERSET: "on", SUBSTRATE_SUPERSET_URL: "https://s.example", SUBSTRATE_SUPERSET_USER: "svc", SUBSTRATE_SUPERSET_PASSWORD: "pw" };
		for (const bad of ["short", `${"a".repeat(32)}@`]) {
			expect(() => loadConfig({ ...on, SUBSTRATE_SUPERSET_WEBHOOK_SECRET: bad })).toThrow(ConfigError);
			expect(() => loadConfig({ ...on, SUBSTRATE_SUPERSET_WEBHOOK_SECRET: bad })).toThrow(/^SUBSTRATE_SUPERSET_WEBHOOK_SECRET must be 32 to 128/);
		}
	});
});

describe("browser sign-in (XFD-49)", () => {
	test("a browser is challenged, and a surface token as the password opens the view in that surface's name", async () => {
		const s = await start({ SUBSTRATE_SUPERSET_BROWSER_SIGNIN: "on" });
		for (const offered of [undefined, basic("me", "nobody")]) {
			const refused = await s.view(offered);
			expect([refused.status, refused.headers.get("www-authenticate")]).toEqual([401, 'Basic realm="substrate", charset="UTF-8"']);
		}
		expect(s.superset.requests).toEqual([]);
		const page = await s.view(basic("anything", TOKEN));
		expect([page.status, page.headers.get("www-authenticate")]).toEqual([200, null]);
		expect(s.superset.guests).toMatchObject([{ user: { username: "omp" } }]);
		expect(await s.alert(basic("me", TOKEN))).toBe(401);
	});
});
