import { describe, expect, test } from "bun:test";
import type { VerifyVerdict } from "../../../service.ts";
import { CHAIN, CHAINS_PER_RUN, chainModule, GRAPHS_PER_RUN, VERIFY_BUDGET_MS } from "./chain.ts";
import { DAY, fakeSql, HOUR, MINUTE, OPERATOR, read, record, SECOND, START, THIRD, world } from "./fixtures.testkit.ts";
import type { PlanesPort } from "./port.ts";
import { DRIFT_REPAIR, driftRepairModule } from "./repair.ts";
import { DELIVERY_RETENTION, deliveryRetentionModule, TABLE_RETENTION, tableRetentionModule } from "./retention.ts";

function chains(count: number) {
	const graphs = Array.from({ length: count }, (_, at) => ({ graph_id: `g${String(at).padStart(2, "0")}`, repo: null }));
	const state = { altered: false, uncovered: 0, checked: [] as string[] };
	const sql = fakeSql((_text, values) => graphs.filter((graph) => graph.graph_id > String(values[0])));
	const substrate = {
		verifyGraph: async (graphId: string) => {
			state.checked.push(graphId);
			const ok = !state.altered;
			return { ok, chain: ok ? { ok } : { ok, brokenAt: "evt-3", reason: "hash differs" }, hours: [], missing: { count: 0, ids: [] }, uncovered: { count: state.uncovered, ids: state.uncovered > 0 ? ["evt-9"] : [] } } as unknown as VerifyVerdict;
		},
	};
	return { ...world([chainModule], { sql, substrate }), state };
}

describe("CF-PLANES-07 chain verification", () => {
	test("a large backlog of graphs is discovered and verified a bounded amount per run", async () => {
		const graphs = Array.from({ length: GRAPHS_PER_RUN + 100 }, (_, at) => ({ graph_id: `g${String(at).padStart(4, "0")}`, repo: null }));
		const checked: string[] = [];
		const sql = fakeSql((_text, values) => graphs.filter((graph) => graph.graph_id > String(values[0])).slice(0, Number(values[1])));
		const verdict = { ok: true, chain: { ok: true }, hours: [], missing: { count: 0, ids: [] }, uncovered: { count: 0, ids: [] } } as unknown as VerifyVerdict;
		const w = world([chainModule], { sql, substrate: { verifyGraph: async (graphId: string) => {
			checked.push(graphId);
			return verdict;
		} } });
		const known = async (): Promise<number> => {
			const rounds = await w.h.query(OPERATOR, CHAIN, "rounds");
			if (!rounds.ok) throw new Error(rounds.error);
			const { checked: done, remaining } = rounds.result as { checked: number; remaining: number };
			return done + remaining;
		};
		await w.h.sweep();
		expect(await known()).toBe(GRAPHS_PER_RUN);
		expect(checked).toHaveLength(CHAINS_PER_RUN);
		await w.h.sweep();
		expect(await known()).toBe(graphs.length);
		expect(new Set(checked).size).toBe(2 * CHAINS_PER_RUN);
	});

	test("slow verifications end a run at its time budget and the rest follow in later runs", async () => {
		const graphs = Array.from({ length: 7 }, (_, at) => ({ graph_id: `g${at}`, repo: null }));
		const checked: string[] = [];
		const sql = fakeSql((_text, values) => graphs.filter((graph) => graph.graph_id > String(values[0])));
		const verdict = { ok: true, chain: { ok: true }, hours: [], missing: { count: 0, ids: [] }, uncovered: { count: 0, ids: [] } } as unknown as VerifyVerdict;
		const w = world([chainModule], {
			sql,
			substrate: {
				verifyGraph: async (graphId: string) => {
					checked.push(graphId);
					w.advance(VERIFY_BUDGET_MS / 3);
					return verdict;
				},
			},
		});
		await w.h.sweep();
		expect(checked).toHaveLength(3);
		await w.h.sweep();
		await w.h.sweep();
		expect(new Set(checked).size).toBe(graphs.length);
	});

	test("an event with no ingest record breaks the chain, and an oversized graph id stops nothing", async () => {
		const sql = fakeSql((_text, values) => [{ graph_id: `!${"x".repeat(300)}`, repo: null }, { graph_id: "g00", repo: null }].filter((graph) => graph.graph_id > String(values[0])));
		const verdict = { ok: false, chain: { ok: true }, hours: [], missing: { count: 0, ids: [] }, uncovered: { count: 1, ids: ["evt-9"] } } as unknown as VerifyVerdict;
		const w = world([chainModule], { sql, substrate: { verifyGraph: async () => verdict } });
		await w.h.sweep();
		expect(await read(w.h, CHAIN, "g00")).toMatchObject({ state: "broken", data: { firstBadEventId: "evt-9" } });
	});

	test("Given an event altered in the ledger store of an idle graph, when the rotation reaches it, then it is broken and a warning is emitted.", async () => {
		const w = chains(1);
		await w.h.sweep();
		expect((await read(w.h, CHAIN, "g00")).state).toBe("verified");
		w.state.altered = true;
		w.advance(DAY + HOUR);
		await w.h.sweep();
		expect((await read(w.h, CHAIN, "g00")).state).toBe("broken");
		expect(w.appended).toMatchObject([{ kind: "warning", action: "planes.chain.broken" }]);
	});

	test("Given more graphs than one run can check, when runs repeat across a restart, then each is checked before any is checked twice.", async () => {
		const w = chains(25);
		await w.h.sweep();
		w.advance(DAY + HOUR);
		await w.h.sweep();
		expect(new Set(w.state.checked.slice(0, 25)).size).toBe(25);
		expect(w.state.checked.length).toBeGreaterThan(25);
	});
});

