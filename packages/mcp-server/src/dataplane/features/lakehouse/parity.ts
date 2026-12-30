/**
 * CF-LAKEHOUSE-09: parity of one closed hour between the source and an analytics engine. Results carry numbers only; an engine that
 * does not answer leaves the bucket unchecked.
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { buildInsertSqlBatches, contentHashOf, scrubCapped, toIsoTimestamp, type WarehouseRow } from "../../../planes/databend-rows.ts";
import type { Row } from "../../../planes/iceberg-format.ts";
import type { AnalyticsEngine, ParityResult } from "../../catalogue/lakehouse.ts";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import type { ExpiryData } from "./expiry.ts";
import { erasedIds } from "./erasure.ts";
import { archivedReceipts, EMPTY_DIGEST, FAR_FUTURE, rowsDigest, sourceReceipts, TOOL_RECEIPTS } from "./receipt-rows.ts";
import { EPOCH, F, guarded, HOUR_MS, hourAfter, hourOf, HourStart, memo, NoInput, type Ports, quotedList, sourceNow, sqlOf, Unavailable } from "./shared.ts";

/** A bucket is closed this long after its hour ends and after its last source write. */
const SETTLE_MS = 15 * 60_000;
/** How many closed hours the sweep keeps checking. */
const SWEEP_HOURS = 6;

const PAIRS = { wh_memory: "databend", tool_receipts: "iceberg" } as const satisfies Record<string, AnalyticsEngine>;
type ParityTable = keyof typeof PAIRS;

interface Comparison {
	readonly sourceRows: number;
	readonly engineRows: number;
	readonly equal: boolean;
	/** True while the source may still write the bucket. */
	readonly open: boolean;
}

const digestOfLines = (lines: string[]): string => createHash("sha256").update(lines.sort().join("\n")).digest("hex");

/** The hour's source memory rows as the warehouse should hold them. */
async function sourceMemory(context: ServerContext, bucket: string, now: string): Promise<{ rows: WarehouseRow[]; lastWrite: string }> {
	const erased = await erasedIds(context);
	const found = (await sqlOf(context.deps)`
		select id, subject, body, scope, kind, writer, actor, graph_id, repo, created from memory_entries
		where (superseded_by is null or superseded_by not like 'forgotten:%') and created >= ${bucket}::timestamptz and created < ${hourAfter(bucket)}::timestamptz
		order by created, id`) as Record<string, unknown>[];
	let lastWrite = EPOCH;
	const rows: WarehouseRow[] = [];
	for (const row of found) {
		const id = String(row.id);
		if (erased.has(id)) continue;
		const body = scrubCapped(String(row.body ?? ""));
		const createdAt = toIsoTimestamp(row.created);
		if (createdAt > lastWrite) lastWrite = createdAt;
		rows.push({
			entry_id: id,
			subject: scrubCapped(String(row.subject ?? "")),
			body,
			scope: String(row.scope ?? ""),
			kind: String(row.kind ?? ""),
			surface: String(row.writer ?? row.actor ?? ""),
			created_at: createdAt,
			writer: String(row.writer ?? ""),
			graph_id: String(row.graph_id ?? ""),
			repo: String(row.repo ?? ""),
			content_hash: contentHashOf("wh_memory", [id, body, createdAt]),
			ingested_at: now,
		});
	}
	return { rows, lastWrite };
}

