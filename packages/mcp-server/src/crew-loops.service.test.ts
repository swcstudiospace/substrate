/**
 * Multi-agent loop crews (F34, SPE-51552) through the real lease index: phases are ordinary graph nodes claimed with the ordinary lease, and the gates sit on
 * `graph_claim`. The ledger is a fake that answers the seam's evidence reads. Skipped unless a database is given:
 *
 *     SUBSTRATE_TEST_PG_URL=postgres://… bun test crew-loops.service
 */
import { SQL } from "bun";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { loadConfig } from "./config.ts";
import type { GreptimeClient } from "./greptime.ts";
import { IndexStore } from "./index-store.ts";
import { Substrate } from "./service.ts";
import { FakeLedger } from "./session-rollback.testkit.ts";

const PG_URL = process.env.SUBSTRATE_TEST_PG_URL?.trim();
const RUN = Date.now().toString(36);
const describeLive = PG_URL ? describe : describe.skip;
const KEY = { SUBSTRATE_HANDOFF_KEY: "a-test-signing-key", SUBSTRATE_HANDOFF_KEY_ID: "k1" };
const REGISTRY = JSON.stringify({ omp: { capabilities: ["shell", "browser"] }, muse: { capabilities: ["shell"] } });

describeLive("loop crews against a live index", () => {
	let index: IndexStore;
	let raw: SQL;
	const graphs: string[] = [];
	const make = (env: Record<string, string> = {}) => {
		const ledger = new FakeLedger();
		// handoffAck replays a graph's packets through the full read.
		Object.assign(ledger, { readEvents: async (column: "session_id" | "graph_id", value: string) => ledger.events.filter((event) => event[column] === value).map((event) => ({ ...event, ts: Date.parse(event.ts), payload: JSON.stringify(event.payload), step: null })) });
		const substrate = new Substrate(loadConfig({ SUBSTRATE_PG_URL: PG_URL as string, ...KEY, ...env }), { index, greptime: ledger as unknown as GreptimeClient, steering: { history: null, liveSessions: null } });
		return { substrate, ledger };
	};
	let n = 0;
	const graphId = () => {
		n += 1;
		const id = `ut-crew-${RUN}-${n}`;
		graphs.push(id);
		return id;
	};
	beforeAll(async () => {
		index = new IndexStore(PG_URL as string);
		raw = new SQL(PG_URL as string);
		await index.migrate();
	}, 120_000);
	afterAll(async () => {
		for (const id of graphs) await raw`delete from graph_index where graph_id = ${id}`.catch(() => undefined);
		await raw.end().catch(() => undefined);
		await index.close().catch(() => undefined);
	});

	/** omp claims and completes the upstream node, then hands off to `to`. */
	async function upstreamDone(substrate: Substrate, graph: string, node: string, to: "muse" | "hermes", over: { dod?: string[] } = {}) {
		const claim = await substrate.claimNode(graph, node, "omp", "s-omp", "omp");
		expect(claim.claimed).toBe(true);
		const sent = await substrate.handoff({ to: { surface: to, session_id: null }, goal: "carry on", graph_id: graph, node_id: node, dod: over.dod ?? ["tests pass"], from: { surface: "omp", session_id: "s-omp" } });
		expect(sent.stored).toBe(true);
		const done = await substrate.completeNode(graph, node, { lease_id: claim.lease.lease_id }, "omp");
		expect(done.completed).toBe(true);
		return sent;
	}

	test("off: the tools answer disabled and a claim on a phase node is exactly what it was", async () => {
		const { substrate } = make();
		const g = graphId();
		expect((await substrate.crewDeclare("omp", { graph_id: g, loop: "l1", phases: ["plan", "execute"] })).body).toMatchObject({ error: "crew-loops-disabled" });
		expect((await substrate.crewStatus("omp", { graph_id: g })).status).toBe(503);
		await substrate.registerGraph({ graph_id: g, nodes: [{ node_id: "l1/plan" }, { node_id: "l1/execute" }], edges: [{ from_node: "l1/execute", to_node: "l1/plan", kind: "requires" }] });
		await substrate.claimNode(g, "l1/plan", "omp", "s-omp", "omp").then((c) => substrate.completeNode(g, "l1/plan", { lease_id: c.lease.lease_id }, "omp"));
		const claim = await substrate.claimNode(g, "l1/execute", "muse", "s-muse", "muse");
		expect(claim.claimed).toBe(true);
		expect(claim.crew).toBeUndefined();
	});

	test("crew_declare registers phase nodes and requires edges, idempotently, and refuses a bad plan", async () => {
		const { substrate } = make({ SUBSTRATE_CREW_LOOPS: "shadow" });
		const g = graphId();
		const declared = await substrate.crewDeclare("omp", { graph_id: g, loop: "l1", phases: ["plan", "execute", "verify"] });
		expect(declared).toMatchObject({ status: 200, body: { ok: true, nodes: ["l1/plan", "l1/execute", "l1/verify"], edges: 2 } });
		expect((await substrate.crewDeclare("omp", { graph_id: g, loop: "l1", phases: ["plan", "execute", "verify"] })).status).toBe(200);
		const view = await index.getGraph(g);
		expect(view?.edges.filter((edge) => edge.kind === "requires")).toHaveLength(2);
		expect((await substrate.crewDeclare("omp", { graph_id: g, loop: "l1", phases: ["verify", "plan"] })).status).toBe(400);
	});

	test("enforce: a downstream phase cannot be claimed without a handoff packet addressed to the claimant; the right receiver crosses; another surface is wrong-receiver", async () => {
		const { substrate } = make({ SUBSTRATE_CREW_LOOPS: "enforce" });
		const g = graphId();
		await substrate.crewDeclare("omp", { graph_id: g, loop: "l1", phases: ["plan", "execute"] });
		const open = await substrate.claimNode(g, "l1/execute", "muse", "s-muse", "muse");
		expect(open).toMatchObject({ claimed: false, reason: "prerequisite-open" });
		await upstreamDone(substrate, g, "l1/plan", "muse");
		const wrong = await substrate.claimNode(g, "l1/execute", "hermes", "s-h", "hermes");
		expect(wrong).toMatchObject({ claimed: false, reason: "crew-seam-wrong-receiver", crew: { reasons: ["crew-seam-wrong-receiver"] } });
		expect(JSON.stringify(wrong)).not.toContain("lease_id\":\"lease");
		const right = await substrate.claimNode(g, "l1/execute", "muse", "s-muse", "muse");
		expect(right.claimed).toBe(true);
		const status = await substrate.crewStatus("muse", { graph_id: g });
		const execute = (status.body.phases as Array<{ node_id: string; holder: { surface: string } | null; seams: Array<{ status: string }> }>).find((p) => p.node_id === "l1/execute");
		expect(execute?.holder?.surface).toBe("muse");
		expect(execute?.seams[0]?.status).toBe("met");
	});

	test("enforce: no packet is refused crew-seam-no-packet; a packet with no Definition of Done is contract-gaps; an unsigned deployment verifies nothing", async () => {
		const { substrate } = make({ SUBSTRATE_CREW_LOOPS: "enforce" });
		const g = graphId();
		await substrate.crewDeclare("omp", { graph_id: g, loop: "l1", phases: ["plan", "execute"] });
		const claim = await substrate.claimNode(g, "l1/plan", "omp", "s-omp", "omp");
		await substrate.completeNode(g, "l1/plan", { lease_id: claim.lease.lease_id }, "omp");
		expect(await substrate.claimNode(g, "l1/execute", "muse", "s-muse", "muse")).toMatchObject({ claimed: false, reason: "crew-seam-no-packet" });
		const gaps = graphId();
		await substrate.crewDeclare("omp", { graph_id: gaps, loop: "l1", phases: ["plan", "execute"] });
		await upstreamDone(substrate, gaps, "l1/plan", "muse", { dod: [] });
		expect(await substrate.claimNode(gaps, "l1/execute", "muse", "s-muse", "muse")).toMatchObject({ claimed: false, reason: "crew-seam-contract-gaps" });
		const unsigned = make({ SUBSTRATE_CREW_LOOPS: "enforce", SUBSTRATE_HANDOFF_KEY: "", SUBSTRATE_HANDOFF_KEY_ID: "" });
		const u = graphId();
		await unsigned.substrate.crewDeclare("omp", { graph_id: u, loop: "l1", phases: ["plan", "execute"] });
		await upstreamDone(unsigned.substrate, u, "l1/plan", "muse");
		expect(await unsigned.substrate.claimNode(u, "l1/execute", "muse", "s-muse", "muse")).toMatchObject({ claimed: false, reason: "crew-seam-packet-unverified" });
	});

	test("shadow: the claim is granted and says what would have refused; with handoff v2 on, the acknowledgement is part of the contract", async () => {
		const shadow = make({ SUBSTRATE_CREW_LOOPS: "shadow" });
		const g = graphId();
		await shadow.substrate.crewDeclare("omp", { graph_id: g, loop: "l1", phases: ["plan", "execute"] });
		const claim = await shadow.substrate.claimNode(g, "l1/plan", "omp", "s-omp", "omp");
		await shadow.substrate.completeNode(g, "l1/plan", { lease_id: claim.lease.lease_id }, "omp");
		const granted = await shadow.substrate.claimNode(g, "l1/execute", "muse", "s-muse", "muse");
		expect(granted).toMatchObject({ claimed: true, crew: { would_refuse: true, reasons: ["crew-seam-no-packet"] } });

		const v2 = make({ SUBSTRATE_CREW_LOOPS: "enforce", SUBSTRATE_HANDOFF_V2: "on" });
		const h = graphId();
		await v2.substrate.crewDeclare("omp", { graph_id: h, loop: "l1", phases: ["plan", "execute"] });
		const sent = await upstreamDone(v2.substrate, h, "l1/plan", "muse");
		expect(await v2.substrate.claimNode(h, "l1/execute", "muse", "s-muse", "muse")).toMatchObject({ claimed: false, reason: "crew-seam-unacked" });
		expect((await v2.substrate.handoffAck("muse", { graph_id: h, handoff_id: sent.packet.handoff_id })).status).toBe(200);
		expect((await v2.substrate.claimNode(h, "l1/execute", "muse", "s-muse", "muse")).claimed).toBe(true);
	});

	test("enforce: a phase's declared capabilities gate the claim whatever F6's own mode, and a heartbeating holder is never re-gated", async () => {
		const env = { SUBSTRATE_CREW_LOOPS: "enforce", SUBSTRATE_CAPABILITY_REGISTRY: REGISTRY, SUBSTRATE_CREW_PHASE_REQUIRES: JSON.stringify({ plan: ["browser"] }) };
		const { substrate } = make(env);
		const g = graphId();
		await substrate.crewDeclare("omp", { graph_id: g, loop: "l1", phases: ["plan", "execute"] });
		expect(await substrate.claimNode(g, "l1/plan", "muse", "s-muse", "muse")).toMatchObject({ claimed: false, reason: "crew-capability-mismatch", crew: { detail: { missing: ["browser"], eligible: ["omp"] } } });
		const mine = await substrate.claimNode(g, "l1/plan", "omp", "s-omp", "omp");
		expect(mine.claimed).toBe(true);
		const drifted = make({ ...env, SUBSTRATE_CREW_PHASE_REQUIRES: JSON.stringify({ plan: ["browser", "gpu"] }) });
		expect((await drifted.substrate.claimNode(g, "l1/plan", "omp", "s-omp", "omp")).claimed).toBe(true);
		expect(() => make({ SUBSTRATE_CREW_PHASE_REQUIRES: '{"deploy":["x"]}' })).toThrow(/SUBSTRATE_CREW_PHASE_REQUIRES/);
	});
});
