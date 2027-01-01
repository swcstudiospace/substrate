import { describe, expect, test } from "bun:test";
import { merkleRootHex } from "@substrate/ledger";
import type { Substrate } from "../../../service.ts";
import { testHarness } from "../../engine/testing.ts";
import { runRoot } from "./runroot.ts";
import { agent, clock, ledgerEvent, T0 } from "./testkit.ts";

const ID = "CF-SWARM-13";
const host = agent("omp");

function setup(options: { hourStatus?: "anchored" | "unverified"; rootWriter?: string; filler?: number } = {}) {
	const gates = ["g1", "g2", "g3"].map((id) => ledgerEvent(id, { graph_id: "run-1", payload: { action: "swarm.gate.passed", evidence: id } }));
	const root = merkleRootHex(gates.map((event) => event.hash));
	const appended = ledgerEvent("evt-root", { graph_id: "run-1", surface: "substrate", payload: { action: "swarm.run.root", root, substrate_writer: options.rootWriter ?? "server" } });
	/* Newer than the gates and the root, so one page of the run holds none of them. */
	const filler = Array.from({ length: options.filler ?? 0 }, (_, n) => ledgerEvent(`f${n}`, { graph_id: "run-1", ts: new Date(T0 + 1000).toISOString() }));
	const hourRoot = merkleRootHex([appended.hash]);
	const note = ledgerEvent("evt-anchor", {
		surface: "substrate",
		session_id: "anchor:2027-03-01T10",
		payload: { action: "anchor", runtime: "anchor", period_start: "2027-03-01T10:00:00.000Z", root: hourRoot, tx_sig: "sig-1" },
	});
	const substrate = {
		index: { getGraph: async () => ({ nodes: [{ state: "completed" }] }) } as unknown as Substrate["index"],
		emit: async () => ({ stored: true }) as Awaited<ReturnType<Substrate["emit"]>>,
		hourDigest: async () => ({ period_start: "2027-03-01T10:00:00.000Z", period_end: "2027-03-01T11:00:00.000Z", event_count: 1, root: hourRoot, memo: null, event_ids: [appended.id] }),
		verifyGraph: async () =>
			({ hours: [{ period_start: "2027-03-01T10:00:00.000Z", status: options.hourStatus ?? "anchored", root: hourRoot, tx_sig: "sig-1" }] }) as Awaited<ReturnType<Substrate["verifyGraph"]>>,
	};
	const h = testHarness([runRoot], { now: clock(T0 + 2 * 3_600_000).now, substrate, ledger: [...gates, appended, ...filler, note] });
	return { h, gates, key: `run-1:${root}`, input: { runId: "run-1", root }, note };
}

async function anchored(options: Parameters<typeof setup>[0] = {}) {
	const world = setup(options);
	await world.h.create(host, ID, world.input);
	await world.h.observe(world.note);
	return world;
}

describe(ID, () => {
	test("Given a finished run, when the hour is anchored, then each gate evidence leaf verifies against the memo root.", async () => {
		const { h, key } = await anchored();
		expect((await h.features.get(ID, key))?.state).toBe("anchored");
		const verdict = await h.query(host, ID, "verify", { key });
		expect(verdict.ok && verdict.result).toEqual({ verified: true, status: "anchored", failures: [] });
	});

	test("a run with more events than one page still seals and verifies", async () => {
		const { h, key } = await anchored({ filler: 600 });
		expect((await h.features.get(ID, key))?.state).toBe("anchored");
		const verdict = await h.query(host, ID, "verify", { key });
		expect(verdict.ok && verdict.result).toMatchObject({ verified: true });
	});

	test("an anchor note whose hour the chain does not confirm anchors nothing", async () => {
		const { h, key } = await anchored({ hourStatus: "unverified" });
		expect((await h.features.get(ID, key))?.state).toBe("submitted");
	});

	test("a root event a client wrote is not the server's submission", async () => {
		const { h, key } = await anchored({ rootWriter: "omp" });
		expect((await h.features.get(ID, key))?.state).not.toBe("anchored");
	});

	test("Given a leaf is altered later, when verified, then the proof fails.", async () => {
		const { h, key, gates } = await anchored();
		const altered = gates[1];
		if (altered === undefined) throw new Error("missing fixture");
		altered.payload["evidence"] = "forged";
		const verdict = await h.query(host, ID, "verify", { key });
		expect(verdict.ok && verdict.result).toMatchObject({ verified: false, failures: [{ eventId: "g2" }] });
	});
});
