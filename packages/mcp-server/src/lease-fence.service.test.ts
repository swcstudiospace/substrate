/**
 * Lease fencing (F23, SPE-51541) through the MCP tools: `graph_fence` and the optional `fence` on `events_emit`, over an index that answers one node's lease.
 * Off refuses a fenced emit; shadow stamps and always stores; enforce refuses a stale fence and stores nothing; an unfenced emit is unchanged in every mode.
 */
import { describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import type { IndexStore } from "./index-store.ts";
import { Substrate } from "./service.ts";
import { connect, FakeLedger } from "./session-rollback.testkit.ts";

const FUTURE = new Date(Date.now() + 10 * 60_000).toISOString();
const PAST = new Date(Date.now() - 60_000).toISOString();

function world(mode: string | undefined, node: Record<string, unknown> | null) {
	const ledger = new FakeLedger();
	const index = { readNode: async () => node, readGraph: async () => null } as unknown as IndexStore;
	const env: Record<string, string> = mode === undefined ? {} : { SUBSTRATE_LEASE_FENCE: mode };
	const substrate = new Substrate(loadConfig(env), { index, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
	return { substrate, ledger };
}
const heldNode = (over: Record<string, unknown> = {}) => ({ graph_id: "g-1", node_id: "n-1", state: "claimed", claimed_by: "omp", claim_session: "s-1", lease_id: "lease-secret", claimed_at: PAST, lease_heartbeat_at: PAST, lease_expires_at: FUTURE, lease_epoch: 3, ...over });
const emitArgs = (fence?: Record<string, unknown>) => ({ kind: "note", summary: "did a thing", session_id: "s-1", graph_id: "g-1", node_id: "n-1", ...(fence === undefined ? {} : { fence }) });

describe("graph_fence", () => {
	test("off answers lease-fence.disabled; on, the holder is current and a stale epoch is stale; a lease id is never returned", async () => {
		const off = await connect(world(undefined, heldNode()).substrate, "omp");
		expect((await off.call("graph_fence", { graph_id: "g-1", node_id: "n-1", session_id: "s-1", epoch: 3 })).json).toMatchObject({ error: "lease-fence.disabled" });
		const on = await connect(world("shadow", heldNode()).substrate, "omp");
		const current = await on.call("graph_fence", { graph_id: "g-1", node_id: "n-1", session_id: "s-1", epoch: 3 });
		expect(current.json).toMatchObject({ ok: true, fence: "current", epoch: 3, holder: { surface: "omp", session_id: "s-1" } });
		const stale = await on.call("graph_fence", { graph_id: "g-1", node_id: "n-1", session_id: "s-1", epoch: 2 });
		expect(stale.json).toMatchObject({ fence: "stale", reason: "epoch-stale", epoch: 3, presented_epoch: 2 });
		expect(current.text + stale.text).not.toContain("lease-secret");
	});
	test("an unknown node is not-found", async () => {
		const harness = await connect(world("enforce", null).substrate, "omp");
		expect((await harness.call("graph_fence", { graph_id: "g-1", node_id: "nope", session_id: "s-1", epoch: 0 })).json).toMatchObject({ error: "not-found" });
	});
});

describe("events_emit with a fence", () => {
	test("off: an unfenced emit is stored untouched; a fenced one is refused and stores nothing", async () => {
		const { substrate, ledger } = world(undefined, heldNode());
		const harness = await connect(substrate, "omp");
		expect((await harness.call("events_emit", emitArgs())).json).toMatchObject({ stored: true });
		expect(ledger.events).toHaveLength(1);
		expect(ledger.events[0]?.payload["lease_fence"]).toBeUndefined();
		const fenced = await harness.call("events_emit", emitArgs({ epoch: 3 }));
		expect(fenced).toMatchObject({ isError: true, json: { stored: false, error: "lease-fence.disabled" } });
		expect(ledger.events).toHaveLength(1);
	});

	test("shadow: a current fence is stamped; a stale one is stored too, stamped with its verdict and reported as would_refuse", async () => {
		const { substrate, ledger } = world("shadow", heldNode());
		const harness = await connect(substrate, "omp");
		expect((await harness.call("events_emit", emitArgs({ epoch: 3 }))).json).toMatchObject({ stored: true, fence: { verdict: "current", would_refuse: false } });
		expect((await harness.call("events_emit", emitArgs({ epoch: 2 }))).json).toMatchObject({ stored: true, fence: { verdict: "epoch-stale", would_refuse: true } });
		expect(ledger.events.map((event) => event.payload["lease_fence"])).toEqual([{ epoch: 3, verdict: "current" }, { epoch: 2, verdict: "epoch-stale" }]);
	});

	test("enforce: a stale fence stores nothing and names the node's epoch and holder; a current fence is stored; the server's stamp overrides a caller-supplied one", async () => {
		const { substrate, ledger } = world("enforce", heldNode({ lease_epoch: 5 }));
		const harness = await connect(substrate, "omp");
		const stale = await harness.call("events_emit", emitArgs({ epoch: 4 }));
		expect(stale).toMatchObject({ isError: true, json: { stored: false, error: "fence.stale", reason: "epoch-stale", epoch: 5, presented_epoch: 4, holder: { surface: "omp" } } });
		expect(stale.text).not.toContain("lease-secret");
		expect(ledger.events).toHaveLength(0);
		const ok = await harness.call("events_emit", { ...emitArgs({ epoch: 5 }), payload: { lease_fence: { epoch: 99, verdict: "forged" }, note: "x" } });
		expect(ok.json).toMatchObject({ stored: true });
		expect(ledger.events[0]?.payload["lease_fence"]).toEqual({ epoch: 5, verdict: "current" });
		expect(ledger.events[0]?.payload["note"]).toBe("x");
	});

	test("enforce: a fence without a session, and an index that cannot answer, are refused; a lapsed lease is stale; an unfenced emit is unchanged", async () => {
		const harness = await connect(world("enforce", heldNode()).substrate, "omp");
		expect((await harness.call("events_emit", { kind: "note", summary: "x", graph_id: "g-1", node_id: "n-1", fence: { epoch: 3 } })).json).toMatchObject({ error: "fence.invalid" });
		const unreadable = world("enforce", null);
		const down = await connect(unreadable.substrate, "omp");
		expect((await down.call("events_emit", emitArgs({ epoch: 3 }))).json).toMatchObject({ error: "fence.unavailable" });
		expect(unreadable.ledger.events).toHaveLength(0);
		const lapsed = world("enforce", heldNode({ lease_expires_at: PAST }));
		const lapsedHarness = await connect(lapsed.substrate, "omp");
		expect((await lapsedHarness.call("events_emit", emitArgs({ epoch: 3 }))).json).toMatchObject({ error: "fence.stale", reason: "expired" });
		expect((await lapsedHarness.call("events_emit", emitArgs())).json).toMatchObject({ stored: true });
		expect(lapsed.ledger.events).toHaveLength(1);
	});

	test("another surface's token is not-holder whatever epoch it presents", async () => {
		const { substrate, ledger } = world("enforce", heldNode());
		const harness = await connect(substrate, "muse");
		expect((await harness.call("events_emit", emitArgs({ epoch: 3 }))).json).toMatchObject({ error: "fence.stale", reason: "not-holder" });
		expect(ledger.events).toHaveLength(0);
	});
});
