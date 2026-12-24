/** The flag and the two doors: what `SUBSTRATE_INSIGHTS` registers and serves. */
import { afterEach, describe, expect, test } from "bun:test";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { loadConfig } from "../config.ts";
import { createMcpServer } from "../mcp.ts";
import { createObservability } from "../observe.ts";
import { createHttpServer } from "../server.ts";
import { Substrate } from "../service.ts";

const closers: Array<() => unknown> = [];
afterEach(async () => {
	for (const close of closers.splice(0)) await close();
});

async function boot(flag: "on" | "off", env: Record<string, string> = {}) {
	const config = loadConfig({ SUBSTRATE_TOKEN_OMP: "tok-omp", SUBSTRATE_INSIGHTS: flag, ...env });
	const substrate = new Substrate(config, { index: null, greptime: null, steering: { history: null, liveSessions: null } });
	const http = createHttpServer(substrate, config, createObservability(config, {}));
	await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
	const mcp = createMcpServer(substrate, "omp");
	const client = new Client({ name: "insights-test", version: "0.0.0" });
	const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
	await Promise.all([mcp.connect(serverSide), client.connect(clientSide)]);
	closers.push(() => client.close(), () => http.close());
	const base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
	const get = (path: string, accept: string) => fetch(`${base}${path}`, { headers: { authorization: "Bearer tok-omp", accept } });
	const tools = (await client.listTools()).tools.map((tool) => tool.name).filter((name) => name.startsWith("insight"));
	return { base, get, tools, client };
}

describe("SUBSTRATE_INSIGHTS", () => {
	test("off exposes no tool and no route", async () => {
		const { get, tools } = await boot("off");
		expect(tools).toEqual([]);
		expect((await get("/insights", "text/html")).status).toBe(404);
		expect((await get("/insights/loop-cost-per-verdict", "application/json")).status).toBe(404);
	});

	test("on serves two tools, the index, and a typed answer per insight", async () => {
		const { get, tools } = await boot("on");
		expect(tools.sort()).toEqual(["insight_list", "insight_run"]);
		const index = await get("/insights", "text/html");
		expect(index.headers.get("content-type")).toContain("text/html");
		expect(await index.text()).toContain('href="/insights/loop-cost-per-verdict"');
		const missing = await get("/insights/loop-cost-per-verdict", "application/json");
		expect(missing.status).toBe(200);
		expect(await missing.json()).toMatchObject({ ok: true, state: "unavailable" });
		expect((await get("/insights/skill-roi", "application/json")).status).toBe(403);
		expect((await get("/insights/nope", "application/json")).status).toBe(404);
	});

	test("the routes refuse a missing bearer and an ungranted repository", async () => {
		const { base, get } = await boot("on", { SUBSTRATE_REPO_SCOPES: JSON.stringify({ omp: ["o/granted"] }) });
		expect((await fetch(`${base}/insights/loop-cost-per-verdict`)).status).toBe(401);
		const refused = await get("/insights/loop-cost-per-verdict?repo=o/private", "application/json");
		expect(refused.status).toBe(403);
		expect(await refused.json()).toMatchObject({ reason: "repo-not-granted" });
	});
});
