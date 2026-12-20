/**
 * Reconciliation drills (G19, SPE-52836) at the service seam: each drill over a fake ledger finds the divergence it exists to find and stays quiet on agreement; one that cannot read is not ok;
 * an off subject is not applicable; a divergence is written once per signature.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const GREPTIME = { GREPTIME_URL: "http://greptime.test", GREPTIME_USER: "u", GREPTIME_PASSWORD: "p" };

function make(env: Record<string, string>) {
	const ledger = new FakeLedger();
	const substrate = new Substrate(loadConfig({ ...GREPTIME, ...env }), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}

describe("drills", () => {
	test("a drill whose subject is off is not applicable, not a pass or a failure", async () => {
		const { substrate } = make({});
		const results = await substrate.runDrills();
		expect(results.map((r) => [r.drill, r.applicable, r.ok])).toEqual([["event-outbox", false, true], ["loop-snapshot", false, true], ["consumer-positions", false, true], ["seq-continuity", false, true]]);
		expect(substrate.drillStatus().results).toHaveLength(4);
	});

	test("seq-continuity finds a skipped number inside the window and writes one warning per signature", async () => {
		const { substrate, ledger } = make({ SUBSTRATE_EVENT_SEQ: "on" });
		const base = Date.now() - 600_000;
		const at = (n: number) => new Date(base + n * 1000).toISOString();
		for (const [n, seq] of [[0, 1], [1, 2], [2, 4]] as const) {
			await ledger.insertEvent({ id: `e${n}`, ts: at(n), surface: "omp", kind: "note", summary: `n${n}`, session_id: "s-gap-00001", payload: { _seq: seq }, prev: n === 0 ? null : `h${n - 1}`, hash: `h${n}` } as never);
		}
		const first = (await substrate.runDrills("seq-continuity"))[0];
		expect(first).toMatchObject({ applicable: true, ok: false, checked: 1 });
		expect(first?.divergences).toEqual([{ ref: "s-gap-00001", detail: "expected 3, got 4 at e2" }]);
		const warnings = () => ledger.events.filter((event) => event.session_id === "drills");
		expect(warnings()).toHaveLength(1);
		await substrate.runDrills("seq-continuity");
		expect(warnings()).toHaveLength(1);
	});

	test("seq-continuity agrees on a clean chain", async () => {
		const { substrate, ledger } = make({ SUBSTRATE_EVENT_SEQ: "on" });
		const base = Date.now() - 600_000;
		for (const n of [0, 1, 2]) await ledger.insertEvent({ id: `c${n}`, ts: new Date(base + n * 1000).toISOString(), surface: "omp", kind: "note", summary: `n${n}`, session_id: "s-ok-000001", payload: { _seq: n + 1 }, prev: n === 0 ? null : `k${n - 1}`, hash: `k${n}` } as never);
		expect((await substrate.runDrills("seq-continuity"))[0]).toMatchObject({ applicable: true, ok: true, checked: 1, divergences: [] });
	});

	test("a ledger that cannot be read is a failed drill, never a pass", async () => {
		const { substrate, ledger } = make({ SUBSTRATE_EVENT_SEQ: "on" });
		ledger.failQuery = "ledger down";
		const result = (await substrate.runDrills("seq-continuity"))[0];
		expect(result).toMatchObject({ applicable: true, ok: false });
		expect(result?.error).toBeDefined();
	});

	test("consumer-positions finds a checkpoint whose event is gone from the ledger and passes a healthy one", async () => {
		class Vanishing extends FakeLedger {
			gone = new Set<string>();
			async eventsByIds(ids: string[]): Promise<Array<Record<string, unknown>>> {
				return this.events.filter((event) => ids.includes(event.id) && !this.gone.has(event.id)).map((event) => ({ id: event.id }));
			}
		}
		const ledger = new Vanishing();
		const env = { ...GREPTIME, SUBSTRATE_CONSUMERS: "on", SUBSTRATE_MEMORY_SCOPE_REGISTRY: JSON.stringify({ "graph:search": { kind: "programme", owner: "hermes" } }), SUBSTRATE_MEMORY_SCOPE_GRANTS: JSON.stringify([{ scope: "graph:search", grantee: "omp", access: "read", granted_by: "hermes", granted_at: "2026-12-20T00:00:00.000Z" }]) };
		const substrate = new Substrate(loadConfig(env), { index: null, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		const omp = { surface: "omp", isOperator: false } as const;
		await substrate.registerConsumer(omp, { name: "indexer", programme: "search", purpose: "indexes notes for search" });
		const seed = await substrate.emit({ surface: "hermes", kind: "note", summary: "seed", session_id: "s-pos-00001", payload: {} });
		await substrate.checkpointConsumer(omp, { name: "indexer", cursor: `${seed.event.ts}|${seed.event.id}` });
		expect((await substrate.runDrills("consumer-positions"))[0]).toMatchObject({ applicable: true, ok: true, checked: 1, divergences: [] });
		ledger.gone.add(seed.event.id);
		const found = (await substrate.runDrills("consumer-positions"))[0];
		expect(found).toMatchObject({ ok: false, checked: 1 });
		expect(found?.divergences).toEqual([{ ref: "omp/indexer", detail: "the event its checkpoint names is not in the ledger" }]);
	});
});
