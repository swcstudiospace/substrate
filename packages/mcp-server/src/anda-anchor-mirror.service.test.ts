/**
 * E26 at the service seam: a stored anchor batch note mirrors into the Anda formation
 * outbox (one accepted memory keyed `anchor:<period_start>`), and the mirror never fails
 * the emit. The ledger is an in-memory fake behind an injected `fetch`; the nexus is the
 * recording {@link AndaFake}, so the enqueue is proven by the drained observe request.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { AndaFake } from "./anda-fake.ts";
import { loadConfig } from "./config.ts";
import { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import type { EventInput } from "./types.ts";

const PERIOD = "2026-12-10T00:00:00.000Z";
const ANCHOR_TEXT = "anchored hour 2026-12-10T00: 7 events, root abc123, tx sigXYZ (devnet)";

function records(columns: string[], rows: unknown[][]) {
	return { output: [{ records: { schema: { column_schemas: columns.map((name) => ({ name })) }, rows } }] };
}

/** The ledger statements one sessionless-tip anchor append sends, answered as an append-only store. */
const ledgerFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
	const statement = new URLSearchParams(String(init?.body)).get("sql") ?? "";
	let body: unknown;
	if (statement.includes("LENGTH")) body = records(["n"], [[3]]);
	else if (statement.includes("SHOW CREATE TABLE")) body = records(["Create Table"], [["... WITH( append_mode = 'true' )"]]);
	else if (statement.startsWith("INSERT")) body = { output: [{ affectedrows: 1 }] };
	else body = records(["hash", "prev"], []);
	return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}) as unknown as typeof fetch;

const anchorNote = (payload: Record<string, unknown>): EventInput => ({
	surface: "substrate",
	kind: "note",
	summary: "anchored hour 2026-12-10T00: 7 events",
	session_id: "anchor:2026-12-10T00",
	payload: {
		action: "anchor",
		runtime: "anchor",
		period_start: PERIOD,
		period_end: "2026-12-10T01:00:00.000Z",
		root: "abc123",
		event_count: 7,
		tx_sig: "sigXYZ",
		cluster: "devnet",
		adopted: true,
		...payload,
	},
});

const opened: Substrate[] = [];
afterEach(async () => {
	for (const substrate of opened.splice(0)) {
		await substrate.drainPendingRetains(0, { abandon: true });
		await substrate.drainPendingEvents(0, { abandon: true });
	}
});

function substrateOver(fake: AndaFake, mode: string): Substrate {
	const env = {
		ANDA_NEXUS_URL: "http://127.0.0.1:8399",
		SUBSTRATE_ANDA: mode,
		SUBSTRATE_ANDA_RECALL: "off",
		SUBSTRATE_ANDA_LEDGER: "off",
	};
	const substrate = new Substrate(loadConfig(env), {
		index: null,
		greptime: new GreptimeClient({ url: "http://greptime.test", user: "u", password: "p", db: "substrate" }, { fetch: ledgerFetch }),
		andaFetch: fake.fetch,
	});
	opened.push(substrate);
	return substrate;
}

describe("anchor batch Anda mirror (E26)", () => {
	test("a stored anchor note enqueues one formation keyed anchor:<period_start>", async () => {
		const fake = new AndaFake();
		fake.provision("sub-substrate");
		const substrate = substrateOver(fake, "shadow");
		const result = await substrate.emit(anchorNote({}));
		expect(result.stored).toBe(true);
		expect(substrate.andaStats()?.outboxPending).toBe(1);
		await substrate.drainPendingRetains(2000);
		expect(substrate.andaStats()?.outboxPending).toBe(0);
		const observes = fake.requests.filter((request) => request.path === "/kip");
		expect(observes).toHaveLength(1);
		expect(observes[0]?.body).toMatchObject({
			params: {
				space: { id: "sub-substrate" },
				execution: { idempotency_key: `formation:anchor:${PERIOD}` },
				operations: [{ command: expect.stringContaining(ANCHOR_TEXT) }],
			},
		});
	});

	test("a non-anchor note enqueues nothing", async () => {
		const fake = new AndaFake();
		const substrate = substrateOver(fake, "shadow");
		const result = await substrate.emit(anchorNote({ action: "docs.ingest" }));
		expect(result.stored).toBe(true);
		expect(substrate.andaStats()?.outboxPending).toBe(0);
		await substrate.drainPendingRetains(2000);
		expect(fake.requests.filter((request) => request.path === "/kip")).toHaveLength(0);
	});

	test("no Anda wiring means no mirror, and the emit still stores", async () => {
		const fake = new AndaFake();
		const substrate = substrateOver(fake, "off");
		expect(substrate.andaStats()).toBeNull();
		const result = await substrate.emit(anchorNote({}));
		expect(result.stored).toBe(true);
		expect(fake.requests).toHaveLength(0);
	});

	test("a throwing noteWrite never fails the emit", async () => {
		const fake = new AndaFake();
		const substrate = substrateOver(fake, "shadow");
		// Test seam: the private wiring, to inject a throwing noteWrite the emit must survive.
		const seam = substrate as unknown as { andaWiring: { noteWrite(memory: unknown): unknown } };
		seam.andaWiring.noteWrite = () => {
			throw new Error("mirror exploded");
		};
		const result = await substrate.emit(anchorNote({}));
		expect(result.stored).toBe(true);
	});
});
