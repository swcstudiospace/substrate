#!/usr/bin/env bun
/**
 * The operator's cross-resource consistency checks (v1.19 phase 132). One command each, run by hand:
 *
 *   bun run check:resources verify   [--period YYYY-MM-DD]             XFD-31: one day's event hashes in every store, and the plane clocks (XFD-37)
 *   bun run check:resources triple   [--period YYYY-MM-DD]             XFD-36: ledger, Databend and Iceberg heads and counts
 *   bun run check:resources parity   [--sample N] [--seed TEXT]        XFD-35: which sampled ids Qdrant, LightRAG and Anda hold
 *   bun run check:resources forget   --id fg_...                       XFD-38: whether every derived plane dropped the forgotten entries
 *   bun run check:resources backfill --plane databend|iceberg --from DAY --to DAY | --plane qdrant
 *                                [--max-rows N] [--batch N] [--cursor FILE] [--apply]   XFD-39
 *
 * Every command takes `--json`. `--period` is a finished UTC day; the default is yesterday. `--to` is exclusive.
 *
 * Report-only: nothing is repaired. `backfill` is a dry run unless `--apply` is given, and `--apply` needs `--cursor`, the file
 * that lets a stopped run resume. Findings are `consistency.finding` events in the output; with `SUBSTRATE_CONSISTENCY_EVENTS=on`
 * they are appended to the ledger too. Output holds counts, ids and hashes, never document text, a URL or an error message.
 *
 * It opens no `Substrate`: one would load and drain the live queue files beside the running server.
 *
 * Exit codes: 0 clean (or a backfill that ran to its bound); 1 incomplete: a store failed, is absent or cannot answer;
 * 2 usage; 3 the check found a difference.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { SQL } from "bun";
import { z } from "zod";
import { loadConfig, type SubstrateConfig } from "./config.ts";
import { ConfigError } from "./config-error.ts";
import { EXIT, type TickResult } from "./cross-layer-reconcile-run.ts";
import type { NoteWriter } from "./cross-layer-reconcile.ts";
import { directNoteWriter } from "./direct-note-writer.ts";
import { ExtraPlanes } from "./extra-planes.ts";
import { BACKFILL_MAX_ROWS, BACKFILL_PLANES, type BackfillPlane, type BackfillPorts, type BackfillReport, runBackfill } from "./fabric/backfill.ts";
import { type ConsistencyEvent, consistencyEvent, consistencyEventsOn, publishConsistencyEvents } from "./fabric/consistency-events.ts";
import {
	andaEntryProbe,
	databendBackfill,
	type EntryItem,
	forgetProbes,
	forgottenEntries,
	hindsightEntryProbe,
	icebergBackfill,
	icebergManifest,
	lightragDocumentProbe,
	paritySample,
	type PlaneClock,
	planeClocks,
	qdrantBackfill,
	qdrantEntryProbe,
	readManifests,
} from "./fabric/consistency-live.ts";
import { type ManifestReads, type ManifestReport, type TripleReport, tripleCheck, verifyManifests } from "./fabric/manifest.ts";
import { type PresenceProbe, sampleParity, verifyForget } from "./fabric/presence.ts";
import { GreptimeClient, INGEST_LAG_MS } from "./greptime.ts";
import { type OpenedLakehouse, openLakehouse } from "./iceberg-lakehouse-open.ts";
import { IndexStore } from "./index-store.ts";
import { dayStartMs } from "./ledger-period-archive.ts";
import { forgetMarker } from "./memory-forget.ts";
import { createDatabendClient } from "./planes/databend.ts";
import { hindsightFromEnv } from "./planes/hindsight.ts";
import { createLightragBulkPlane } from "./planes/lightrag-bulk.ts";
import { PlaneConfigError } from "./planes/plane-kit.ts";
import { createTeiClient } from "./planes/tei.ts";
import { redact } from "./redact.ts";
import { isRemoteTeiGateOn } from "./remote-tei-route.ts";
import { TimescaleLedger } from "./timescale-ledger.ts";

const DAY_MS = 86_400_000;
export const PARITY_SAMPLE_DEFAULT = 50;
export const PARITY_SAMPLE_MAX = 500;

const USAGE = "usage: cross-resource-run.ts verify|triple [--period DAY] | parity [--sample N] [--seed TEXT] | forget --id FORGET_ID | backfill --plane databend|iceberg --from DAY --to DAY | --plane qdrant [--max-rows N] [--batch N] [--cursor FILE] [--apply]  (all: [--json])\n";

/** Why one of the catalogue's planes has no backfill. The engine is the same for all four; this one has no source to read. */
const NO_BACKFILL: Readonly<Partial<Record<BackfillPlane, string>>> = {
	clickhouse: "its only source is the Redpanda topic, which the telemetry sink already resumes from its committed offsets",
};

