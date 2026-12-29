import { describe, expect, test } from "bun:test";
import { contentHash } from "../../../memory-write.ts";
import type { DrillResult } from "../../../drills.ts";
import type { MemoryEntry } from "../../../types.ts";
import { actions, DAY, fakeSql, HOUR, ledgerEvent, OPERATOR, read, record, SECOND, START, world } from "./fixtures.testkit.ts";
import type { PlanesPort, ReconcileRunResult } from "./port.ts";
import { COVERAGE, coverageModule, DISCREPANCY, discrepancyModule, recordDrillRuns } from "./reconcile.ts";
import { ATTESTATION, attestationModule, ATTESTATIONS_PER_RUN, LEASE_REPAIR, leaseRepairModule } from "./repair.ts";

interface Listed {
	readonly key: string;
	readonly state: string;
	readonly firstRunAt: string;
	readonly runsSeen: number;
}

function register() {
	const next = { source: "reconcile", complete: true, keys: ["g1/n1"] };
	const state: { at: () => number } = { at: () => START };
	const port: PlanesPort = {
		reconcile: async (): Promise<ReconcileRunResult> => ({
			source: next.source,
			at: new Date(state.at()).toISOString(),
			complete: next.complete,
			comparisons: ["lease"],
			findings: next.keys.map((key) => ({ comparison: "lease", key, detail: "holders differ" })),
		}),
	};
	const drills: DrillResult[] = [];
	const reconciled = discrepancyModule.sweep;
	const w = world(
		[
			{
				...discrepancyModule,
				sweep: {
					everySeconds: 3600,
					run: async (context) => {
						await reconciled?.run(context);
						await recordDrillRuns(context, drills.splice(0));
					},
				},
			},
		],
		{ port },
	);
	state.at = w.now;
	const run = async () => {
		w.advance(HOUR);
		await w.h.sweep();
	};
	const listed = async (): Promise<Listed[]> => {
		const outcome = await w.h.query(OPERATOR, DISCREPANCY, "findings", {});
		if (!outcome.ok) throw new Error(outcome.error);
		return (outcome.result as { findings: Listed[] }).findings;
	};
	return { ...w, next, run, listed, drills };
}

const first = new Date(START + HOUR).toISOString();

describe("CF-PLANES-03 discrepancy register", () => {
	test("Given a drifted lease seen by three runs, when listed, then one record shows its first run and three sightings.", async () => {
		const w = register();
		await w.run();
		await w.run();
		await w.run();
		expect(await w.listed()).toMatchObject([{ key: "lease/g1/n1", firstRunAt: first, runsSeen: 3 }]);
	});

	test("Given a drill divergence and then a server restart, when listed, then it is still open with its first-seen time.", async () => {
		const w = register();
		w.next.keys = [];
		w.drills.push({ drill: "consumer-positions", ok: false, applicable: true, checked: 1, divergences: [{ ref: "omp/brief", detail: "behind" }], at: first });
		await w.run();
		// After a restart only the scheduled reconcile runs, which never judged the drill's finding.
		await w.run();
		expect(await w.listed()).toMatchObject([{ key: "consumer-positions/omp/brief", state: "open", firstRunAt: first }]);
		// The same drill, clean, resolves it.
		w.drills.push({ drill: "consumer-positions", ok: true, applicable: true, checked: 1, divergences: [], at: new Date(START + 3 * HOUR).toISOString() });
		await w.run();
		expect((await read(w.h, DISCREPANCY, "consumer-positions/omp/brief")).state).toBe("resolved");
	});

	test("Given a truncated run that does not return the key, when it completes, then the record stays open.", async () => {
		const w = register();
		await w.run();
		w.next.complete = false;
		w.next.keys = [];
		await w.run();
		expect((await read(w.h, DISCREPANCY, "lease/g1/n1")).state).toBe("open");
	});

	test("Given a resolved key that drifts again, when the next run finds it, then the same record reopens.", async () => {
		const w = register();
		await w.run();
		w.next.keys = [];
		await w.run();
		expect((await read(w.h, DISCREPANCY, "lease/g1/n1")).state).toBe("resolved");
		w.next.keys = ["g1/n1"];
		await w.run();
		expect(await w.listed()).toMatchObject([{ state: "reopened", firstRunAt: first }]);
		expect(actions(w.h)).toContain("planes.discrepancy.reopened");
	});
});

