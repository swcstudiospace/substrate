/** The ledger's SQL and the flow's subjects against real stores. Each half skips unless its scratch store is named. */
import { describe, expect, test } from "bun:test";
import { createDatabendClient, escapeDatabendString } from "../planes/databend.ts";
import { connectNatsPort, NatsPlane } from "../planes/nats.ts";
import { fakeDatabend } from "./databend.testkit.ts";
import { createGpcFlow } from "./flow.ts";
import { createGpcLedger } from "./ledger.ts";
import type { GpcRecord } from "./machine.ts";

const NATS = process.env.SUBSTRATE_TEST_NATS_URL?.trim();
const DATABEND = process.env.SUBSTRATE_TEST_DATABEND_URL?.trim();
const RUN = `ut-gpc-${Date.now().toString(36)}`;

let scratchCounter = 0;
/** Scratch database name with a random suffix, so parallel tests/workers cannot collide in the same millisecond. */
const scratchDatabase = (suffix: string): string => {
	const bytes = new Uint8Array(6);
	globalThis.crypto?.getRandomValues?.(bytes);
	const random = bytes.length > 0 && [...bytes].some((byte) => byte !== 0) ? [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("") : `${Date.now().toString(36)}x${process.pid}x${(scratchCounter++).toString(36)}`;
	return `gpc_ut_${Date.now().toString(36)}${random}${suffix}`;
};

/** Heads entries sorted explicitly by node_id (never by coercing [key, object] entries to strings). */
const byNode = (heads: ReadonlyMap<string, unknown>) => [...heads.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

function record(node: string, nodeSeq: number, to: GpcRecord["to_state"]): GpcRecord {
	return { id: `${RUN}-${node}-${nodeSeq}#0`, graph_id: `${RUN}.g/1`, node_id: node, node_seq: nodeSeq, event: "ACTIVATE", from_state: "proposed", to_state: to, origin: null, evidence_ref: null, at: "2026-12-23T00:00:00.000Z", source_key: `${RUN}-${nodeSeq}`, seq: nodeSeq };
}

(NATS ? describe : describe.skip)("continuum flow on a live broker", () => {
	test("publishes once per record on a subject per node, and reads each node's head back", async () => {
		const port = await connectNatsPort({ servers: NATS as string, deadlineMs: 5_000 });
		const plane = new NatsPlane({ mode: "enforce", port, deadlineMs: 2_000 });
		const flow = createGpcFlow(() => plane);
		const records = [record("a.b", 1, "active"), record("a.b", 2, "gated"), record("a", 1, "active")];
		expect(await flow.publish(records)).toEqual({ ok: true, value: undefined });
		expect(await flow.publish([records[0] as GpcRecord])).toEqual({ ok: true, value: undefined });
		expect(await flow.head(`${RUN}.g/1`, "a.b")).toEqual({ ok: true, value: { node_seq: 2, state: "gated" } });
		expect(await flow.head(`${RUN}.g/1`, "a")).toEqual({ ok: true, value: { node_seq: 1, state: "active" } });
		expect(await flow.head(`${RUN}.g/1`, "never")).toEqual({ ok: true, value: null });
		await port.close();
	}, 30_000);
});

(DATABEND ? describe : describe.skip)("continuum ledger on a live Databend", () => {
	test("appends each record once and reads the heads, then drops its own database", async () => {
		const database = scratchDatabase("a");
		const client = createDatabendClient({ url: DATABEND as string, user: process.env.SUBSTRATE_TEST_DATABEND_USER ?? "", password: process.env.SUBSTRATE_TEST_DATABEND_PASSWORD ?? "", database, timeoutMs: 30_000 });
		const ledger = createGpcLedger(client, database);
		try {
			const records = [record("n'1", 1, "active"), record("n'1", 2, "held"), record("n2", 1, "active")];
			expect(await ledger.append(records)).toEqual({ ok: true, value: records.map((r) => r.id) });
			expect(await ledger.append([...records, record("n2", 2, "landed")])).toEqual({ ok: true, value: [`${RUN}-n2-2#0`] });
			const heads = await ledger.heads(`${RUN}.g/1`);
			expect(heads.ok && byNode(heads.value)).toEqual([["n'1", { node_seq: 2, state: "held" }], ["n2", { node_seq: 2, state: "landed" }]]);
		} finally {
			expect(/^[A-Za-z_][A-Za-z0-9_]*$/.test(database)).toBe(true);
			expect((await client.query(`DROP DATABASE IF EXISTS "${database}"`, 30_000)).ok).toBe(true);
		}
	}, 120_000);

	test("a raced duplicate append adds nothing to the heads; seq 0 rows order by at/source_key, and seq 1 outranks an earlier at", async () => {
		const database = scratchDatabase("r");
		// Validate before any use: `database` is interpolated as an identifier below, so the
		// identifier check must pass before SHOW/INSERT/DROP run, not only in `finally`.
		expect(/^[A-Za-z_][A-Za-z0-9_]*$/.test(database)).toBe(true);
		const client = createDatabendClient({ url: DATABEND as string, user: process.env.SUBSTRATE_TEST_DATABEND_USER ?? "", password: process.env.SUBSTRATE_TEST_DATABEND_PASSWORD ?? "", database, timeoutMs: 30_000 });
		const ledger = createGpcLedger(client, database);
		try {
			const base = record("legacy", 1, "active");
			// Isolated nodes per claim: "legacy0" has only seq=0 rows (same at, source_key decides);
			// "legacyseq" pairs a seq=1 row at an earlier at against a seq=0 row at a later at (seq decides).
			const legacy: GpcRecord[] = [
				{ ...base, node_id: "legacy0", id: `${RUN}-legacy0-1#0`, seq: 0, at: "2026-12-23T00:00:00.000Z", source_key: `${RUN}-a`, to_state: "active" },
				{ ...base, node_id: "legacy0", id: `${RUN}-legacy0-2#0`, seq: 0, at: "2026-12-23T00:00:00.000Z", source_key: `${RUN}-b`, to_state: "held" },
				{ ...base, node_id: "legacyseq", id: `${RUN}-legacyseq-1#0`, seq: 0, at: "2026-12-23T00:00:00.000Z", source_key: `${RUN}-b`, to_state: "held" },
				{ ...base, node_id: "legacyseq", id: `${RUN}-legacyseq-2#0`, seq: 1, at: "2026-12-22T00:00:00.000Z", source_key: `${RUN}-a`, to_state: "landed" },
			];
			expect((await ledger.append(legacy)).ok).toBe(true);
			const raced = record("raced", 1, "active");
			const both = await Promise.all([ledger.append([raced]), ledger.append([raced])]);
			expect(both.every((answer) => answer.ok)).toBe(true);
			const heads = await ledger.heads(`${RUN}.g/1`);
			// On a UNIQUE KEY store the raced append is refused by the store itself; the plain-table
			// dedup path is forced and asserted in the fake-endpoint unit tests below, not here.
			expect(heads.ok && byNode(heads.value)).toEqual([["legacy0", { node_seq: 2, state: "held" }], ["legacyseq", { node_seq: 2, state: "landed" }], ["raced", { node_seq: 1, state: "active" }]]);
			// Which store path this live store took is read from its own CREATE statement and asserted
			// outright, so a regression in UNIQUE enforcement cannot hide behind a branch that passes either way.
			const shown = await client.query(`SHOW CREATE TABLE "${database}".continuum_transitions`, 30_000);
			expect(shown.ok).toBe(true);
			const showText = shown.ok ? shown.value.flatMap((row) => Object.values(row).map(String)).join(" ").toUpperCase().replace(/[`"]/g, "").replace(/\s+/g, "") : "";
			const hasUnique = showText.includes("UNIQUEKEY");
			// A raced duplicate differing only in to_state: on a plain store it lands and must dedup to the
			// max to_state ("landed"); on a UNIQUE store the insert is refused and the head is unchanged.
			const lit = (value: string) => `'${escapeDatabendString(value)}'`;
			// A legacy seq-less live table has no seq column to name: build the dup INSERT to match the table.
			const seqCols = await client.query(`SELECT column_name FROM information_schema.columns WHERE table_schema = ${lit(database)} AND table_name = ${lit("continuum_transitions")} AND column_name = ${lit("seq")}`, 30_000);
			expect(seqCols.ok).toBe(true);
			const liveHasSeq = (seqCols.ok ? seqCols.value : []).some((row) => String(row["column_name"] ?? Object.values(row)[0] ?? "") === "seq");
			// Build the dup tuple exactly as ledger.append does (every string escaped via lit,
			// numerics via ledger literal() after integer validation, recorded_at from now()).
			const dupSeq = raced.seq ?? 0;
			expect(Number.isInteger(raced.node_seq)).toBe(true);
			expect(Number.isSafeInteger(raced.node_seq)).toBe(true);
			expect(Number.isInteger(dupSeq)).toBe(true);
			expect(Number.isSafeInteger(dupSeq)).toBe(true);
			const dup = await client.query(`INSERT INTO "${database}".continuum_transitions (id, graph_id, node_id, node_seq, event, from_state, to_state, origin, evidence_ref, at, source_key, recorded_at${liveHasSeq ? ", seq" : ""}) VALUES (${lit(raced.id)}, ${lit(raced.graph_id)}, ${lit(raced.node_id)}, ${String(raced.node_seq)}, ${lit(raced.event)}, ${lit(raced.from_state)}, ${lit("landed")}, ${raced.origin === null ? "NULL" : lit(raced.origin)}, ${raced.evidence_ref === null ? "NULL" : lit(raced.evidence_ref)}, ${lit(raced.at)}, ${lit(raced.source_key)}, CAST(${lit(new Date().toISOString())} AS TIMESTAMP)${liveHasSeq ? `, ${String(dupSeq)}` : ""})`, 30_000);
			expect(dup.ok).toBe(!hasUnique);
			if (!dup.ok) expect(dup.reason).toBeTruthy();
			const afterDup = await ledger.heads(`${RUN}.g/1`);
			expect(afterDup.ok && afterDup.value.get("raced")).toEqual({ node_seq: 1, state: hasUnique ? "active" : "landed" });
			// Live parity for _conflict_id semantics: arg_max(id, tuple(_nodes, id)) over the deduped
			// graph is the max id (raced) even at _nodes===1, matching the fake's heads rows.
			const conflictProbe = await client.query(`SELECT max(_nodes) AS _conflict_nodes, arg_max(id, tuple(_nodes, id)) AS _conflict_id FROM (SELECT id, count(DISTINCT node_id) AS _nodes FROM "${database}".continuum_transitions WHERE graph_id = ${lit(raced.graph_id)} GROUP BY id) AS deduped`, 30_000);
			expect(conflictProbe.ok).toBe(true);
			if (conflictProbe.ok) {
				const row = (conflictProbe.value[0] ?? {}) as Record<string, unknown>;
				expect(Number(row["_conflict_nodes"] ?? Object.values(row)[0])).toBe(1);
				expect(String(row["_conflict_id"] ?? Object.values(row)[1] ?? "")).toBe(raced.id);
			}
		} finally {
			if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(database)) expect((await client.query(`DROP DATABASE IF EXISTS "${database}"`, 30_000)).ok).toBe(true);
		}
	}, 120_000);
});

describe("continuum ledger against a fake Databend (fallback paths)", () => {
	const cfg = { url: "http://127.0.0.1:9", user: "u", password: "p", database: "gpc_ut", timeoutMs: 1_000 };
	const tuple = (id: string, graph: string, node: string, to: string, at: string, src: string, seq: number) => `('${id}', '${graph}', '${node}', 1, 'ACTIVATE', 'proposed', '${to}', NULL, NULL, '${at}', '${src}', '2026-12-23T00:00:00.000Z', ${seq})`;
	const rawInsert = async (client: ReturnType<typeof createDatabendClient>, tuples: string[]) => client.query(`INSERT INTO gpc_ut.continuum_transitions (id, graph_id, node_id, node_seq, event, from_state, to_state, origin, evidence_ref, at, source_key, recorded_at, seq) VALUES ${tuples.join(", ")}`);

	test("parser rejection falls back to the plain table, whose heads dedup by id alone", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		const rec: GpcRecord = { ...record("plain", 1, "active"), id: "ut-plain-1#0", graph_id: "ut-g/1" };
		expect((await ledger.append([rec])).ok).toBe(true);
		expect(databend.statements.some((s) => s.includes("CREATE TABLE") && !s.includes("UNIQUE KEY"))).toBe(true);
		// Probe names carry a fresh CSPRNG suffix per probe, not a sequential counter a peer who saw one
		// logged statement could predict and pre-create.
		const probeSuffixes = databend.statements.filter((s) => s.includes("CREATE TABLE") && s.includes("_unique_probe_")).map((s) => /_unique_probe_[^_]+_([A-Za-z0-9]+)/.exec(s)?.[1] ?? "");
		expect(probeSuffixes.length).toBeGreaterThanOrEqual(4);
		expect(probeSuffixes.every((suffix) => suffix.length >= 16)).toBe(true);
		expect(new Set(probeSuffixes).size).toBe(probeSuffixes.length);
		// A racing peer that missed the SELECT lands the same id again (plain table accepts it), even with a different tuple.
		expect((await rawInsert(client, [tuple(rec.id, "ut-g/1", "plain", "active", rec.at, rec.source_key, rec.seq ?? 0)])).ok).toBe(true);
		const rec2: GpcRecord = { ...record("plain2", 1, "active"), id: "ut-plain-2#0", graph_id: "ut-g/1", at: "2026-12-23T00:00:00.000Z", source_key: "ut-a", seq: 0 };
		expect((await ledger.append([rec2])).ok).toBe(true);
		expect((await rawInsert(client, [tuple(rec2.id, "ut-g/1", "plain2", "held", "2026-12-22T00:00:00.000Z", "ut-a", 1)])).ok).toBe(true);
		const heads = await ledger.heads("ut-g/1");
		expect(heads.ok && byNode(heads.value)).toEqual([["plain", { node_seq: 1, state: "active" }], ["plain2", { node_seq: 1, state: "held" }]]);
	});

	test("a non-parser UNIQUE create failure does not fall back to the plain table", async () => {
		for (const status of [401, 500]) {
			const databend = fakeDatabend({ uniqueCreateStatus: status });
			const ledger = createGpcLedger(createDatabendClient(cfg, { fetch: databend.fetch }), "gpc_ut");
			expect(await ledger.ensure()).toEqual({ ok: false, reason: status === 401 ? "auth" : "unavailable" });
			expect(databend.statements.some((s) => s.includes("CREATE TABLE") && !s.includes("UNIQUE KEY"))).toBe(false);
		}
	});

	test("read-only heads on a store refusing ALTER fall back to the seq-less ordering", async () => {
		const databend = fakeDatabend({ alterFails: true });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		// The refused ALTER no longer fails ensure: the legacy store is ready seq-less (append omits seq, heads order seq-less).
		expect((await ledger.ensure()).ok).toBe(true);
		// The fake models the missing column: a raw INSERT naming seq is refused, as live would.
		expect((await rawInsert(client, [tuple("ut-legacy-1#0", "ut-g/1", "legacy", "landed", "2026-12-22T00:00:00.000Z", "ut-a", 9)])).ok).toBe(false);
		// Seed through the ledger's seq-less append (hasSeq === false omits seq); at/source_key decide the head.
		const legacy = (id: string, to: GpcRecord["to_state"], at: string, sourceKey: string, seq: number): GpcRecord => ({ ...record("legacy", 1, to), id, graph_id: "ut-g/1", at, source_key: sourceKey, seq });
		expect((await ledger.append([legacy("ut-legacy-1#0", "landed", "2026-12-22T00:00:00.000Z", "ut-a", 9), legacy("ut-legacy-2#0", "held", "2026-12-23T00:00:00.000Z", "ut-b", 0)])).ok).toBe(true);
		const heads = await ledger.heads("ut-g/1", { ensure: false });
		expect(heads.ok && byNode(heads.value)).toEqual([["legacy", { node_seq: 2, state: "held" }]]);
		expect(databend.statements.some((s) => s.includes("arg_max(to_state, tuple(at, source_key, id, to_state))"))).toBe(true);
	});

	test("duplicates differing only in to_state dedup deterministically to the max to_state's row", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		expect((await ledger.ensure()).ok).toBe(true);
		// Same id, seq, at and source_key; only to_state (and thus the winning node) differs.
		expect((await rawInsert(client, [
			tuple("ut-tie-1#0", "ut-g/1", "tieA", "held", "2026-12-23T00:00:00.000Z", "ut-a", 0),
			tuple("ut-tie-1#0", "ut-g/1", "tieA", "landed", "2026-12-23T00:00:00.000Z", "ut-a", 0),
		])).ok).toBe(true);
		const heads = await ledger.heads("ut-g/1");
		expect(heads.ok && byNode(heads.value)).toEqual([["tieA", { node_seq: 1, state: "landed" }]]);
	});

	test("duplicates of one id under different nodes in one graph fail heads instead of reassigning the node", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		expect((await ledger.ensure()).ok).toBe(true);
		expect((await rawInsert(client, [
			tuple("ut-conflict-1#0", "ut-g/1", "nodeA", "held", "2026-12-23T00:00:00.000Z", "ut-a", 0),
			tuple("ut-conflict-1#0", "ut-g/1", "nodeB", "landed", "2026-12-23T00:00:00.000Z", "ut-a", 0),
		])).ok).toBe(true);
		const conflicted = await ledger.heads("ut-g/1");
		expect(conflicted.ok).toBe(false);
		if (!conflicted.ok) expect(conflicted.reason).toContain("multiple nodes");
	});

	test("a duplicate under another graph does not suppress this graph's row", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		expect((await ledger.ensure()).ok).toBe(true);
		// The other-graph row outranks this graph's on every ordering key, yet each graph keeps its own.
		expect((await rawInsert(client, [
			tuple("ut-x-1#0", "ut-g/1", "mine", "active", "2026-12-23T00:00:00.000Z", "ut-a", 0),
			tuple("ut-x-1#0", "ut-other/1", "theirs", "landed", "2026-12-24T00:00:00.000Z", "ut-a", 9),
		])).ok).toBe(true);
		const mine = await ledger.heads("ut-g/1");
		expect(mine.ok && byNode(mine.value)).toEqual([["mine", { node_seq: 1, state: "active" }]]);
		const theirs = await ledger.heads("ut-other/1");
		expect(theirs.ok && byNode(theirs.value)).toEqual([["theirs", { node_seq: 1, state: "landed" }]]);
	});

	test("a transient bad-response on the UNIQUE create is retried as UNIQUE, never downgraded to plain", async () => {
		const databend = fakeDatabend({ uniqueCreateBadResponses: 1 });
		const ledger = createGpcLedger(createDatabendClient(cfg, { fetch: databend.fetch }), "gpc_ut");
		expect((await ledger.ensure()).ok).toBe(true);
		expect(databend.statements.filter((s) => s.includes("CREATE TABLE") && s.includes("UNIQUE KEY"))).toHaveLength(2);
		expect(databend.statements.some((s) => s.includes("CREATE TABLE") && !s.includes("UNIQUE KEY"))).toBe(false);
	});

	test("a peer-created table is used as-is when the UNIQUE create is rejected, with no plain create", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		// A peer's rows already landed: the table exists before this instance ensures.
		expect((await rawInsert(client, [tuple("ut-peer-1#0", "ut-g/1", "peer", "active", "2026-12-23T00:00:00.000Z", "ut-a", 0)])).ok).toBe(true);
		expect((await ledger.ensure()).ok).toBe(true);
		expect(databend.statements.some((s) => s.includes("CREATE TABLE") && !s.includes("UNIQUE KEY"))).toBe(false);
	});

	test("a peer table missing a required column is not marked ready on the plain fallback", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true, missingColumns: ["event"] });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		expect((await rawInsert(client, [tuple("ut-peer-bad-1#0", "ut-g/1", "peer", "active", "2026-12-23T00:00:00.000Z", "ut-a", 0)])).ok).toBe(true);
		expect(await ledger.ensure()).toEqual({ ok: false, reason: "bad-response" });
	});

	test("dropping the ledger table in the fake removes it: tables query empty and inserts refused until recreated", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		expect((await ledger.ensure()).ok).toBe(true);
		expect((await client.query("DROP TABLE IF EXISTS gpc_ut.continuum_transitions")).ok).toBe(true);
		const tables = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'gpc_ut' AND table_name = 'continuum_transitions'");
		expect(tables.ok && tables.value).toEqual([]);
		expect((await rawInsert(client, [tuple("ut-after-drop-1#0", "ut-g/1", "peer", "active", "2026-12-23T00:00:00.000Z", "ut-a", 0)])).ok).toBe(false);
	});

	test("fake DROP of a quoted-space table or an unrelated database leaves the ledger table intact", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		expect((await ledger.ensure()).ok).toBe(true);
		expect((await rawInsert(client, [tuple("ut-keep-1#0", "ut-g/1", "keep", "active", "2026-12-23T00:00:00.000Z", "ut-a", 0)])).ok).toBe(true);
		expect((await client.query('DROP TABLE IF EXISTS "my table"')).ok).toBe(true);
		expect((await client.query("DROP DATABASE IF EXISTS unrelated_db")).ok).toBe(true);
		// Doubled quotes keep `;continuum_transitions` inside the quoted identifier: not the ledger table.
		// Backslash is literal in a quoted identifier, so `\"` ends it at the `;`: the batch splits
		// there and is refused whole — either way the ledger table stays intact.
		expect((await client.query('DROP TABLE IF EXISTS "x\\";continuum_transitions"')).ok).toBe(false);
		expect((await client.query('DROP TABLE IF EXISTS "a"";continuum_transitions"')).ok).toBe(true);
		expect((await client.query("DROP TABLE IF EXISTS `x``;continuum_transitions`")).ok).toBe(true);
		// An unterminated quote is malformed: the fake now answers Failed (as live would), and
		// its partial segment must not be treated as the ledger table either.
		expect((await client.query('DROP TABLE IF EXISTS "continuum_transitions')).ok).toBe(false);
		const heads = await ledger.heads("ut-g/1");
		expect(heads.ok && byNode(heads.value)).toEqual([["keep", { node_seq: 1, state: "active" }]]);
		// The quoted qualified ledger name itself still drops it.
		expect((await client.query('DROP TABLE IF EXISTS "gpc_ut"."continuum_transitions"')).ok).toBe(true);
		const tables = await client.query("SELECT table_name FROM information_schema.tables WHERE table_schema = 'gpc_ut' AND table_name = 'continuum_transitions'");
		expect(tables.ok && tables.value).toEqual([]);
	});

	test("a transient bad-response in heads propagates when seq exists, with no seq-less retry", async () => {
		const databend = fakeDatabend({ headsBadResponses: 1 });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		const rec: GpcRecord = { ...record("plain", 1, "active"), id: "ut-transient-1#0", graph_id: "ut-g/1" };
		expect((await ledger.append([rec])).ok).toBe(true);
		expect(await ledger.heads("ut-g/1")).toEqual({ ok: false, reason: "bad-response" });
		expect(databend.statements.some((s) => s.includes("arg_max(to_state, tuple(at, source_key, id, to_state))"))).toBe(false);
	});

	test("a concrete tables-probe failure is propagated, not masked as the UNIQUE bad-response", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true, tablesProbeStatus: 401 });
		const ledger = createGpcLedger(createDatabendClient(cfg, { fetch: databend.fetch }), "gpc_ut");
		expect(await ledger.ensure()).toEqual({ ok: false, reason: "auth" });
	});

	test("construction without WebCrypto fails gracefully from ensure, not synchronously", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const original = globalThis.crypto;
		try {
			Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
			const ledger = createGpcLedger(createDatabendClient(cfg, { fetch: databend.fetch }), "gpc_ut");
			expect(await ledger.ensure()).toEqual({ ok: false, reason: "bad-response" });
			expect(databend.statements.some((s) => s.includes("CREATE TABLE") && !s.includes("UNIQUE KEY"))).toBe(false);
		} finally {
			Object.defineProperty(globalThis, "crypto", { value: original, configurable: true });
		}
	});

	test("a peer dropping seq after ensure recovers seq-less on the next append/heads", async () => {
		const databend = fakeDatabend();
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		const rec: GpcRecord = { ...record("dropseq", 1, "active"), id: "ut-dropseq-1#0", graph_id: "ut-g/1" };
		expect((await ledger.append([rec])).ok).toBe(true);
		databend.state.seqDropped = true;
		const rec2: GpcRecord = { ...record("dropseq", 2, "held"), id: "ut-dropseq-2#0", graph_id: "ut-g/1" };
		expect((await ledger.append([rec2])).ok).toBe(true);
		const heads = await ledger.heads("ut-g/1");
		expect(heads.ok && byNode(heads.value)).toEqual([["dropseq", { node_seq: 2, state: "held" }]]);
		// Peer re-adds seq (generic column list mutated back); with-seq append/heads recover once
		// the TTL-cached `false` expires (advance Date.now past the 30s TTL so the re-probe sees
		// the re-added column). rec3's earlier `at` with seq 3 must win instead of rec2's later `at`.
		databend.state.seqDropped = false;
		const rec3: GpcRecord = { ...record("dropseq", 3, "landed"), id: "ut-dropseq-3#0", graph_id: "ut-g/1", at: "2026-12-22T00:00:00.000Z" };
		const realDateNow = Date.now;
		const baseNow = realDateNow();
		Date.now = () => baseNow + 31_000;
		try {
			expect((await ledger.append([rec3])).ok).toBe(true);
			const restored = await ledger.heads("ut-g/1");
			expect(restored.ok && byNode(restored.value)).toEqual([["dropseq", { node_seq: 3, state: "landed" }]]);
		} finally {
			Date.now = realDateNow;
		}
	});

	test("a seq at or above 10^12 outranks a smaller seq regardless of at (numeric, not padded-string, order)", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		expect((await ledger.ensure()).ok).toBe(true);
		expect((await rawInsert(client, [
			tuple("ut-bigseq-1#0", "ut-g/1", "bigseq", "held", "2026-12-24T00:00:00.000Z", "ut-b", 999999999999),
			tuple("ut-bigseq-1#0", "ut-g/1", "bigseq", "landed", "2026-12-22T00:00:00.000Z", "ut-a", 1000000000000),
		])).ok).toBe(true);
		const heads = await ledger.heads("ut-g/1");
		expect(heads.ok && byNode(heads.value)).toEqual([["bigseq", { node_seq: 1, state: "landed" }]]);
	});

	test("tied conflict counts report the greatest conflicted id deterministically", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		expect((await ledger.ensure()).ok).toBe(true);
		expect((await rawInsert(client, [
			tuple("ut-conf-a#0", "ut-g/1", "nodeA", "held", "2026-12-23T00:00:00.000Z", "ut-a", 0),
			tuple("ut-conf-a#0", "ut-g/1", "nodeB", "landed", "2026-12-23T00:00:00.000Z", "ut-a", 0),
			tuple("ut-conf-b#0", "ut-g/1", "nodeA", "held", "2026-12-23T00:00:00.000Z", "ut-b", 0),
			tuple("ut-conf-b#0", "ut-g/1", "nodeB", "landed", "2026-12-23T00:00:00.000Z", "ut-b", 0),
		])).ok).toBe(true);
		const conflicted = await ledger.heads("ut-g/1");
		expect(conflicted.ok).toBe(false);
		if (!conflicted.ok) expect(conflicted.reason).toContain("ut-conf-b#0");
	});

	test("a failed DROP of a created probe fails ensure closed instead of downgrading to plain", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true, probeDropFails: true });
		const ledger = createGpcLedger(createDatabendClient(cfg, { fetch: databend.fetch }), "gpc_ut");
		expect(await ledger.ensure()).toEqual({ ok: false, reason: "bad-response" });
		expect(databend.statements.some((s) => s.includes("DROP TABLE") && s.includes("_unique_probe_"))).toBe(true);
		expect(databend.statements.some((s) => s.includes("CREATE TABLE IF NOT EXISTS") && !s.includes("UNIQUE KEY"))).toBe(false);
	});

	test("a legacy store whose seq probe fails bad-response still appends seq-less via the guarded retry", async () => {
		const databend = fakeDatabend({ seqProbeBadResponses: 1 });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		const rec: GpcRecord = { ...record("dropseqprobe", 1, "active"), id: "ut-dropseqprobe-1#0", graph_id: "ut-g/1" };
		expect((await ledger.append([rec])).ok).toBe(true);
		databend.state.seqDropped = true;
		const rec2: GpcRecord = { ...record("dropseqprobe", 2, "held"), id: "ut-dropseqprobe-2#0", graph_id: "ut-g/1" };
		expect((await ledger.append([rec2])).ok).toBe(true);
		const heads = await ledger.heads("ut-g/1");
		expect(heads.ok && byNode(heads.value)).toEqual([["dropseqprobe", { node_seq: 2, state: "held" }]]);
	});

	test("an in-place rows mutation shows at the last duplicate slot while earlier duplicates are retained (live-faithful)", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		expect((await ledger.ensure()).ok).toBe(true);
		expect((await rawInsert(client, [
			tuple("ut-inplace-1#0", "ut-g/1", "inplace", "held", "2026-12-23T00:00:00.000Z", "ut-a", 0),
			tuple("ut-inplace-1#0", "ut-g/1", "inplace", "landed", "2026-12-23T00:00:00.000Z", "ut-a", 0),
		])).ok).toBe(true);
		const row = databend.rows.get("ut-inplace-1#0");
		expect(row).toBeDefined();
		// As on a live plain table, the earlier duplicate ("held") is retained beside the tampered last
		// slot ("active"); dedup picks the max key, so the head is "held", not the tampered value.
		if (row) row.to_state = "active";
		const heads = await ledger.heads("ut-g/1");
		expect(heads.ok && byNode(heads.value)).toEqual([["inplace", { node_seq: 1, state: "held" }]]);
	});

	test("an incrementing getRandomValues stub is rejected as predictable and ensure fails closed", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const original = globalThis.crypto;
		let counter = 0;
		try {
			Object.defineProperty(globalThis, "crypto", {
				value: {
					getRandomValues: (bytes: Uint8Array) => {
						counter += 1;
						bytes.fill(0);
						bytes[bytes.length - 1] = counter;
						return bytes;
					},
				},
				configurable: true,
			});
			const ledger = createGpcLedger(createDatabendClient(cfg, { fetch: databend.fetch }), "gpc_ut");
			expect(await ledger.ensure()).toEqual({ ok: false, reason: "bad-response" });
			expect(databend.statements.some((s) => s.includes("CREATE TABLE IF NOT EXISTS") && !s.includes("UNIQUE KEY"))).toBe(false);
		} finally {
			Object.defineProperty(globalThis, "crypto", { value: original, configurable: true });
		}
	});

	test("randomUUID-only stubs differing only in the final digit still mint distinct probe suffixes (full-UUID fold)", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const original = globalThis.crypto;
		let counter = 0;
		try {
			Object.defineProperty(globalThis, "crypto", {
				value: {
					getRandomValues: undefined,
					randomUUID: () => {
						counter += 1;
						return `12345678-9abc-4def-8abc-12345678000${counter}`;
					},
				},
				configurable: true,
			});
			const ledger = createGpcLedger(createDatabendClient(cfg, { fetch: databend.fetch }), "gpc_ut");
			expect((await ledger.ensure()).ok).toBe(true);
			const probes = databend.statements.filter((s) => s.includes("_unique_probe_"));
			expect(probes.length).toBeGreaterThan(0);
			expect(new Set(probes.map((s) => /_unique_probe_\S+/.exec(s)?.[0])).size).toBe(probes.length);
		} finally {
			Object.defineProperty(globalThis, "crypto", { value: original, configurable: true });
		}
	});

	test("fake heads rows carry arg_max _conflict_id even for nodes==1 groups (live parity)", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		expect((await ledger.ensure()).ok).toBe(true);
		expect((await rawInsert(client, [
			tuple("ut-cid-a#0", "ut-g/1", "cid", "held", "2026-12-23T00:00:00.000Z", "ut-a", 0),
			tuple("ut-cid-b#0", "ut-g/1", "cid", "landed", "2026-12-23T00:00:00.000Z", "ut-b", 0),
		])).ok).toBe(true);
		const raw = await client.query(`SELECT node_id, count(*) AS node_seq, arg_max(to_state, tuple(at, source_key, id, to_state)) AS state, max(_nodes) AS _conflict_nodes, arg_max(id, tuple(_nodes, id)) AS _conflict_id FROM (SELECT id, arg_max(node_id, tuple(at, source_key, id, node_id, to_state)) AS node_id, arg_max(to_state, tuple(at, source_key, id, node_id, to_state)) AS to_state, count(DISTINCT node_id) AS _nodes FROM gpc_ut.continuum_transitions WHERE graph_id = 'ut-g/1' GROUP BY id) AS deduped GROUP BY node_id`);
		expect(raw.ok).toBe(true);
		if (raw.ok) {
			const row = raw.value[0] as Record<string, unknown>;
			expect(String(row["_conflict_nodes"])).toBe("1");
			expect(String(row["_conflict_id"])).toBe("ut-cid-b#0");
		}
	});

	test("a multi-statement batch is refused whole and recorded per statement, while a quoted semicolon stays one statement", async () => {
		const databend = fakeDatabend({ rejectUniqueKey: true });
		const client = createDatabendClient(cfg, { fetch: databend.fetch });
		const ledger = createGpcLedger(client, "gpc_ut");
		expect((await ledger.ensure()).ok).toBe(true);
		const before = databend.statements.length;
		const insertSql = (tuples: string[]) => `INSERT INTO gpc_ut.continuum_transitions (id, graph_id, node_id, node_seq, event, from_state, to_state, origin, evidence_ref, at, source_key, recorded_at, seq) VALUES ${tuples.join(", ")}`;
		const batch = `${insertSql([tuple("ut-multi-1#0", "ut-g/1", "multi", "active", "2026-12-23T00:00:00.000Z", "ut-a", 0)])}; ${insertSql([tuple("ut-multi-2#0", "ut-g/1", "multi", "held", "2026-12-23T00:00:00.000Z", "ut-b", 1)])}`;
		expect((await client.query(batch)).ok).toBe(false);
		expect(databend.rows.size).toBe(0);
		const recorded = databend.statements.slice(before);
		expect(recorded).toHaveLength(2);
		expect(recorded[0]).toContain("ut-multi-1#0");
		expect(recorded[1]).toContain("ut-multi-2#0");
		// A semicolon inside a quoted literal does not split: the single INSERT lands.
		expect((await rawInsert(client, [tuple("ut-semi;1#0", "ut-g/1", "semi", "active", "2026-12-23T00:00:00.000Z", "ut-a", 0)])).ok).toBe(true);
		const heads = await ledger.heads("ut-g/1");
		expect(heads.ok && byNode(heads.value)).toEqual([["semi", { node_seq: 1, state: "active" }]]);
	});
});