export interface BackfillRequest {
	plane: BackfillPlane;
	/** ISO bounds, `to` exclusive; null for a plane whose source has no period. */
	range: { from: string; to: string } | null;
	apply: boolean;
	batch: number | undefined;
	maxRows: number | undefined;
	cursorFile: string | null;
}

export type ConsistencyArgs =
	| { command: "verify"; period: string; json: boolean }
	| { command: "triple"; period: string; json: boolean }
	| { command: "parity"; sample: number; seed: string; json: boolean }
	| { command: "forget"; forgetId: string; json: boolean }
	| ({ command: "backfill"; json: boolean } & BackfillRequest)
	| { command: "refused"; problem: string };

const COMMANDS = ["verify", "triple", "parity", "forget", "backfill"] as const;
/** The options each command takes, beside `--json`. */
const OPTIONS: Readonly<Record<(typeof COMMANDS)[number], readonly string[]>> = {
	verify: ["period"],
	triple: ["period"],
	parity: ["sample", "seed"],
	forget: ["id"],
	backfill: ["plane", "from", "to", "max-rows", "batch", "cursor", "apply"],
};

const refused = (problem: string): Extract<ConsistencyArgs, { command: "refused" }> => ({ command: "refused", problem });
const wholeNumber = (raw: string | undefined): number | undefined => (raw === undefined ? undefined : /^\d{1,9}$/.test(raw) ? Number(raw) : Number.NaN);

/** Anything outside the forms above is refused before a store is opened. */
export function parseConsistencyArgs(argv: readonly string[], nowMs: number): ConsistencyArgs {
	const [name, ...rest] = argv;
	const command = COMMANDS.find((known) => known === name);
	if (command === undefined) return refused("name one command: verify, triple, parity, forget or backfill");
	const text = { type: "string" } as const;
	const flag = { type: "boolean" } as const;
	let values: { json?: boolean; apply?: boolean; period?: string; sample?: string; seed?: string; id?: string; plane?: string; from?: string; to?: string; "max-rows"?: string; batch?: string; cursor?: string };
	try {
		({ values } = parseArgs({ args: rest, strict: true, allowPositionals: false, options: { json: flag, apply: flag, period: text, sample: text, seed: text, id: text, plane: text, from: text, to: text, "max-rows": text, batch: text, cursor: text } }));
	} catch {
		return refused("unknown argument, or an option without its value");
	}
	const stray = Object.keys(values).find((option) => option !== "json" && !OPTIONS[command].includes(option));
	if (stray !== undefined) return refused(`${command} does not take --${stray}`);
	const json = values.json === true;
	if (command === "verify" || command === "triple") {
		const period = values.period ?? new Date(nowMs - INGEST_LAG_MS - DAY_MS).toISOString().slice(0, 10);
		const start = dayStartMs(period);
		if (!Number.isFinite(start)) return refused("--period is a UTC day, YYYY-MM-DD");
		// A day still being written is read at four different moments, so its newest events would look like differences.
		if (start + DAY_MS + INGEST_LAG_MS > nowMs) return refused("--period is not over yet: only a finished UTC day can be compared");
		return { command, period, json };
	}
	if (command === "parity") {
		const sample = wholeNumber(values.sample) ?? PARITY_SAMPLE_DEFAULT;
		if (!(sample >= 1 && sample <= PARITY_SAMPLE_MAX)) return refused(`--sample is a whole number from 1 to ${PARITY_SAMPLE_MAX}`);
		return { command, sample, seed: values.seed ?? new Date(nowMs).toISOString().slice(0, 10), json };
	}
	if (command === "forget") {
		const forgetId = values.id ?? "";
		try {
			forgetMarker(forgetId);
		} catch {
			return refused('forget needs --id, "fg_" followed by 26 lowercase hex characters');
		}
		return { command, forgetId, json };
	}
	const plane = BACKFILL_PLANES.find((name) => name === values.plane);
	if (plane === undefined) return refused(`backfill needs --plane, one of ${BACKFILL_PLANES.join(", ")}`);
	const missing = NO_BACKFILL[plane];
	if (missing !== undefined) return refused(`${plane} has no backfill: ${missing}`);
	const batch = wholeNumber(values.batch);
	const maxRows = wholeNumber(values["max-rows"]);
	if (Number.isNaN(batch) || Number.isNaN(maxRows)) return refused("--batch and --max-rows are whole numbers");
	if (batch !== undefined && !(batch >= 1 && batch <= 1000)) return refused("--batch is a whole number from 1 to 1000");
	if (maxRows !== undefined && !(maxRows >= 1 && maxRows <= BACKFILL_MAX_ROWS)) return refused(`--max-rows is a whole number from 1 to ${BACKFILL_MAX_ROWS}`);
	const apply = values.apply === true;
	const cursorFile = values.cursor ?? null;
	if (apply && cursorFile === null) return refused("--apply needs --cursor FILE, or a stopped run could not resume");
	let range: BackfillRequest["range"] = null;
	if (plane === "databend" || plane === "iceberg") {
		const from = dayStartMs(values.from ?? "");
		const to = dayStartMs(values.to ?? "");
		if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return refused(`${plane} needs --from DAY and a later --to DAY (UTC, YYYY-MM-DD, --to exclusive)`);
		range = { from: new Date(from).toISOString(), to: new Date(to).toISOString() };
	} else if (values.from !== undefined || values.to !== undefined) return refused(`${plane} takes no --from or --to: its source is every entry in force`);
	return { command, plane, range, apply, batch, maxRows, cursorFile, json };
}

