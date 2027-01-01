/**
 * CF-PLANES-14: a ledger day archive loaded into a scratch schema and proven from the scratch copy: event hashes,
 * session chain links and hourly roots against the archived anchor receipts.
 */
import { HOUR_MS, hourIso, hourStart, merkleRootHex } from "@substrate/ledger";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { hashRecord } from "../../../event.ts";
import { archiveFiles, verifyArchive } from "../../../ledger-archive.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { LedgerRestoreRehearsal } from "../../catalogue/planes.ts";
import { planesPort, type ScratchStore } from "./port.ts";
import { eachIsolated, int, operatorRead, stored } from "./shared.ts";

export const RESTORE = "CF-PLANES-14";
const SCHEMA_PREFIX = "ledger_rehearsal_";
const SCHEMA = /^ledger_rehearsal_[a-z0-9_]{1,40}$/;
const PAGE = 500;

export interface RestoreData extends LedgerRestoreRehearsal {
	readonly schema: string;
	readonly reason: string | null;
	readonly hoursProven: number;
}

/** Scratch tables in a schema of the index database. Every name passed in is checked against {@link SCHEMA}. */
export function sqlScratch(sql: NonNullable<FeatureDeps["sql"]>): ScratchStore {
	const named = (schema: string): string => {
		if (!SCHEMA.test(schema)) throw new Error(`${schema} is not a scratch schema`);
		return schema;
	};
	return {
		async create(schema) {
			const name = named(schema);
			await sql.unsafe(`drop schema if exists ${name} cascade`);
			await sql.unsafe(`create schema ${name}`);
			await sql.unsafe(`create table ${name}.events (n int primary key, line text not null)`);
			await sql.unsafe(`create table ${name}.ingest (n int primary key, line text not null)`);
		},
		async append(schema, table, from, lines) {
			if (lines.length === 0) return;
			const places = lines.map((_, at) => `($${2 * at + 1}, $${2 * at + 2})`).join(", ");
			await sql.unsafe(`insert into ${named(schema)}.${table} (n, line) values ${places}`, lines.flatMap((line, at) => [from + at, line]));
		},
		async count(schema, table) {
			const [row] = (await sql.unsafe(`select count(*) as n from ${named(schema)}.${table}`)) as { n: unknown }[];
			return int(row?.n);
		},
		async read(schema, table, after, limit) {
			return (await sql.unsafe(`select n, line from ${named(schema)}.${table} where n > $1 order by n limit $2`, [after, limit])) as { n: number; line: string }[];
		},
		async drop(schema) {
			await sql.unsafe(`drop schema if exists ${named(schema)} cascade`);
		},
	};
}

function scratchOf(deps: FeatureDeps): ScratchStore {
	const scratch = planesPort(deps).scratch ?? (deps.sql === null ? null : sqlScratch(deps.sql));
	if (scratch === null) throw new Error("no scratch store");
	return scratch;
}

/** Why a requested target is not a scratch schema; a URL or a live schema name resolves to the live ledger or index. */
function liveTarget(target: string): string | null {
	return SCHEMA.test(target) ? null : `target ${target.slice(0, 80)} is not a scratch schema (${SCHEMA_PREFIX}*): the live ledger is never a target`;
}

const linesOf = (path: string): string[] => readFileSync(path, "utf8").split("\n").filter((line) => line.trim() !== "");

function archiveDir(deps: FeatureDeps, period: string): string {
	const dir = planesPort(deps).archiveDir?.() ?? null;
	if (dir === null || !existsSync(join(dir, archiveFiles(period).manifest))) throw new Error("the archive store is unreachable");
	return dir;
}

/** The manifest must be the requested one and every file must match its digest. Names the first altered event. */
function checkManifest(deps: FeatureDeps, data: RestoreData): { ok: true; expected: number } | { ok: false; reason: string; firstBadHash: string | null } {
	const dir = archiveDir(deps, data.period);
	const manifest = readFileSync(join(dir, archiveFiles(data.period).manifest));
	if (new Bun.CryptoHasher("sha256").update(manifest).digest("hex") !== data.manifestSha256) return { ok: false, reason: "the manifest does not match the requested digest", firstBadHash: null };
	const report = verifyArchive(dir, data.period);
	// Any disagreement fails, so an accepted report's event count is the manifest's.
	const bad = report.mismatches[0];
	if (bad === undefined) return { ok: true, expected: report.counts.events };
	const hash = report.mismatches.find((mismatch) => mismatch.kind === "hash");
	return { ok: false, reason: `${bad.file ?? bad.kind}: ${bad.detail}`.slice(0, 300), firstBadHash: /^hash (\S+)/.exec(hash?.detail ?? "")?.[1] ?? null };
}

