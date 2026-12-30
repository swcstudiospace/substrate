import { describe, expect, test } from "bun:test";
import type { Report } from "../../reconcile.ts";
import { PlaneSuspensions } from "../features/planes/suspension.ts";
import { createPlanesPort, type PlanesPortDeps, readSigners, reconcileRunOf, suspendableFetch } from "./planes-port.ts";

const report = (truncated: boolean): Report => ({
	schema: "substrate.reconcile.report.v1",
	generated_at: "2026-12-28T12:00:00.000Z",
	window_hours: 24,
	counts: {},
	truncated: { "index.holds": truncated },
	unchecked_memory_rows: 0,
	unchecked_layers: [],
	findings: [{ comparison: "lease", key: "g/n", detail: "held in one store only" }],
	clean: false,
	first: { lease: null, memory: null, generation: null },
});

describe("planes port", () => {
	test("a truncated reconcile run is not complete, so it resolves nothing", () => {
		expect(reconcileRunOf(report(false), 24)).toMatchObject({ complete: true, windowStart: "2026-12-27T12:00:00.000Z" });
		expect(reconcileRunOf(report(true), 24)).toMatchObject({ complete: false });
	});

	test("old memory rows and an off cache do not hold a run incomplete", () => {
		const off: Report = { ...report(false), unchecked_memory_rows: 9, unchecked_layers: ["cache"], truncated: { "index.holds": false, "cache.gen:graph": true } };
		expect(reconcileRunOf(off, 24)).toMatchObject({ complete: true, comparisons: ["lease", "memory"] });
	});

	test("only a plane whose writes consult the suspension can be suspended", () => {
		const up = async () => true;
		const port = createPlanesPort({ hindsight: () => null, readCopies: {}, index: null, sql: null, probes: () => ({ lightrag: up, qdrant: up }) } as unknown as PlanesPortDeps);
		expect(["lightrag", "qdrant", "nats"].map((plane) => port.suspension?.classify(plane))).toEqual(["derived", "ungated", "unconfigured"]);
	});

	test("a suspended plane refuses writes and still answers reads", async () => {
		const suspensions = new PlaneSuspensions();
		suspensions.suspended = (plane) => plane === "hindsight";
		suspensions.call = async () => ({ skipped: true });
		const sent: string[] = [];
		const fetching = suspendableFetch(
			"hindsight",
			async (input) => {
				sent.push(String(input));
				return new Response("{}");
			},
			suspensions,
		);
		await expect(fetching("http://plane/v1/default/banks/a/memories", { method: "POST" })).rejects.toThrow("suspended");
		await fetching("http://plane/v1/default/banks/a/memories/recall", { method: "POST" });
		expect(sent).toEqual(["http://plane/v1/default/banks/a/memories/recall"]);
	});

	test("a signer whose RPC does not answer is left out", async () => {
		const signers = await readSigners({
			solana: { pubkey: "So1", rpcUrl: "http://sol" },
			evm: { addresses: ["0xabc"], rpcUrl: "http://evm" },
			rpcFetch: async (input) => (String(input) === "http://sol" ? Response.json({ result: { value: 12 } }) : new Response("{}", { status: 503 })),
		});
		expect(signers).toEqual([{ chain: "solana", publicKey: "So1", balance: "12", sendCost: "5000" }]);
	});
});