function lease(afterAppend?: () => void) {
	const row = { graph_id: "g1", node_id: "n1", claimed_by: null as string | null, claim_session: null as string | null, lease_epoch: 1 };
	const ledger = [ledgerEvent("claim-1", START - HOUR, { kind: "claim", graph_id: "g1", node_id: "n1", payload: { action: "granted", lease_epoch: 1 } })];
	const substrate = { index: { reconcileHolds: async () => [{ ...row }] } };
	const w = world([leaseRepairModule], { substrate, ledger, ...(afterAppend === undefined ? {} : { afterAppend }) });
	const propose = async () => record(await w.h.create(OPERATOR, LEASE_REPAIR, { graphId: "g1", nodeId: "n1", leaseEpoch: 1 }));
	return { ...w, row, propose };
}

describe("CF-PLANES-04 lease transition repair", () => {
	test("Given an index that shows a node free while the ledger shows it held, when approved, then one corrective release is appended and the next run is clean.", async () => {
		const w = lease();
		const repair = await w.propose();
		record(await w.h.act(SECOND, LEASE_REPAIR, repair.key, "approve"));
		await w.h.sweep();
		expect(w.appended.map((event) => event.payload?.["action"])).toEqual(["released"]);
		expect((await read(w.h, LEASE_REPAIR, repair.key)).state).toBe("verified");
	});

	test("Given the node is claimed again between proposal and append, when the append runs, then the repair is superseded and nothing is written.", async () => {
		const w = lease();
		const repair = await w.propose();
		Object.assign(w.row, { claimed_by: "omp", claim_session: "s2", lease_epoch: 2 });
		expect((await w.h.act(SECOND, LEASE_REPAIR, repair.key, "approve")).ok).toBe(false);
		await w.h.sweep();
		expect((await read(w.h, LEASE_REPAIR, repair.key)).state).toBe("superseded");
		expect(w.appended).toEqual([]);
	});

	test("Given a retried append after a lost response, when it runs, then only one corrective event exists.", async () => {
		let lose = true;
		const w = lease(() => {
			if (lose) {
				lose = false;
				throw new Error("response lost");
			}
		});
		const repair = await w.propose();
		record(await w.h.act(SECOND, LEASE_REPAIR, repair.key, "approve"));
		expect((await read(w.h, LEASE_REPAIR, repair.key)).state).toBe("approved");
		await w.h.sweep();
		expect(w.appended).toHaveLength(1);
		expect((await read(w.h, LEASE_REPAIR, repair.key)).state).not.toBe("approved");
	});
});

function entry(id: string, text: string, recorded = text): MemoryEntry {
	const base = { scope: "repo:o/r", kind: "fact", subject: null, writer: "omp" } as const;
	return { id, scope: base.scope, kind: base.kind, text, writer: base.writer, created: new Date(START - DAY * 3).toISOString(), entry_hash: contentHash({ ...base, text: recorded }) } as unknown as MemoryEntry;
}

function unattested(row: MemoryEntry) {
	const ledger = [] as ReturnType<typeof ledgerEvent>[];
	const substrate = { index: { readEntry: async (id: string) => (id === row.id ? row : null) } };
	const clock: { now: () => number } = { now: () => START };
	const port: PlanesPort = {
		reconcile: async () => ({
			source: "reconcile",
			at: new Date(clock.now()).toISOString(),
			complete: true,
			comparisons: ["memory"],
			findings: ledger.some((event) => event.payload["entry_id"] === row.id && event.payload["outcome"] === "accepted") ? [] : [{ comparison: "memory", key: row.id, detail: "no accepted audit event" }],
		}),
	};
	const w = world([discrepancyModule, attestationModule], { substrate, ledger, port });
	clock.now = w.now;
	return { ...w, key: `${row.id}/${row.entry_hash}` };
}