export function parityModules(ports: Ports): FeatureModule[] {
	type Context = ServerContext & { readonly record: FeatureRecord<ParityResult> };

	const sourceReceiptRows = async (context: ServerContext, bucket: string): Promise<Row[]> => sourceReceipts(sqlOf(context.deps), { start: bucket, end: hourAfter(bucket), after: EPOCH, upTo: FAR_FUTURE });

	const lastReceiptWrite = async (context: ServerContext, bucket: string): Promise<string> => {
		const [row] = (await sqlOf(context.deps)`select max(recorded_at) as last from tool_call_receipts where started_at >= ${bucket}::timestamptz and started_at < ${hourAfter(bucket)}::timestamptz`) as { last: string | Date | null }[];
		return row === undefined || row.last === null ? EPOCH : new Date(row.last).toISOString();
	};

	/** True when the hot rows of the bucket were dropped on purpose: the source can no longer judge it. */
	const expired = async (context: ServerContext, bucket: string): Promise<boolean> =>
		(await context.features.list<ExpiryData>(F.expiry, { state: ["EXECUTING", "EXPIRED"], limit: 500 })).some((record) => record.data.chunks.some((chunk) => chunk.hour === bucket));

	const compare = async (context: Context): Promise<Comparison> => {
		const { table, bucket } = context.record.data;
		const now = await sourceNow(sqlOf(context.deps));
		let lastWrite: string;
		let source: { count: number; digest: string };
		let engine: { count: number; digest: string };
		if (table === "wh_memory") {
			const found = await sourceMemory(context, bucket, now);
			const warehouse = ports.requireWarehouse(context.deps);
			const held = await warehouse.rows(`SELECT entry_id, content_hash FROM ${warehouse.database}.wh_memory WHERE created_at >= '${bucket}' AND created_at < '${hourAfter(bucket)}'`);
			lastWrite = found.lastWrite;
			source = { count: found.rows.length, digest: digestOfLines(found.rows.map((row) => `${row.entry_id}:${row.content_hash}`)) };
			engine = { count: held.length, digest: digestOfLines(held.map((row) => `${row.entry_id}:${row.content_hash}`)) };
		} else {
			if (await expired(context, bucket)) throw new Unavailable("the bucket has expired from the hot tier");
			const rows = await sourceReceiptRows(context, bucket);
			const archived = await archivedReceipts(ports.requireLake().lake, bucket, hourAfter(bucket));
			lastWrite = await lastReceiptWrite(context, bucket);
			source = { count: rows.length, digest: rows.length === 0 ? EMPTY_DIGEST : rowsDigest(rows) };
			engine = { count: archived.length, digest: archived.length === 0 ? EMPTY_DIGEST : rowsDigest(archived) };
		}
		const settled = Date.parse(now) - SETTLE_MS;
		return { sourceRows: source.count, engineRows: engine.count, equal: source.count === engine.count && source.digest === engine.digest, open: Date.parse(hourAfter(bucket)) > settled || Date.parse(lastWrite) > settled };
	};
	const compared = memo(compare);

	/** Replaces the engine's copy of the bucket with the source's rows: repeating it leaves no duplicate. */
	const rebuild = async (context: Context): Promise<void> => {
		const { table, bucket } = context.record.data;
		if (table === "wh_memory") {
			const { rows } = await sourceMemory(context, bucket, await sourceNow(sqlOf(context.deps)));
			const warehouse = ports.requireWarehouse(context.deps);
			const name = `${warehouse.database}.wh_memory`;
			await warehouse.rows(`DELETE FROM ${name} WHERE created_at >= '${bucket}' AND created_at < '${hourAfter(bucket)}'`);
			if (rows.length > 0) await warehouse.rows(`DELETE FROM ${name} WHERE entry_id IN (${quotedList(rows.map((row) => String(row.entry_id)))})`);
			for (const statement of buildInsertSqlBatches(name, rows)) await warehouse.rows(statement);
			return;
		}
		if (await expired(context, bucket)) throw new Unavailable("the bucket has expired from the hot tier");
		const rows = await sourceReceiptRows(context, bucket);
		const ids = new Set(rows.map((row) => row.receipt_id));
		const end = hourAfter(bucket);
		const { lake } = ports.writableLake();
		await lake.rewrite(TOOL_RECEIPTS, `parity.${bucket}.${rowsDigest(rows)}.${(await lake.table(TOOL_RECEIPTS))?.currentId}`, (row) => ids.has(row.receipt_id ?? null) || (new Date(String(row.started_at)).toISOString() >= bucket && new Date(String(row.started_at)).toISOString() < end), rows, { commit: true });
	};
	/** Rebuilds when the engine differs, then compares afresh. */
	const converged = memo(async (context: Context): Promise<Comparison> => {
		const before = await compare(context);
		if (before.equal) return before;
		await rebuild(context);
		return compare(context);
	});

	const counted = (record: FeatureRecord<ParityResult>, found: Comparison): ParityResult => ({ ...record.data, sourceRows: found.sourceRows, engineRows: found.engineRows });

	return [
		feature<ParityResult>({
			id: F.parity,
			create: creation({
				role: "operator",
				input: z
					.object({ table: z.enum(["wh_memory", "tool_receipts"]), bucket: HourStart, engine: z.enum(["databend", "iceberg"]) })
					.strict()
					.refine((input) => PAIRS[input.table as ParityTable] === input.engine, "wh_memory is held by databend, tool_receipts by iceberg"),
				key: (input) => `${input.table}|${input.bucket}|${input.engine}`,
				data: ({ input }) => ({ table: input.table, bucket: input.bucket, engine: input.engine, sourceRows: 0, engineRows: 0 }),
			}),
			actions: {
				match: action<ParityResult, unknown>({
					from: ["PENDING"],
					to: "MATCHED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						const found = await compared(context);
						if (found.open) return "the bucket is still receiving writes";
						return found.equal ? null : "counts or digests differ";
					}),
					data: async (context) => counted(context.record, await compared(context)),
				}),
				diverge: action<ParityResult, unknown>({
					from: ["PENDING"],
					to: "DIVERGED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						const found = await compared(context);
						if (found.open) return "the bucket is still receiving writes";
						return found.equal ? "counts and digests agree" : null;
					}),
					data: async (context) => counted(context.record, await compared(context)),
					event: "lakehouse.parity.diverged",
				}),
				repair: action<ParityResult, unknown>({
					from: ["DIVERGED"],
					to: "REPAIRED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						await converged(context);
						return null;
					}),
					data: async (context) => counted(context.record, await converged(context)),
				}),
				rematch: action<ParityResult, unknown>({
					from: ["REPAIRED"],
					to: "MATCHED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => ((await converged(context)).equal ? null : "the bucket still differs after the rebuild")),
					data: async (context) => counted(context.record, await converged(context)),
				}),
			},
			sweep: {
				everySeconds: 900,
				run: async (context) => {
					if (context.deps.sql === null) return;
					const tables: ParityTable[] = [];
					if (ports.warehouse(context.deps) !== null) tables.push("wh_memory");
					if (ports.lake() !== null) tables.push("tool_receipts");
					const newest = Date.parse(hourOf(context.deps.now())) - HOUR_MS;
					for (const table of tables) {
						for (let back = 0; back < SWEEP_HOURS; back++) {
							const made = await context.features.create<ParityResult>(F.parity, { table, bucket: new Date(newest - back * HOUR_MS).toISOString(), engine: PAIRS[table] });
							if (!made.ok) continue;
							const { key, state } = made.record;
							if (state === "PENDING") {
								if (!(await context.features.act(F.parity, key, "match")).ok) await context.features.act(F.parity, key, "diverge");
							} else if (state === "DIVERGED") await context.features.act(F.parity, key, "repair");
							else if (state === "REPAIRED") await context.features.act(F.parity, key, "rematch");
						}
					}
				},
			},
		}),
	];
}