const Receipt = z.object({ period_start: z.string(), root: z.string(), event_count: z.number() });

const isRow = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function scratchRow(line: string): Record<string, unknown> {
	const value: unknown = JSON.parse(line);
	if (!isRow(value)) throw new Error("a scratch line is not an object");
	return value;
}

async function* scratchLines(scratch: ScratchStore, schema: string, table: "events" | "ingest"): AsyncGenerator<Record<string, unknown>> {
	let after = -1;
	for (;;) {
		const rows = await scratch.read(schema, table, after, PAGE);
		for (const row of rows) yield scratchRow(row.line);
		const last = rows.at(-1);
		if (last === undefined || rows.length < PAGE) return;
		after = last.n;
	}
}

/** Recomputes every hash, link and anchored hour root from the scratch copy. */
async function proveFromScratch(deps: FeatureDeps, data: RestoreData): Promise<{ proven: boolean; reason: string | null; firstBadHash: string | null; hours: number }> {
	const scratch = scratchOf(deps);
	const dir = archiveDir(deps, data.period);
	const hashes = new Map<string, string>();
	const claimed = new Set<string>();
	const bad = (reason: string, firstBadHash: string | null) => ({ proven: false, reason, firstBadHash, hours: 0 });
	for await (const { hash, ...rest } of scratchLines(scratch, data.schema, "events")) {
		if (typeof hash !== "string" || hashRecord(rest) !== hash) return bad(`event ${String(rest["id"])} does not match its hash`, typeof hash === "string" ? hash : null);
		if (typeof rest["prev"] === "string") {
			const link = `${String(rest["session_id"] ?? "")}/${rest["prev"]}`;
			if (claimed.has(link)) return bad(`event ${String(rest["id"])} forks its session chain`, hash);
			claimed.add(link);
		}
		hashes.set(String(rest["id"]), hash);
	}
	const hours = new Map<string, { at: number; id: string; hash: string }[]>();
	for await (const row of scratchLines(scratch, data.schema, "ingest")) {
		const eventId = String(row["event_id"]);
		const hash = hashes.get(eventId);
		const at = Date.parse(String(row["ingested_at"]));
		if (hash === undefined || !Number.isFinite(at)) return bad(`ingest row ${eventId} has no event or time`, null);
		const hour = hourIso(hourStart(at));
		const bucket = hours.get(hour);
		if (bucket === undefined) hours.set(hour, [{ at, id: eventId, hash }]);
		else bucket.push({ at, id: eventId, hash });
	}
	// An archive holds one UTC day: only that day's first and last ingest hours, and hours outside it, are split.
	const dayStart = Date.parse(`${data.period}T00:00:00.000Z`);
	let proven = 0;
	for (const line of linesOf(join(dir, archiveFiles(data.period).anchors))) {
		const receipt = Receipt.parse(JSON.parse(line));
		const at = Math.floor(Date.parse(receipt.period_start) / HOUR_MS) * HOUR_MS;
		const members = hours.get(hourIso(at)) ?? [];
		if (members.length !== receipt.event_count) {
			if (members.length > receipt.event_count) return bad(`hour ${receipt.period_start} holds more events than its receipt`, members[0]?.hash ?? null);
			if (at > dayStart && at < dayStart + 23 * HOUR_MS) return bad(`hour ${receipt.period_start} holds fewer events than its receipt`, members[0]?.hash ?? null);
			continue;
		}
		members.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : 1));
		if (merkleRootHex(members.map((member) => member.hash)) !== receipt.root) return bad(`root of hour ${receipt.period_start} differs from its anchor`, members[0]?.hash ?? null);
		proven += 1;
	}
	if (proven === 0 && hashes.size > 0) return bad("no anchored hour could be checked against the scratch copy", null);
	return { proven: true, reason: null, firstBadHash: null, hours: proven };
}