describe("CF-PLANES-05 memory attestation", () => {
	test("a large backlog of unattested rows is attested a bounded number per run", async () => {
		const rows = new Map(Array.from({ length: 2 * ATTESTATIONS_PER_RUN + 10 }, (_, at) => [`m${at}`, entry(`m${at}`, `fact ${at}`)]));
		const ledger: ReturnType<typeof ledgerEvent>[] = [];
		const substrate = { index: { readEntry: async (id: string) => rows.get(id) ?? null } };
		const port: PlanesPort = {
			reconcile: async () => {
				const audited = new Set(ledger.map((event) => event.payload["entry_id"]));
				return {
					source: "reconcile",
					at: new Date(START).toISOString(),
					complete: true,
					comparisons: ["memory"],
					findings: [...rows.keys()].filter((key) => !audited.has(key)).map((key) => ({ comparison: "memory" as const, key, detail: "no accepted audit event" })),
				};
			},
		};
		const w = world([discrepancyModule, attestationModule], { substrate, ledger, port });
		const attested = () => w.appended.filter((event) => event.action === "planes.attestation.recorded").map((event) => event.payload?.["entry_id"]);
		let before = 0;
		for (let run = 0; run < 5; run += 1) {
			await w.h.sweep();
			w.advance(HOUR);
			expect(attested().length - before).toBeLessThanOrEqual(ATTESTATIONS_PER_RUN);
			before = attested().length;
		}
		expect(new Set(attested()).size).toBe(rows.size);
		expect(attested()).toHaveLength(rows.size);
	});

	test("Given a row with no accepted audit event, when swept, then one late attestation is stored and the next reconcile no longer reports it.", async () => {
		const w = unattested(entry("m1", "the build uses bun"));
		await w.h.sweep();
		w.advance(HOUR);
		await w.h.sweep();
		expect(w.appended.filter((event) => event.action === "planes.attestation.recorded")).toHaveLength(1);
		expect((await read(w.h, ATTESTATION, w.key)).state).toBe("verified");
		expect((await read(w.h, DISCREPANCY, "memory/m1")).state).toBe("resolved");
	});

	test("Given a row whose content was altered in the database, when swept, then it is quarantined and no attestation is emitted.", async () => {
		const w = unattested(entry("m2", "altered text", "original text"));
		await w.h.sweep();
		expect((await read(w.h, ATTESTATION, w.key)).state).toBe("quarantined");
		expect(w.appended.filter((event) => event.action === "planes.attestation.recorded")).toEqual([]);
	});
});

function coverage(count: number) {
	const rows = Array.from({ length: count }, (_, at) => ({ id: `e${at + 1}`, created: new Date(START - 30 * DAY + at * HOUR).toISOString() }));
	const state = { down: false, failAtQuery: 0, cursors: [] as string[] };
	const sql = fakeSql((text, values) => {
		if (!text.includes("memory_entries")) return [];
		const [before, afterAt, afterId, size] = values as [string, string, string, number];
		state.cursors.push(afterId);
		if (state.cursors.length === state.failAtQuery) state.down = true;
		return rows.filter((row) => row.created < before && (row.created > afterAt || (row.created === afterAt && row.id > afterId))).slice(0, size).map((row) => ({ id: row.id, at: row.created }));
	});
	const ledger: ReturnType<typeof ledgerEvent>[] = [];
	Object.defineProperty(ledger, "map", {
		value: (fn: Parameters<typeof ledger.map>[0]) => {
			if (state.down) throw new Error("ledger down");
			return Array.prototype.map.call(ledger, fn);
		},
	});
	return { ...world([discrepancyModule, coverageModule], { sql, ledger }), state };
}

