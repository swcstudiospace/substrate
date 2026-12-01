#!/usr/bin/env bun
/**
 * Storage-eval ledger-read harness (Phase 94, H2).
 *
 * Runs an identical deterministic query set against one ledger source and
 * records per-query latencies, result snapshots, RSS peak and store-side
 * footprint as JSONL/JSON evidence. Run once per source (`--source dual`
 * against GreptimeDB, `--source timescale` against TimescaleDB) and compare
 * the two evidence dirs with `compare.ts`.
 *
 * Stores are test instances only (env-provided URLs); each run writes to a
 * fresh scratch database that is dropped afterwards (best effort). Production
 * stores are never touched.
 *
 * Existing read paths throughout: `GreptimeClient` / `TimescaleLedger`
 * (same method surface), the real `readLedger*` reconcile readers, and the
 * pure `inChainOrder` / `verifyChain` / `merkleRootHex` verify core.
 */
import { GreptimeClient } from "../../packages/mcp-server/src/greptime.ts";
import { TimescaleLedger } from "../../packages/mcp-server/src/timescale-ledger.ts";
import { resolveLedgerSource, type LedgerSource } from "../../packages/mcp-server/src/ledger-source.ts";
import { eventHash, inChainOrder, verifyChain } from "../../packages/mcp-server/src/event.ts";
import { merkleRootHex } from "../../packages/ledger/src/merkle.ts";
import {
	readLedgerLatestLeases,
	readLedgerLeases,
	readLedgerMemoryIds,
	type LeaseNode,
} from "../../packages/mcp-server/src/reconcile-read.ts";
import { canonRows } from "./canon.ts";
import { isRecord } from "../../packages/corpus/src/index.ts";
import type { SubstrateEvent } from "../../packages/mcp-server/src/types.ts";
import { SQL } from "bun";

function arg(name: string, fallback: string): string {
	const argv = process.argv.slice(2);
	const prefix = `--${name}=`;
	for (let i = 0; i < argv.length; i++) {
		const cur = argv[i];
		if (cur === undefined) continue;
		if (cur.startsWith(prefix)) return cur.slice(prefix.length);
		if (cur === `--${name}` && i + 1 < argv.length) {
			const next = argv[i + 1];
			if (next !== undefined) return next;
		}
	}
	return fallback;
}

const SOURCE = (arg("source", "") || resolveLedgerSource()) as LedgerSource;
const SEED = Number(arg("seed", "9401"));
const N_EVENTS = Number(arg("events", "2000"));
const N_APPENDS = Number(arg("appends", "100"));
const ITERS = Number(arg("iters", "21"));
const WARMUP = 3;
const OUT = arg("out", `evidence/${SOURCE}`);

if (SOURCE !== "dual" && SOURCE !== "timescale") {
	console.error(`unknown source ${JSON.stringify(SOURCE)}: want dual|timescale`);
	process.exit(2);
}

const RUN_ID = `h2-${Date.now().toString(36)}${Math.floor(Math.random() * 0xffff).toString(16).padStart(4, "0")}`;
const GT_URL = process.env.EVAL_GT_URL ?? "";
const GT_USER = process.env.EVAL_GT_USER ?? "";
const GT_PASS = process.env.EVAL_GT_PASS ?? "";
const PG_ADMIN_URL = process.env.EVAL_PG_ADMIN_URL ?? "";

const BASE_TS = Date.parse("2026-10-25T00:00:00.000Z");
const TS_SPAN_MS = 72 * 3_600_000;
const INGEST0 = Date.parse("2026-11-01T00:00:00.000Z");
const HOUR_MS = 3_600_000;
const HOUR = Math.floor(INGEST0 / HOUR_MS) * HOUR_MS;