const CursorFile = z.object({ scope: z.string(), cursor: z.string() });

/**
 * The cursor file of one backfill. It names the plane and range it belongs to, so a cursor is never applied to another run's
 * source: a file that says otherwise, or cannot be parsed, throws. Written by rename, so a kill leaves the old cursor or the new.
 */
export function cursorFilePorts(path: string | null, scope: string): Pick<BackfillPorts<never>, "loadCursor" | "saveCursor"> {
	return {
		async loadCursor() {
			if (path === null || !existsSync(path)) return null;
			const saved = CursorFile.parse(JSON.parse(readFileSync(path, "utf8")));
			if (saved.scope !== scope) throw new Error("the cursor file belongs to another backfill");
			return saved.cursor;
		},
		async saveCursor(cursor) {
			if (path === null) throw new Error("no cursor file");
			writeFileSync(`${path}.tmp`, `${JSON.stringify({ scope, cursor })}\n`, { mode: 0o600 });
			renameSync(`${path}.tmp`, path);
		},
	};
}

/** What the commands read. Each opens only what it uses; `null` means the index is not configured. */
export interface ConsistencyStores {
	manifests(period: string): Promise<ManifestReads>;
	clocks(): Promise<PlaneClock[]>;
	parity(sample: number, seed: string): Promise<{ items: EntryItem[]; probes: PresenceProbe<EntryItem>[] } | null>;
	forget(forgetId: string): Promise<{ items: EntryItem[]; probes: PresenceProbe<EntryItem>[] } | null>;
	/** Runs the request, or answers why it cannot in a fixed phrase. */
	backfill(request: BackfillRequest): Promise<BackfillReport | string>;
	/** The ledger writer, when `SUBSTRATE_CONSISTENCY_EVENTS` is on. */
	writer: NoteWriter | null;
}

function verifyEvents(report: ManifestReport, clocks: readonly PlaneClock[]): ConsistencyEvent[] {
	return [
		...report.stores.flatMap((row) =>
			row.verdict === "mismatch"
				? [consistencyEvent({ check: "verify", plane: row.store, code: "mismatch", count: row.mismatches.total, hashes: row.hashes })]
				: row.verdict === "failed"
					? [consistencyEvent({ check: "verify", plane: row.store, code: "failed", count: 1 })]
					: [],
		),
		...report.stores.filter((row) => row.degradedSkew > 0).map((row) => consistencyEvent({ check: "verify", plane: row.store, code: "skew", count: row.degradedSkew })),
		...clocks.filter((clock) => clock.state !== "ok").map((clock) => consistencyEvent({ check: "verify", plane: clock.plane, code: clock.state === "degraded-skew" ? "skew" : "failed", count: 1 })),
	];
}

