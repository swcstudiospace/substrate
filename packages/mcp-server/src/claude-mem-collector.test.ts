/**
 * The claude-mem collector (`packages/collectors/src/claude-mem.ts`) against the REAL `substrate-mcp` HTTP handler and governance gate, over a scratch Postgres:
 * a claude-mem row arrives as a governed `fact`, a re-read writes nothing, and a row holding a credential is
 * quarantined by the gate with the credential redacted. The claude-mem worker alone is a stub. It lives here
 * because only this package may name a memory table (`store-lock.test.ts`). Live only:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test claude-mem-collector
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import type { AddressInfo } from "node:net";
import { loadConfig } from "./config.ts";
import { IndexStore } from "./index-store.ts";
import { createObservability } from "./observe.ts";
import { createHttpServer } from "./server.ts";
import { Substrate } from "./service.ts";
import { defined } from "./test-support.ts";
import { parseProjectMap } from "../../collectors/src/claude-mem-map.ts";
import { type CollectorState, pass, type Settings } from "../../collectors/src/claude-mem.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const describeLive = PG_URL ? describe : describe.skip;
const REPO = `acme/cmem-${Date.now().toString(36)}`;
const BEARER = `tok-${randomBytes(16).toString("hex")}`;

describeLive("claude-mem rows through the real gate", () => {
	let raw: SQL;
	let index: IndexStore;
	let closeServer: () => void;
	let settings: Settings;

	beforeAll(async () => {
		const url = defined(PG_URL, "SUBSTRATE_TEST_PG_URL");
		raw = new SQL(url);
		index = new IndexStore(url);
		await index.migrate();
		const env = { SUBSTRATE_TOKEN_CLAUDE_CODE: BEARER, SUBSTRATE_ALLOW_ANONYMOUS: "0" };
		const config = loadConfig(env);
		const observability = createObservability(config, env);
		await observability.start();
		const substrate = new Substrate(config, { index, greptime: null } as unknown as ConstructorParameters<typeof Substrate>[1], observability.observer);
		const server = createHttpServer(substrate, config, observability);
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		closeServer = () => server.close();
		settings = {
			workerUrl: "http://claude-mem.invalid",
			workerToken: "w-token",
			substrateUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
			projects: parseProjectMap(`demo=${REPO}`) as ReadonlyMap<string, string>,
			stateFile: "",
		};
	});

	afterAll(async () => {
		closeServer();
		await raw`delete from memory_entries where scope = ${`repo:${REPO}`}`;
		await raw`delete from memory_quarantine where scope = ${`repo:${REPO}`}`;
		await raw.close();
		await index.close();
	});

	test("stores a fact once, and quarantines a leaked credential", async () => {
		const secret = `ghp_${randomBytes(18).toString("hex")}`;
		const base = { project: "demo", platform_source: "claude", content_session_id: "s", type: "discovery", facts: "[]" };
		const items = [
			{ ...base, id: 2, created_at_epoch: Date.now(), title: `The deploy script reads ${secret}` },
			{ ...base, id: 1, created_at_epoch: Date.now() - 1000, title: "The lease sweeper runs every minute" },
		];
		const deps = {
			bearer: () => BEARER,
			fetch: async (url: string, init: RequestInit) => {
				const target = new URL(url);
				if (target.host !== "claude-mem.invalid") return await fetch(url, init);
				if (target.pathname === "/api/projects") return Response.json({ projects: ["demo"] });
				return Response.json({ items: target.pathname === "/api/observations" ? items : [], hasMore: false, nextCursor: null });
			},
		};
		const state: CollectorState = { since: 0, feeds: {} };
		expect(await pass(settings, deps, state)).toMatchObject({ stored: 1, quarantined: 1, refused: 0, blocked: [] });
		// A lost state file replays every row; the gate writes nothing new.
		await pass(settings, deps, { since: 0, feeds: {} });
		const entries = await raw`select kind, writer, body from memory_entries where scope = ${`repo:${REPO}`}`;
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({ kind: "fact", writer: "claude-code" });
		const parked = await raw`select body from memory_quarantine where scope = ${`repo:${REPO}`}`;
		expect(parked).toHaveLength(1);
		expect(String(parked[0].body)).not.toContain(secret);
	});
});