function mulberry32(seed: number): () => number {
	let a = seed >>> 0;
	return () => {
		a |= 0;
		a = (a + 0x6d2b79f5) | 0;
		let t = Math.imul(a ^ (a >>> 15), 1 | a);
		t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

const SURFACES = ["omp", "claude-code", "hermes"] as const;
const KINDS = [
	"session.start",
	"prompt",
	"claim",
	"tool.call",
	"file.edit",
	"shell",
	"commit",
	"pr",
	"handoff",
	"session.end",
	"note",
	"warning",
] as const;
const hex = (rand: () => number, n: number): string =>
	Array.from({ length: n }, () => "0123456789abcdef"[Math.floor(rand() * 16)]).join("");

interface GenEvent extends SubstrateEvent {}

function generate(seed: number, count: number): { events: GenEvent[]; pairEventId: string; sessions: string[]; graphs: string[] } {
	const rand = mulberry32(seed);
	const sessions = Array.from({ length: 8 }, (_, i) => `sess-eval-${i}`);
	const graphs = Array.from({ length: 4 }, (_, i) => `ut-eval-g${i}`);
	const pairValue = hex(rand, 40);
	const events: GenEvent[] = [];
	const perSessionPrev = new Map<string, string | null>();
	for (let i = 0; i < count; i++) {
		const s = Math.floor(rand() * sessions.length);
		const sessionRaw = sessions[s];
		if (sessionRaw === undefined) throw new Error("generate: session index out of range");
		const session = sessionRaw;
		const graphRaw = graphs[s % graphs.length];
		if (graphRaw === undefined) throw new Error("generate: graph index out of range");
		const graph = graphRaw;
		const surfaceRaw = SURFACES[i % SURFACES.length];
		if (surfaceRaw === undefined) throw new Error("generate: surface index out of range");
		const surface = surfaceRaw;
		const kindRaw = KINDS[Math.floor(rand() * KINDS.length)];
		if (kindRaw === undefined) throw new Error("generate: kind index out of range");
		const kind = kindRaw;
		const nodeRoll = rand();
		const node_id = nodeRoll < 0.15 ? null : `n${Math.floor(rand() * 4)}`;
		const payload: Record<string, unknown> = { seq: i };
		if (kind === "claim" && node_id !== null) {
			payload.action = i % 3 === 2 ? "released" : "granted";
			payload.lease_epoch = 1000 + i;
			payload.node_id = node_id;
			payload.graph_id = graph;
		} else if (kind === "warning" && node_id !== null) {
			payload.action = ["stolen", "forced", "expired"][i % 3];
			payload.lease_epoch = 1000 + i;
			payload.node_id = node_id;
			payload.graph_id = graph;
		} else if (kind === "note") {
			payload.outcome = i % 4 === 3 ? "rejected" : "accepted";
			payload.entry_id = `entry-${Math.floor(i / 3)}`;
		}
		const ts = new Date(BASE_TS + Math.floor(rand() * (TS_SPAN_MS / 1000)) * 1000).toISOString();
		const prev = perSessionPrev.get(session) ?? null;
		const unhashed = {
			id: `evt_${hex(rand, 12)}${i.toString(16).padStart(6, "0")}`,
			ts,
			surface,
			session_id: session,
			graph_id: i % 13 === 12 ? null : graph,
			node_id,
			linear_identifier: i % 9 === 8 ? `SPE-${40000 + i}` : null,
			step: i % 5 === 4 ? null : i,
			repo: i % 11 === 10 ? null : "swcstudiospace/agent-substrate",
			branch: i % 7 === 6 ? null : "gsd/v1-11-94-storage-eval",
			actor: (i % 6 === 5 ? "human" : "agent") as "human" | "agent",
			kind,
			summary: `eval summary ${i} session ${s}`,
			payload,
			prev,
		};
		const event = { ...unhashed, hash: eventHash(unhashed) } as GenEvent;
		perSessionPrev.set(session, event.hash);
		events.push(event);
	}
	// Designated payload-pair event: a fixed 40-hex value under head_key.
	const session0 = sessions[0];
	if (session0 === undefined) throw new Error("generate: sessions is empty");
	const graph0 = graphs[0];
	if (graph0 === undefined) throw new Error("generate: graphs is empty");
	const pairPrev = perSessionPrev.get(session0) ?? null;
	const pairUnhashed = {
		id: `evt_pair${hex(rand, 8)}`,
		ts: new Date(BASE_TS + 3600_000).toISOString(),
		surface: "omp" as const,
		session_id: session0,
		graph_id: graph0,
		node_id: "n0",
		linear_identifier: null,
		step: 1,
		repo: "swcstudiospace/agent-substrate",
		branch: null,
		actor: "agent" as const,
		kind: "commit" as const,
		summary: "eval pair marker commit",
		payload: { head_key: pairValue },
		prev: pairPrev,
	};
	const pairEvent = { ...pairUnhashed, hash: eventHash(pairUnhashed) } as GenEvent;
	events.push(pairEvent);
	return { events, pairEventId: pairEvent.id, sessions, graphs };
}

function stable(value: unknown): string {
	if (value === null || value === undefined) return "null";
	if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
	if (typeof value === "object") {
		const entries = Object.entries(value as Record<string, unknown>)
			.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
			.map(([k, v]) => `${JSON.stringify(k)}:${stable(v)}`);
		return `{${entries.join(",")}}`;
	}
	return JSON.stringify(value);
}

/** A stored payload, parsed and proven an object: a non-object payload is corrupt data, never an empty object. */
function parseRowPayload(payload: unknown, session: string, id: string): Record<string, unknown> {
	const parsed: unknown = JSON.parse(String(payload ?? "{}"));
	if (!isRecord(parsed)) throw new Error(`event ${id} in session ${session} has a non-object payload`);
	return parsed;
}

type Ledger = Pick<
	GreptimeClient,
	| "insertEvent"
	| "queryEvents"
	| "eventsByIds"
	| "cursorPosition"
	| "readEvents"
	| "readRecentEvents"
	| "hourLeaves"
	| "anchorForPeriod"
>;

interface TimedQuery {
	set: string;
	name: string;
	ms: number[];
	count: number;
	snapshot: string;
}

async function main(): Promise<void> {
	const gitHead = (await Bun.$`git rev-parse HEAD`.text()).trim();
	const startedAt = new Date().toISOString();
	await Bun.$`mkdir -p ${OUT}/rows`.quiet();

	let ledger: Ledger;
	let closeLedger: () => Promise<void> = async () => {};
	let scratchDb = "";
	let dropScratch: () => Promise<boolean> = async () => false;

	if (SOURCE === "dual") {
		if (!GT_URL || !GT_USER || !GT_PASS) throw new Error("EVAL_GT_URL/EVAL_GT_USER/EVAL_GT_PASS are required for --source dual");
		scratchDb = `ledger_eval_${RUN_ID.replace(/-/g, "_")}`;
		const auth = `Basic ${Buffer.from(`${GT_USER}:${GT_PASS}`).toString("base64")}`;
		const create = await fetch(`${GT_URL}/v1/sql?db=public`, {
			method: "POST",
			headers: { "content-type": "application/x-www-form-urlencoded", authorization: auth },
			body: new URLSearchParams({ sql: `CREATE DATABASE "${scratchDb}"` }),
		});
		if (!create.ok && !((await create.text()).includes("exists"))) throw new Error(`create scratch db failed: ${create.status}`);
		const client = new GreptimeClient({ url: GT_URL, user: GT_USER, password: GT_PASS, db: scratchDb }, { clock: () => clockNow() });
		await client.migrate();
		ledger = client;
		dropScratch = async () => {
			const res = await fetch(`${GT_URL}/v1/sql?db=public`, {
				method: "POST",
				headers: { "content-type": "application/x-www-form-urlencoded", authorization: auth },
				body: new URLSearchParams({ sql: `DROP DATABASE "${scratchDb}"` }),
			}).catch(() => null);
			return res?.ok ?? false;
		};
	} else {
		if (!PG_ADMIN_URL) throw new Error("EVAL_PG_ADMIN_URL is required for --source timescale");
		scratchDb = `ledger_eval_${RUN_ID.replace(/-/g, "_")}`;
		const admin = new SQL(PG_ADMIN_URL);
		await admin.unsafe(`CREATE DATABASE "${scratchDb}"`);
		await admin.close();
		const evalUrl = new URL(PG_ADMIN_URL);
		evalUrl.pathname = `/${scratchDb}`;
		const ts = new TimescaleLedger(evalUrl.toString(), { clock: () => clockNow() });
		await ts.migrate();
		ledger = ts;
		closeLedger = () => ts.close();
		dropScratch = async () => {
			const admin2 = new SQL(PG_ADMIN_URL);
			await admin2.unsafe(`DROP DATABASE "${scratchDb}"`).catch(() => []);
			await admin2.close();
			return true;
		};
	}

	// Fixed ingest clock shared by both sources: identical ingested_at series.
	let clockSeq = 0;
	function clockNow(): number {
		return INGEST0 + clockSeq++ * 1000;
	}

	const rssSamples: number[] = [];
	let rssPeak = 0;
	const rssTimer = setInterval(() => {
		const rss = process.memoryUsage().rss;
		rssSamples.push(rss);
		if (rss > rssPeak) rssPeak = rss;
	}, 25);

	const queries: TimedQuery[] = [];
	const snapshots: Record<string, string> = {};

	async function timed(set: string, name: string, fn: () => Promise<unknown>, snap: (out: unknown) => unknown): Promise<void> {
		for (let w = 0; w < WARMUP; w++) await fn();
		const ms: number[] = [];
		let count = 0;
		let first = "";
		for (let k = 0; k < ITERS; k++) {
			const t0 = performance.now();
			const out = await fn();
			ms.push(performance.now() - t0);
			if (k === 0) {
				first = stable(snap(out));
				const rows = out as Array<Record<string, unknown>> | undefined;
				count = Array.isArray(rows) ? rows.length : -1;
			}
		}
		queries.push({ set, name, ms, count, snapshot: first });
		snapshots[`${set}/${name}`] = first;
	}

	const { events, sessions, graphs } = generate(SEED, N_EVENTS);
	for (const event of events) await ledger.insertEvent(event);

	// Timed appends: fresh events extending the same chains.
	const appendMs: number[] = [];
	for (let i = 0; i < N_APPENDS; i++) {
		const sessionRaw = sessions[i % sessions.length];
		if (sessionRaw === undefined) throw new Error("append: session index out of range");
		const session = sessionRaw;
		const graphRaw = graphs[i % graphs.length];
		if (graphRaw === undefined) throw new Error("append: graph index out of range");
		const graph = graphRaw;
		const tipRows = await ledger.queryEvents({ match: { session_id: session }, order: "desc", limit: 500 });
		const tipFirst = tipRows[0];
		const tip = tipFirst !== undefined ? String(tipFirst.hash) : null;
		const unhashed = {
			id: `evt_append${hex(mulberry32(SEED + 7919 + i), 8)}${i.toString(16).padStart(4, "0")}`,
			ts: new Date(BASE_TS + TS_SPAN_MS + i * 1000).toISOString(),
			surface: "omp" as const,
			session_id: session,
			graph_id: graph,
			node_id: `n${i % 4}`,
			linear_identifier: null,
			step: N_EVENTS + i,
			repo: "swcstudiospace/agent-substrate",
			branch: "gsd/v1-11-94-storage-eval",
			actor: "agent" as const,
			kind: "note" as const,
			summary: `eval append ${i}`,
			payload: { outcome: "accepted", entry_id: `entry-append-${i}` },
			prev: tip,
		};
		const event = { ...unhashed, hash: eventHash(unhashed) } as SubstrateEvent;
		const t0 = performance.now();
		await ledger.insertEvent(event);
		appendMs.push(performance.now() - t0);
	}
	const totalRows = N_EVENTS + 1 + N_APPENDS;
	queries.push({ set: "w", name: "append", ms: appendMs, count: 1, snapshot: stable({ appends: N_APPENDS }) });

	// Anchor row over the ingested hour (same content both sources).
	const leaves0 = await ledger.hourLeaves(HOUR);
	const root0 = merkleRootHex(leaves0.map((l) => l.hash));
	const anchor = {
		period_start: new Date(HOUR).toISOString(),
		period_end: new Date(HOUR + HOUR_MS).toISOString(),
		root: root0 ?? "",
		event_count: leaves0.length,
		memo: `eval anchor ${leaves0.length} events`,
		tx_sig: "sig-eval",
		signer: "signer-eval",
		cluster: "devnet" as const,
		slot: 1,
		anchored_at: new Date(HOUR + HOUR_MS).toISOString(),
	};
	if (SOURCE === "dual") {
		await (ledger as GreptimeClient).insertAnchor(anchor);
	} else {
		await (ledger as TimescaleLedger).insertAnchor(anchor);
	}

	const S0 = sessions[0];
	if (S0 === undefined) throw new Error("no sessions generated");
	const G0 = graphs[0];
	if (G0 === undefined) throw new Error("no graphs generated");
	const SINCE = new Date(BASE_TS).toISOString();
	const UNTIL = new Date(BASE_TS + TS_SPAN_MS + N_APPENDS * 1000 + 60_000).toISOString();
	const rowSnap = (out: unknown): unknown => canonRows(out as Array<Record<string, unknown>>);
	/** `eventsByIds` with bare ids is order-free on both stores, so compare as sets. */
	const rowSnapById = (out: unknown): unknown =>
		canonRows([...(out as Array<Record<string, unknown>>)].sort((a, b) => (String(a.id) < String(b.id) ? -1 : 1)));

	await timed("r", "session-desc", () => ledger.queryEvents({ match: { session_id: S0 }, order: "desc", limit: 50, includePayload: true }), rowSnap);
	await timed(
		"r",
		"graph-kind-asc",
		() => ledger.queryEvents({ match: { graph_id: G0, kind: "note" }, order: "asc", limit: 100, includePayload: true }),
		rowSnap,
	);
	await timed("r", "window-desc", () => ledger.queryEvents({ since: SINCE, until: UNTIL, order: "desc", limit: 50 }), rowSnap);
	await timed(
		"r",
		"payload-pair",
		() => {
			const lastForPair = events[events.length - 1];
			if (lastForPair === undefined) throw new Error("no events for payload-pair query");
			return ledger.queryEvents({
				payloadPair: { key: "head_key", value: (lastForPair.payload as Record<string, unknown>).head_key as string },
				includePayload: true,
			});
		},
		rowSnap,
	);
	await timed("r", "recent", () => ledger.readRecentEvents("graph_id", G0, 20), rowSnap);
	await timed("r", "graph-full", () => ledger.readEvents("graph_id", G0), rowSnap);

	const leaseView = (out: unknown): unknown => {
		const v = out as { value: Map<string, unknown>; nodes: Map<string, LeaseNode>; truncated: boolean; events: number };
		return {
			value: [...v.value.entries()].sort(([a], [b]) => (a < b ? -1 : 1)),
			nodes: [...v.nodes.entries()].sort(([a], [b]) => (a < b ? -1 : 1)),
			truncated: v.truncated,
			events: v.events,
		};
	};
	await timed("c", "leases", () => readLedgerLeases(ledger, SINCE, 500), leaseView);
	const leaseNodes: LeaseNode[] = [];
	{
		const seen = new Set<string>();
		for (const e of events) {
			if (e.graph_id === null || e.node_id === null) continue;
			const key = `${e.graph_id}/${e.node_id}`;
			if (seen.has(key)) continue;
			seen.add(key);
			leaseNodes.push({ graph_id: e.graph_id, node_id: e.node_id });
			if (leaseNodes.length >= 8) break;
		}
	}
	await timed("c", "latest-leases", () => readLedgerLatestLeases(ledger, leaseNodes, 8), leaseView);
	await timed(
		"c",
		"memory-ids",
		() =>
			readLedgerMemoryIds(ledger, SINCE, 500).then((r) => ({
				value: [...r.value].sort(),
				truncated: r.truncated,
				events: r.events,
			})),
		(out) => out,
	);

	let leavesSnap: Array<{ event_id: string; ingested_at: number; hash: string }> = [];
	await timed("v", "hour-leaves", () => ledger.hourLeaves(HOUR), (out) => {
		leavesSnap = out as typeof leavesSnap;
		return out;
	});
	await timed(
		"v",
		"events-by-ids",
		() => ledger.eventsByIds(leavesSnap.map((l) => l.event_id), true),
		rowSnapById,
	);
	await timed("v", "anchor-for-period", () => ledger.anchorForPeriod(HOUR), (out) => out);
	await timed(
		"v",
		"verify-chain",
		async () => {
			const perSession: Array<{ session: string; ok: boolean; events: number; brokenAt?: string }> = [];
			for (const session of sessions) {
				const rows = await ledger.readEvents("session_id", session);
				const mapped = rows.map((row) => ({
					id: String(row.id),
					ts: new Date(Number(row.ts)).toISOString(),
					surface: String(row.surface),
					session_id: row.session_id === null ? null : String(row.session_id),
					graph_id: row.graph_id === null ? null : String(row.graph_id),
					node_id: row.node_id === null ? null : String(row.node_id),
					linear_identifier: row.linear_identifier === null ? null : String(row.linear_identifier),
					step: row.step === null ? null : Number(row.step),
					repo: row.repo === null ? null : String(row.repo),
					branch: row.branch === null ? null : String(row.branch),
					actor: String(row.actor),
					kind: String(row.kind),
					summary: String(row.summary),
					payload: parseRowPayload(row.payload, session, String(row.id)),
					hash: String(row.hash),
					prev: row.prev === null ? null : String(row.prev),
				})) as SubstrateEvent[];
				const result = verifyChain(inChainOrder(mapped));
				perSession.push(
					result.ok
						? { session, ok: true as const, events: mapped.length }
						: { session, ok: false as const, events: mapped.length, brokenAt: result.brokenAt },
				);
			}
			return { perSession, root: merkleRootHex(leavesSnap.map((l) => l.hash)) };
		},
		(out) => out,
	);

	clearInterval(rssTimer);
	rssPeak = Math.max(rssPeak, process.memoryUsage().rss);

	let capacity: unknown;
	if (SOURCE === "dual") {
		capacity = await (ledger as GreptimeClient).capacity();
	} else {
		const ts = ledger as TimescaleLedger;
		capacity = { tables: await ts.capacity(), databaseBytes: await ts.databaseBytes() };
	}

	let loadavg = "n/a";
	try {
		loadavg = (await Bun.$`cat /proc/loadavg`.text()).trim();
	} catch {
		loadavg = "n/a";
	}
	const meta = {
		runId: RUN_ID,
		source: SOURCE,
		resolvedFrom: process.env.SUBSTRATE_LEDGER_SOURCE ?? "(unset)",
		seed: SEED,
		seededEvents: events.length,
		appends: N_APPENDS,
		totalRows,
		iters: ITERS,
		warmup: WARMUP,
		gitHead,
		startedAt,
		scratchDb,
		argv: process.argv.slice(2),
		host: { loadavg: String(loadavg).split(" ").slice(0, 3).join(" "), cpus: navigator.hardwareConcurrency },
	};
	await Bun.write(`${OUT}/meta.json`, `${JSON.stringify(meta, null, 2)}\n`);
	await Bun.write(`${OUT}/queries.jsonl`, `${queries.map((q) => JSON.stringify({ runId: RUN_ID, source: SOURCE, ...q })).join("\n")}\n`);
	await Bun.write(`${OUT}/snapshots.json`, `${JSON.stringify(snapshots, null, 2)}\n`);
	await Bun.write(`${OUT}/rss.json`, `${JSON.stringify({ peakBytes: rssPeak, samples: rssSamples.length }, null, 2)}\n`);
	await Bun.write(`${OUT}/capacity.json`, `${JSON.stringify(capacity, null, 2)}\n`);

	await closeLedger();
	const dropped = await dropScratch();
	await Bun.write(`${OUT}/meta.json`, `${JSON.stringify({ ...meta, scratchDropped: dropped }, null, 2)}\n`);
	console.log(`done source=${SOURCE} run=${RUN_ID} rows=${totalRows} queries=${queries.length} rssPeak=${rssPeak} dropped=${dropped}`);
}

await main();