const tripleEvents = (report: TripleReport): ConsistencyEvent[] => [
	...report.diverging.map(({ leg, on }) => consistencyEvent({ check: "triple", plane: leg, code: "diverged", count: on.length })),
	...report.legs.filter((leg) => leg.state === "failed").map((leg) => consistencyEvent({ check: "triple", plane: leg.leg, code: "failed", count: 1 })),
];

const reasonOf = (reason: string | null): string => (reason === null ? "" : ` (${reason})`);

interface Outcome {
	code: number;
	report: object;
	lines: string[];
	events: ConsistencyEvent[];
}

const NO_INDEX: Outcome = { code: EXIT.usage, report: { error: "SUBSTRATE_PG_URL is not set" }, lines: ["SUBSTRATE_PG_URL is not set"], events: [] };

async function execute(args: Exclude<ConsistencyArgs, { command: "refused" }>, stores: ConsistencyStores, now: () => number): Promise<Outcome> {
	if (args.command === "verify") {
		const [reads, clocks] = await Promise.all([stores.manifests(args.period), stores.clocks()]);
		const report = verifyManifests(args.period, reads, now());
		const events = verifyEvents(report, clocks);
		return {
			code: report.mismatches > 0 ? EXIT.mismatch : report.clean && events.length === 0 ? EXIT.clean : EXIT.failed,
			report: { ...report, clocks },
			lines: [
				`verify ${report.period}: ${report.mismatches} mismatches, reference=${report.reference ?? "none"}`,
				...report.stores.map((row) => `  ${row.store}: ${row.verdict}${reasonOf(row.reason)} rows=${row.rows} compared=${row.compared} mismatches=${row.mismatches.total} unjudged=${row.unjudged}${row.degradedSkew > 0 ? ` degraded-skew=${row.degradedSkew}` : ""}`),
				...clocks.map((clock) => `  clock ${clock.plane}: ${clock.state} skew=${clock.skewMs === null ? "n/a" : `${clock.skewMs}ms`}`),
			],
			events,
		};
	}
	if (args.command === "triple") {
		const report = tripleCheck(args.period, await stores.manifests(args.period));
		return {
			code: report.verdict === "diverged" ? EXIT.mismatch : report.verdict === "agree" ? EXIT.clean : EXIT.failed,
			report,
			lines: [
				`triple ${report.period}: ${report.verdict}${report.diverging.map(({ leg, on }) => ` ${leg}[${on.join(",")}]`).join("")}`,
				...report.legs.map((leg) => `  ${leg.leg}: ${leg.state}${reasonOf(leg.reason)} count=${leg.count ?? "n/a"} head=${leg.head ?? "n/a"}`),
			],
			events: tripleEvents(report),
		};
	}
	if (args.command === "parity") {
		const asked = await stores.parity(args.sample, args.seed);
		if (asked === null) return NO_INDEX;
		const report = await sampleParity(asked.items, asked.probes);
		return {
			code: report.verdict === "drift" ? EXIT.mismatch : report.verdict === "parity" ? EXIT.clean : EXIT.failed,
			report: { seed: args.seed, ...report },
			lines: [`parity seed=${args.seed}: ${report.verdict}, sampled=${report.sampled}`, ...report.planes.map((row) => `  ${row.plane}: ${row.state}${reasonOf(row.reason)} sampled=${row.sampled} present=${row.present} absent=${row.absent}`)],
			events: report.events,
		};
	}
	if (args.command === "forget") {
		const asked = await stores.forget(args.forgetId);
		if (asked === null) return NO_INDEX;
		const report = await verifyForget(args.forgetId, asked.items, asked.probes);
		return {
			code: report.verdict === "survivors" ? EXIT.mismatch : report.verdict === "confirmed" ? EXIT.clean : EXIT.failed,
			report,
			lines: [
				`forget ${report.forgetId}: ${report.verdict}, entries=${report.entries}`,
				...report.planes.map((row) => `  ${row.plane}: ${row.confirmed ? "absent" : row.state}${reasonOf(row.reason)}${row.survivors.length > 0 ? ` survivors=${row.survivors.join(",")}` : ""}`),
			],
			events: report.events,
		};
	}
	const report = await stores.backfill(args);
	if (typeof report === "string") return { code: EXIT.usage, report: { error: report }, lines: [report], events: [] };
	return {
		code: report.stopped === "exhausted" || report.stopped === "row-cap" ? EXIT.clean : EXIT.failed,
		report,
		lines: [
			`backfill ${report.plane} ${report.mode}: ${report.stopped}${report.resumed ? ", resumed" : ""}, rows=${report.rows} fresh=${report.fresh} duplicates=${report.duplicates} written=${report.written}`,
			...report.ranges.map((range) => `  ${range.from} .. ${range.to}: rows=${range.rows} fresh=${range.fresh}`),
		],
		events: [],
	};
}