function drift() {
	const state = { present: false, superseded: false, applied: 0 };
	const port: PlanesPort = {
		drift: {
			inspect: async () => ({ holds: !state.present }),
			apply: async () => {
				state.applied += 1;
				state.present = true;
				return "applied";
			},
		},
	};
	const substrate = { index: { readEntry: async () => (state.superseded ? { id: "m1", superseded_by: "forgotten:x" } : { id: "m1" }) } };
	const w = world([driftRepairModule], { port, substrate });
	const create = async () => record(await w.h.create(OPERATOR, DRIFT_REPAIR, { entryId: "m1", documentId: "d1", bank: "notes", code: "index_entry_missing_in_plane" }));
	return { ...w, state, create };
}

describe("CF-PLANES-08 online drift repair", () => {
	test("Given a missing document, when repaired on a live server, then it is retained through the queue and verified.", async () => {
		const w = drift();
		const repair = await w.create();
		await w.h.sweep();
		expect(w.state.applied).toBe(1);
		expect((await read(w.h, DRIFT_REPAIR, repair.key)).state).toBe("verified");
	});

	test("Given a forget lands while the repair is queued, when it runs, then it is skipped and the forgotten text is not recreated.", async () => {
		const w = drift();
		const repair = await w.create();
		record(await w.h.features.act(DRIFT_REPAIR, repair.key, "queue"));
		w.state.superseded = true;
		await w.h.sweep();
		expect((await read(w.h, DRIFT_REPAIR, repair.key)).state).toBe("skipped");
		expect(w.state.applied).toBe(0);
		expect(w.state.present).toBe(false);
	});
});

function delivery() {
	const rows = [
		{ at: START - 40 * DAY, published: true },
		{ at: START - 40 * DAY, published: true },
		{ at: START - 40 * DAY, published: false },
	];
	const port: PlanesPort = {
		outbox: {
			horizonSeconds: () => 3600,
			count: async (_table, cutoff) => {
				const old = rows.filter((row) => row.at < Date.parse(cutoff));
				return { eligible: old.filter((row) => row.published).length, pendingKept: old.filter((row) => !row.published).length };
			},
			removeBatch: async (_table, cutoff, limit) => {
				let removed = 0;
				for (let at = rows.length - 1; at >= 0 && removed < limit; at -= 1) {
					const row = rows[at];
					if (row === undefined || !row.published || row.at >= Date.parse(cutoff)) continue;
					rows.splice(at, 1);
					removed += 1;
				}
				return removed;
			},
		},
	};
	return { ...world([deliveryRetentionModule], { port }), rows };
}

describe("CF-PLANES-09 delivery row retention", () => {
	test("Given old published rows and old pending rows, when applied, then only published rows are removed and pending ones are counted as kept.", async () => {
		const w = delivery();
		const plan = record(await w.h.create(OPERATOR, DELIVERY_RETENTION, { table: "fabric_outbox", cutoff: new Date(START - 30 * DAY).toISOString() }));
		record(await w.h.act(OPERATOR, DELIVERY_RETENTION, plan.key, "approve"));
		await w.h.sweep();
		expect(await read(w.h, DELIVERY_RETENTION, plan.key)).toMatchObject({ state: "completed", data: { removed: 2, pendingKept: 1 } });
		expect(w.rows.map((row) => row.published)).toEqual([false]);
	});

	test("Given a cutoff shorter than the gap repair lookback, when planned, then it is refused so no event is announced twice.", async () => {
		const w = delivery();
		const plan = record(await w.h.create(OPERATOR, DELIVERY_RETENTION, { table: "fabric_outbox", cutoff: new Date(START - MINUTE).toISOString() }));
		expect((await read(w.h, DELIVERY_RETENTION, plan.key)).state).toBe("refused");
		expect(w.rows).toHaveLength(3);
	});
});

function tables() {
	const names = ["event_log"];
	const sql = fakeSql((text) => {
		if (text.includes("information_schema.tables")) return names.map((table_name) => ({ table_name }));
		if (text.includes("information_schema.columns")) return [];
		return [{ rows: 4, oldest: null }];
	});
	return { ...world([tableRetentionModule], { sql }), names };
}

describe("CF-PLANES-10 table retention declarations", () => {
	test("Given a new migration adds a table, when the sweep lists tables, then it appears as undeclared.", async () => {
		const w = tables();
		await w.h.sweep();
		w.names.push("recall_issues");
		w.advance(DAY);
		await w.h.sweep();
		expect((await read(w.h, TABLE_RETENTION, "table/recall_issues")).state).toBe("undeclared");
	});

	test("Given two operators accept different proposals at once, when both submit, then one wins and the other gets a conflict.", async () => {
		const w = tables();
		await w.h.sweep();
		const proposal = { policy: "permanent", horizonDays: null };
		record(await w.h.act(OPERATOR, TABLE_RETENTION, "table/event_log", "propose", proposal));
		const outcomes = await Promise.all([SECOND, THIRD].map((actor) => w.h.act(actor, TABLE_RETENTION, "table/event_log", "accept", proposal)));
		expect(outcomes.map((outcome) => (outcome.ok ? "won" : outcome.code)).sort()).toEqual(["dataplane.conflict", "won"]);
	});
});