async function advance(context: ServerContext, key: string): Promise<void> {
	const record = await context.features.get<RestoreData>(RESTORE, key);
	if (record === null) return;
	const { data } = record;
	const act = async (name: string, input: unknown = {}) => stored(await context.features.act(RESTORE, key, name, input));
	const fail = async (name: string, reason: string, firstBadHash: string | null = null) => act(name, { reason: reason.slice(0, 300), firstBadHash });
	const why = (cause: unknown): string => String(cause instanceof Error ? cause.message : cause);
	if (record.state === "requested") {
		let manifest: ReturnType<typeof checkManifest>;
		try {
			manifest = checkManifest(context.deps, data);
		} catch (cause) {
			await fail("reject", why(cause));
			return;
		}
		if (!manifest.ok) await fail("reject", manifest.reason, manifest.firstBadHash);
		else {
			await act("load", { eventsExpected: manifest.expected });
			await advance(context, key);
		}
		return;
	}
	if (record.state === "loading") {
		let loaded: number;
		try {
			const scratch = scratchOf(context.deps);
			const dir = archiveDir(context.deps, data.period);
			const files = archiveFiles(data.period);
			await scratch.create(data.schema);
			for (const [table, file] of [["events", files.events], ["ingest", files.ingest]] as const) {
				const lines = linesOf(join(dir, file));
				for (let from = 0; from < lines.length; from += PAGE) await scratch.append(data.schema, table, from, lines.slice(from, from + PAGE));
			}
			loaded = await scratch.count(data.schema, "events");
		} catch (cause) {
			await fail("abortLoad", why(cause));
			return;
		}
		if (loaded !== data.eventsExpected) await fail("abortLoad", `loaded ${loaded} of ${data.eventsExpected} events`);
		else {
			await act("loaded", { eventsLoaded: loaded });
			await advance(context, key);
		}
		return;
	}
	if (record.state === "checking") {
		let result: Awaited<ReturnType<typeof proveFromScratch>>;
		try {
			result = await proveFromScratch(context.deps, data);
		} catch (cause) {
			await fail("disprove", why(cause));
			return;
		}
		if (result.proven) await act("prove", { hours: result.hours });
		else await fail("disprove", result.reason ?? "the scratch copy differs", result.firstBadHash);
	}
}

const failure = z.object({ reason: z.string().max(300), firstBadHash: z.string().max(128).nullable() });
const failed = (from: string) =>
	action<RestoreData, z.infer<typeof failure>>({
		from: [from],
		to: "failed",
		role: "server",
		input: failure,
		data: ({ record, input }) => ({ ...record.data, ...input }),
		// A store that cannot drop keeps the schema; the next rehearsal of this digest recreates it.
		effect: async ({ record, deps }) => scratchOf(deps).drop(record.data.schema),
		event: "planes.ledger_restore.failed",
	});

export const restoreModule: FeatureModule = feature<RestoreData>({
	id: RESTORE,
	read: operatorRead,
	create: creation({
		role: "operator",
		input: z.object({ period: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), manifestSha256: z.string().regex(/^[0-9a-f]{64}$/), target: z.string().max(256).optional() }),
		key: (input) => `${input.period}/${input.manifestSha256}`,
		guard: ({ input }) => (input.target === undefined ? null : liveTarget(input.target)),
		data: ({ input }) => ({
			period: input.period,
			manifestSha256: input.manifestSha256,
			schema: input.target ?? `${SCHEMA_PREFIX}${input.manifestSha256.slice(0, 24)}`,
			eventsLoaded: 0,
			eventsExpected: 0,
			firstBadHash: null,
			reason: null,
			hoursProven: 0,
		}),
	}),
	actions: {
		load: action({
			from: ["requested"],
			to: "loading",
			role: "server",
			input: z.object({ eventsExpected: z.number().int().min(0) }),
			guard: ({ record, deps }) => (checkManifest(deps, record.data).ok ? null : "the period manifest does not verify"),
			data: ({ record, input }) => ({ ...record.data, ...input }),
		}),
		reject: failed("requested"),
		loaded: action({
			from: ["loading"],
			to: "checking",
			role: "server",
			input: z.object({ eventsLoaded: z.number().int().min(0) }),
			guard: async ({ record, deps }) => ((await scratchOf(deps).count(record.data.schema, "events")) === record.data.eventsExpected ? null : "the load stopped short"),
			data: ({ record, input }) => ({ ...record.data, ...input }),
		}),
		abortLoad: failed("loading"),
		prove: action({
			from: ["checking"],
			to: "proven",
			role: "server",
			input: z.object({ hours: z.number().int().min(0) }),
			data: ({ record, input }) => ({ ...record.data, hoursProven: input.hours }),
			effect: async ({ record, deps }) => scratchOf(deps).drop(record.data.schema),
			event: "planes.ledger_restore.proven",
		}),
		disprove: failed("checking"),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			await eachIsolated(walkRecords<RestoreData>(context, RESTORE, { state: ["requested", "loading", "checking"] }), (record) => context.lock(`planes:restore:${record.key}`, () => advance(context, record.key)));
		},
	},
});