/** One command over the given stores: its text, and its exit code. */
export async function runConsistency(args: Exclude<ConsistencyArgs, { command: "refused" }>, stores: ConsistencyStores, now: () => number = Date.now): Promise<TickResult> {
	const outcome = await execute(args, stores, now);
	const said = await publishConsistencyEvents(outcome.events, stores.writer, args.json);
	return {
		code: said.failed > 0 && outcome.code === EXIT.clean ? EXIT.failed : outcome.code,
		stdout: args.json ? `${JSON.stringify({ ...outcome.report, events: outcome.events })}\n` : `${outcome.lines.join("\n")}\n${said.stdout}`,
		stderr: said.stderr,
	};
}

/** {@link openLakehouse} for a check: a bad setting is answered like a missing one, so it fails the Iceberg leg alone. */
function lakehouseFor(env: Record<string, string | undefined>): OpenedLakehouse | string | null {
	try {
		return openLakehouse(env);
	} catch (cause) {
		// Both name the variable and never its value.
		if (cause instanceof PlaneConfigError || cause instanceof ConfigError) return cause.message;
		throw cause;
	}
}

/** The live stores of `config`. `close` releases whatever a command opened. */
export function openStores(config: SubstrateConfig, env: Record<string, string | undefined>): { stores: ConsistencyStores; close(): Promise<void> } {
	const closers: Array<() => Promise<unknown>> = [];
	const greptime = config.greptime === null ? null : new GreptimeClient(config.greptime, { ledger: config.ledger });
	const databend = createDatabendClient(config.databend);
	const url = config.postgresUrl;
	const openSql = (): SQL | null => {
		if (!url) return null;
		const sql = new SQL(url, { max: 4 });
		closers.push(() => sql.close({ timeout: 1 }));
		return sql;
	};
	const openIndex = (): IndexStore | null => {
		if (!url) return null;
		const index = new IndexStore(url);
		closers.push(() => index.close());
		return index;
	};
	const openPlanes = async (): Promise<ExtraPlanes> => {
		const planes = await ExtraPlanes.start(config.extraPlanes);
		closers.push(() => planes.stop());
		return planes;
	};
	// The per-feature modes reach Anda on their own, as in the server's own wiring.
	const andaConfigured = config.anda !== null && (config.anda.mode !== "off" || config.anda.recallMode !== "off" || config.anda.ledgerMode !== "off");
	const stores: ConsistencyStores = {
		writer: greptime !== null && consistencyEventsOn(env) ? directNoteWriter(greptime, config.allowDeduplicatingLedger) : null,
		async manifests(period) {
			const sql = openSql();
			let timescale: Parameters<typeof readManifests>[0]["timescale"] = null;
			if (sql !== null && url) {
				const ledger = new TimescaleLedger(url);
				closers.push(() => ledger.close());
				timescale = { sql, ledger };
			}
			const lakehouse = lakehouseFor(env);
			const iceberg =
				lakehouse === null
					? undefined
					: typeof lakehouse === "string"
						? async () => ({ state: "failed" as const, reason: lakehouse })
						: (day: string) => icebergManifest(lakehouse.lake, day);
			return readManifests({ greptime, timescale, databend, iceberg }, period);
		},
		async clocks() {
			return planeClocks({ sql: openSql(), databend, clickhouse: (await openPlanes()).clickhouse });
		},
		async parity(sample, seed) {
			const [sql, index] = [openSql(), openIndex()];
			if (sql === null || index === null) return null;
			const lightrag = config.docsBackend === "lightrag" ? config.lightrag : null;
			const items = await paritySample(sql, config.corpus.enabled ? index.corpusStore() : null, sample, seed);
			return { items, probes: [qdrantEntryProbe((await openPlanes()).qdrant, "content"), lightragDocumentProbe(lightrag === null || !config.corpus.enabled ? null : createLightragBulkPlane(lightrag)), andaEntryProbe(andaConfigured)] };
		},
		async forget(forgetId) {
			const [sql, index] = [openSql(), openIndex()];
			if (sql === null || index === null) return null;
			const entries = await forgottenEntries(sql, index, forgetId);
			const hindsight = hindsightEntryProbe(hindsightFromEnv(env), entries, (entry) => index.memoryDocumentShared(entry));
			return {
				items: [...entries.values()].map((entry): EntryItem => ({ id: entry.id, cls: "memory", kind: entry.kind, contentHash: entry.entry_hash })),
				probes: forgetProbes({ hindsight, qdrant: (await openPlanes()).qdrant, databend, andaConfigured }),
			};
		},
		async backfill(request) {
			const { plane, range, apply, batch, maxRows, cursorFile } = request;
			const cursor = cursorFilePorts(cursorFile, range === null ? plane : `${plane}:${range.from}:${range.to}`);
			if (plane === "databend" && range !== null) {
				if (greptime === null) return "GREPTIME_URL is not set";
				if (!databend.configured) return "DATABEND_URL is not set";
				return runBackfill(plane, databendBackfill(greptime, databend, range, cursor), { apply, batch, maxRows });
			}
			if (plane === "iceberg" && range !== null) {
				const lakehouse = lakehouseFor(env);
				if (lakehouse === null) return "SUBSTRATE_ICEBERG is off";
				if (typeof lakehouse === "string") return lakehouse;
				if (apply && !lakehouse.commit) return "--apply needs SUBSTRATE_ICEBERG=enforce";
				return runBackfill(plane, icebergBackfill(lakehouse.archive, lakehouse.lake, range, cursor), { apply, batch, maxRows });
			}
			// Only Qdrant is filled from the index. A ranged plane that arrives without its range must not fill Qdrant instead.
			if (plane !== "qdrant") return `${plane} backfill needs a day range`;
			const index = openIndex();
			if (index === null) return "SUBSTRATE_PG_URL is not set";
			const { qdrant } = await openPlanes();
			if (qdrant === null) return "SUBSTRATE_QDRANT is off";
			// The server embeds through the remote profile when it is on. Vectors of two models must not share a collection.
			if (isRemoteTeiGateOn(env)) return "SUBSTRATE_TEI_REMOTE is on: this command embeds through the local embedding service only";
			if (apply && config.tei === null) return "no embedding service is configured";
			const tei = createTeiClient(config.tei);
			const embed = async (texts: readonly string[]) => {
				const result = await tei.embed(texts);
				return result.ok ? { ok: true as const, vectors: result.vectors.map((vector) => Array.from(vector)) } : { ok: false as const };
			};
			return runBackfill(plane, qdrantBackfill(index, qdrant, embed, cursor), { apply, batch, maxRows });
		},
	};
	return {
		stores,
		async close() {
			await Promise.all(closers.map((close) => close().catch(() => undefined)));
		},
	};
}

async function main(argv: string[]): Promise<number> {
	const args = parseConsistencyArgs(argv, Date.now());
	if (args.command === "refused") {
		process.stderr.write(`${args.problem}\n${USAGE}`);
		return EXIT.usage;
	}
	let opened: ReturnType<typeof openStores> | null = null;
	try {
		opened = openStores(loadConfig(), process.env);
		const result = await runConsistency(args, opened.stores);
		process.stdout.write(result.stdout);
		process.stderr.write(result.stderr);
		return result.code;
	} catch (cause) {
		process.stderr.write(`[consistency] failed: ${redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 300)}\n`);
		return EXIT.failed;
	} finally {
		await opened?.close();
	}
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
