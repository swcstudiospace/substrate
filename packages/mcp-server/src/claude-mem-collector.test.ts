/**
 * The claude-mem collector (`packages/collectors/src/claude-mem.ts`) against the REAL `substrate-mcp` HTTP handler and governance gate, over a scratch Postgres:
 * a claude-mem row arrives as a governed `fact`, a re-read writes nothing, and a row holding a credential is
 * quarantined by the gate with the credential redacted. claude-mem's database alone is a scratch copy. It lives here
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
import { type ScratchClaudeMem, scratchClaudeMem } from "../../collectors/src/claude-mem.testkit.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const describeLive = PG_URL ? describe : describe.skip;
const REPO = `acme/cmem-${Date.now().toString(36)}`;
const BEARER = `tok-${randomBytes(16).toString("hex")}`;

describeLive("claude-mem rows through the real gate", () => {
	let raw: SQL;
	let index: IndexStore;
	let closeServer: () => void;
	let settings: Settings;
	let memory: ScratchClaudeMem;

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
		memory = scratchClaudeMem();
		memory.session({ memory: "mem-1", content: "s" });
		settings = {
			dbPath: memory.path,
			substrateUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
			projects: parseProjectMap(`demo=${REPO}`) as ReadonlyMap<string, string>,
			stateFile: "",
		};
	});

	afterAll(async () => {
		closeServer();
		memory.remove();
		await raw`delete from memory_entries where scope = ${`repo:${REPO}`}`;
		await raw`delete from memory_quarantine where scope = ${`repo:${REPO}`}`;
		await raw.close();
		await index.close();
	});

	test("stores a fact once, and quarantines a leaked credential", async () => {
		const secret = `ghp_${randomBytes(18).toString("hex")}`;
		memory.observation({ project: "demo", title: "The lease sweeper runs every minute" });
		memory.observation({ project: "demo", title: `The deploy script reads ${secret}` });
		const deps = { bearer: () => BEARER, fetch: (url: string, init: RequestInit) => fetch(url, init) };
		const everything = (): CollectorState => ({ database: null, observations: { cursor: 0, revs: {}, waiting: [] }, summaries: { cursor: 0, revs: {}, waiting: [] } });
		expect(await pass(settings, deps, everything())).toMatchObject({ stored: 1, quarantined: 1, refused: 0, blocked: [] });
		// A lost state file replays every row; the gate writes nothing new.
		await pass(settings, deps, everything());
		const entries = await raw`select kind, writer, body from memory_entries where scope = ${`repo:${REPO}`}`;
		expect(entries).toHaveLength(1);
		expect(entries[0]).toMatchObject({ kind: "fact", writer: "claude-code" });
		const parked = await raw`select body from memory_quarantine where scope = ${`repo:${REPO}`}`;
		expect(parked).toHaveLength(1);
		expect(String(parked[0].body)).not.toContain(secret);
	});
});