describe("CF-PLANES-06 rolling coverage", () => {
	test("Given an unattested row older than the window, when a pass reaches it, then it is recorded as a discrepancy.", async () => {
		const w = coverage(1);
		await w.h.sweep();
		expect((await read(w.h, DISCREPANCY, "memory/e1")).state).toBe("open");
		expect((await read(w.h, COVERAGE, "memory/1")).state).toBe("completed");
	});

	test("Given the ledger fails mid pass, when the next run resumes, then it rereads the same page and skips none.", async () => {
		const w = coverage(3);
		record(await w.h.create(OPERATOR, COVERAGE, { kind: "pass", comparison: "memory", pass: 1, pageSize: 1 }));
		w.state.failAtQuery = 2;
		await w.h.sweep();
		expect((await read(w.h, COVERAGE, "memory/1")).state).toBe("stalled");
		w.state.down = false;
		w.advance(HOUR);
		await w.h.sweep();
		expect(w.state.cursors.filter((id) => id === "e1")).toHaveLength(2);
		for (const id of ["e1", "e2", "e3"]) expect((await read(w.h, DISCREPANCY, `memory/${id}`)).state).toBe("open");
		expect((await read(w.h, COVERAGE, "memory/1")).state).toBe("completed");
	});
});

test("a client note carrying a repair key does not count as the corrective event", async () => {
	const w = lease();
	w.ledger.push(ledgerEvent("forged", START - HOUR / 2, { graph_id: "g1", node_id: "n1", payload: { repair_key: "g1/n1/1", substrate_writer: "omp" } }));
	const repair = await w.propose();
	record(await w.h.act(SECOND, LEASE_REPAIR, repair.key, "approve"));
	await w.h.sweep();
	expect(w.appended.map((event) => event.payload?.["action"])).toEqual(["released"]);
});

test("a finding carries its graph's repository, and a surface without that repository does not read it", async () => {
	const sql = fakeSql((text) => (text.includes("graph_index") ? [{ repo: "acme/secret" }] : []));
	const port: PlanesPort = { reconcile: async () => ({ source: "reconcile", at: new Date(START).toISOString(), complete: true, comparisons: ["lease"], findings: [{ comparison: "lease", key: "g1/n1", detail: "held by omp" }] }) };
	const substrate = { scopedRepoRefusal: async (_route: string, surface: string) => (surface === "omp" ? { ok: false, status: 403, body: {} } : null) };
	const w = world([discrepancyModule], { sql, port, substrate });
	await w.h.sweep();
	const seen = async (surface: "omp" | "codex") => {
		const outcome = await w.h.query({ surface, isOperator: false, isServer: false }, DISCREPANCY, "findings", {});
		return outcome.ok ? (outcome.result as { findings: unknown[] }).findings.length : -1;
	};
	expect([await seen("omp"), await seen("codex")]).toEqual([0, 1]);
});

test("a page whose span holds more events than one read is split, not retried for ever", async () => {
	const rows = [0, 10].map((hours, at) => ({ id: `e${at + 1}`, at: new Date(START - 30 * DAY + hours * HOUR).toISOString() }));
	const sql = fakeSql((text, values) => (text.includes("memory_entries") ? rows.filter((row) => row.at > String(values[1])) : []));
	const ledger = Array.from({ length: 10_001 }, (_, at) => ledgerEvent(`n${at}`, START - 30 * DAY + 5 * HOUR + at));
	const w = world([discrepancyModule, coverageModule], { sql, ledger });
	await w.h.sweep();
	expect((await read(w.h, COVERAGE, "memory/1")).state).toBe("completed");
}, 60_000);

test("a coverage cursor keeps the microseconds, so one row a page advances", async () => {
	const rows = ["000001", "000002"].map((micros, at) => ({ id: `e${at + 1}`, at: `2026-01-01T00:00:00.${micros}Z` }));
	const sql = fakeSql((text, values) => (text.includes("to_char") ? rows.filter((row) => row.at > String(values[1]) || String(values[1]).startsWith("1970")).slice(0, Number(values[3])) : []));
	const w = world([discrepancyModule, coverageModule], { sql });
	record(await w.h.create(OPERATOR, COVERAGE, { kind: "pass", comparison: "memory", pass: 1, pageSize: 1 }));
	await w.h.sweep();
	expect((await read(w.h, COVERAGE, "memory/1")).state).toBe("completed");
});
