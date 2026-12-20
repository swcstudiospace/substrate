/**
 * The subscriber registry (G6, SPE-52823) at the service seam: a consumer registers under a registered programme with its purpose on the ledger, the owner, a granted
 * surface or an operator may, changes and retirements are notes folded in chain order, and a consumer whose programme is gone is listed as an orphan.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import { CONSUMER_REGISTER_ACTION, CONSUMER_RETIRE_ACTION } from "./consumer-registry.ts";
import type { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const REGISTRY = JSON.stringify({ "graph:search": { kind: "programme", owner: "hermes" } });
const GRANTS = JSON.stringify([{ scope: "graph:search", grantee: "omp", access: "read", granted_by: "hermes", granted_at: "2026-12-20T00:00:00.000Z" }]);

function world(extra: Record<string, string> = {}) {
	const ledger = new FakeLedger();
	const env: Record<string, string> = { SUBSTRATE_CONSUMERS: "on", SUBSTRATE_MEMORY_SCOPE_REGISTRY: REGISTRY, SUBSTRATE_MEMORY_SCOPE_GRANTS: GRANTS, ...extra };
	return { substrate: new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } }), ledger };
}

const OWNER = { surface: "hermes", isOperator: false } as const;
const GRANTED = { surface: "omp", isOperator: false } as const;
const STRANGER = { surface: "muse", isOperator: false } as const;
const OPERATOR = { surface: "claude-code", isOperator: true } as const;
const reg = (over: Record<string, unknown> = {}) => ({ name: "indexer", programme: "search", purpose: "indexes notes for search", ...over });

describe("register", () => {
	test("off: refused typed and nothing written", async () => {
		const { substrate, ledger } = world({ SUBSTRATE_CONSUMERS: "off" });
		expect((await substrate.registerConsumer(OWNER, reg())).body).toMatchObject({ error: "consumers.disabled" });
		expect(ledger.events).toHaveLength(0);
	});

	test("401, 400 and an unregistered programme", async () => {
		const { substrate, ledger } = world();
		expect((await substrate.registerConsumer({ surface: null, isOperator: false }, reg())).status).toBe(401);
		expect((await substrate.registerConsumer(OWNER, reg({ purpose: "short" }))).status).toBe(400);
		expect((await substrate.registerConsumer(OWNER, reg({ programme: "nope" }))).body).toMatchObject({ error: "consumers.programme-unregistered" });
		expect(ledger.events).toHaveLength(0);
	});

	test("the owner, a surface granted on the board and an operator may register; a stranger may not", async () => {
		const { substrate, ledger } = world();
		expect((await substrate.registerConsumer(OWNER, reg({ name: "a-owner" }))).status).toBe(200);
		expect((await substrate.registerConsumer(GRANTED, reg({ name: "b-granted" }))).status).toBe(200);
		expect((await substrate.registerConsumer(OPERATOR, reg({ name: "c-operator" }))).status).toBe(200);
		expect((await substrate.registerConsumer(STRANGER, reg({ name: "d-stranger" }))).body).toMatchObject({ error: "consumers.not-a-participant" });
		expect(ledger.byAction(CONSUMER_REGISTER_ACTION)).toHaveLength(3);
		expect(ledger.byAction(CONSUMER_REGISTER_ACTION).every((note) => note.session_id === "consumer-registry")).toBe(true);
	});

	test("registering what is recorded writes nothing; a change is a new note and the latest wins", async () => {
		const { substrate, ledger } = world();
		await substrate.registerConsumer(OWNER, reg());
		expect((await substrate.registerConsumer(OWNER, reg())).body).toMatchObject({ deduplicated: true });
		expect(ledger.byAction(CONSUMER_REGISTER_ACTION)).toHaveLength(1);
		await substrate.registerConsumer(OWNER, reg({ purpose: "indexes notes and warnings", kinds: ["warning", "note"] }));
		const listed = (await substrate.listConsumers(OWNER, {})).body as { consumers: Array<{ purpose: string; kinds: string[] }> };
		expect(listed.consumers).toHaveLength(1);
		expect(listed.consumers[0]).toMatchObject({ purpose: "indexes notes and warnings", kinds: ["note", "warning"] });
	});
});

describe("retire and list", () => {
	test("a consumer retires itself, an operator can retire another's, a stranger gets not-found, and retired ones hide unless asked", async () => {
		const { substrate, ledger } = world();
		await substrate.registerConsumer(OWNER, reg({ name: "one-owner" }));
		await substrate.registerConsumer(GRANTED, reg({ name: "two-granted" }));
		expect(await substrate.retireConsumer(STRANGER, { name: "one-owner", surface: "hermes" })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect((await substrate.retireConsumer(OWNER, { name: "one-owner" })).body).toMatchObject({ ok: true, deduplicated: false });
		expect((await substrate.retireConsumer(OWNER, { name: "one-owner" })).body).toMatchObject({ deduplicated: true });
		expect((await substrate.retireConsumer(OPERATOR, { name: "two-granted", surface: "omp" })).status).toBe(200);
		expect(await substrate.retireConsumer(OWNER, { name: "never-registered" })).toEqual({ status: 404, body: { ok: false, error: "not-found" } });
		expect(ledger.byAction(CONSUMER_RETIRE_ACTION)).toHaveLength(2);
		expect(((await substrate.listConsumers(OWNER, {})).body as { consumers: unknown[] }).consumers).toHaveLength(0);
		expect(((await substrate.listConsumers(OWNER, { include_retired: true })).body as { consumers: unknown[] }).consumers).toHaveLength(2);
	});

	test("the list filters by programme and calls out an orphan whose programme is no longer registered", async () => {
		const first = world();
		await first.substrate.registerConsumer(OWNER, reg());
		const gone = new Substrate(loadConfig({ SUBSTRATE_CONSUMERS: "on" }), { index: null, greptime: first.ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		const orphaned = (await gone.listConsumers(OWNER, {})).body as { consumers: Array<{ programme_registered: boolean }>; orphans: string[] };
		expect(orphaned.consumers[0]?.programme_registered).toBe(false);
		expect(orphaned.orphans).toEqual(["hermes/indexer"]);
		expect(((await first.substrate.listConsumers(OWNER, {})).body as { orphans: string[] }).orphans).toEqual([]);
		expect(((await first.substrate.listConsumers(OWNER, { programme: "other" })).body as { consumers: unknown[] }).consumers).toHaveLength(0);
	});

	test("a ledger that cannot answer is 503, never an empty registry", async () => {
		const { substrate, ledger } = world();
		ledger.failQuery = "ledger down";
		expect((await substrate.listConsumers(OWNER, {})).status).toBe(503);
		expect((await substrate.registerConsumer(OWNER, reg())).status).toBe(503);
		ledger.failQuery = null;
	});
});
