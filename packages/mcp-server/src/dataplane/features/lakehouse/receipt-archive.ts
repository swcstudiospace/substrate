/**
 * CF-LAKEHOUSE-02: the tool receipt archive. A record is one batch of a closed chunk-hour: the receipts recorded up to its watermark
 * that no earlier record of the hour took, so a late receipt becomes a new batch and a new snapshot.
 */
import { z } from "zod";
import { rootOfLeaves } from "../../../anchor-divergence.ts";
import type { Row } from "../../../planes/iceberg-format.ts";
import type { ReceiptArchiveChunk } from "../../catalogue/lakehouse.ts";
import { action, creation, feature, query, walkRecords, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import type { ExpiryData } from "./expiry.ts";
import { archivedReceipts, holdsExactly, rowsDigest, sourceReceipts, TOOL_RECEIPTS } from "./receipt-rows.ts";
import { DAY_MS, Digest, EPOCH, F, guarded, HOUR_MS, hourAfter, hourOf, HourStart, Instant, memo, NoInput, type Ports, sourceNow, sqlOf, Unavailable } from "./shared.ts";

export interface ChunkData extends ReceiptArchiveChunk {
	readonly recordedAfter: string;
	readonly recordedUpTo: string;
	/** How many times a bad snapshot was replaced. */
	readonly revision: number;
}

/** How far back the sweep looks for unarchived or late receipts. */
const LOOKBACK_MS = 2 * DAY_MS;

export async function chunksOfHour(context: ServerContext, chunkStart: string): Promise<FeatureRecord<ChunkData>[]> {
	return context.features.list<ChunkData>(F.receipts, { keyPrefix: `${chunkStart}#`, limit: 100 });
}

/** The newest watermark below `upTo` of the hour's earlier records. */
async function watermarkBefore(context: ServerContext, chunkStart: string, upTo: string): Promise<string> {
	let after = EPOCH;
	for (const { data } of await chunksOfHour(context, chunkStart)) if (data.recordedUpTo < upTo && data.recordedUpTo > after) after = data.recordedUpTo;
	return after;
}

/** True when the ledger holds an anchor for the hour whose root its stored events still fold to. */
export async function anchorHolds(deps: FeatureDeps, hour: string): Promise<boolean> {
	const ledger = deps.substrate.greptime;
	if (ledger === null || ledger === undefined) throw new Unavailable("the ledger is not configured");
	const startMs = Date.parse(hour);
	const anchor = await ledger.anchorForPeriod(startMs);
	return anchor !== null && rootOfLeaves(await ledger.hourLeaves(startMs)) === anchor.root;
}

/** True once an expiry started dropping the hour's hot rows: the archive is then the only copy of them. */
async function expiredHour(context: ServerContext, chunkStart: string): Promise<boolean> {
	for await (const { data } of walkRecords<ExpiryData>(context, F.expiry, { state: ["EXECUTING", "EXPIRED"] })) {
		if (data.chunks.some((chunk) => chunk.hour === chunkStart)) return true;
	}
	return false;
}

export function receiptModules(ports: Ports): FeatureModule[] {
	const rowsFor = (deps: FeatureDeps, data: Pick<ChunkData, "chunkStart" | "chunkEnd" | "recordedAfter" | "recordedUpTo">): Promise<Row[]> =>
		sourceReceipts(sqlOf(deps), { start: data.chunkStart, end: data.chunkEnd, after: data.recordedAfter, upTo: data.recordedUpTo });
	const batchKey = (key: string, revision: number): string => (revision === 0 ? key : `${key}.r${revision}`);

	type Context = ServerContext & { readonly record: FeatureRecord<ChunkData> };
	const compared = memo(async (context: Context) => {
		const { data } = context.record;
		const source = await rowsFor(context.deps, data);
		const archived = await archivedReceipts(ports.requireLake().lake, data.chunkStart, data.chunkEnd);
		return source.length === data.rows && rowsDigest(source) === data.rowsSha256 && holdsExactly(archived, source);
	});
	const appended = memo(async (context: Context) => {
		const { data, key } = context.record;
		const source = await rowsFor(context.deps, data);
		if (source.length !== data.rows || rowsDigest(source) !== data.rowsSha256) throw new Unavailable("the source rows changed since the chunk was sealed");
		const { lake } = ports.writableLake();
		await lake.append(TOOL_RECEIPTS, batchKey(key, data.revision), source, { commit: true });
		const state = await lake.table(TOOL_RECEIPTS);
		return state?.currentId ?? null;
	});
	const replaced = memo(async (context: Context) => {
		const { data, key } = context.record;
		const source = await rowsFor(context.deps, data);
		const ids = new Set(source.map((row) => row.receipt_id));
		const { lake } = ports.writableLake();
		// Only rows the source can give back are replaced; an archived row it no longer holds stays.
		await lake.rewrite(TOOL_RECEIPTS, batchKey(key, data.revision + 1), (row) => ids.has(row.receipt_id ?? null), source, { commit: true });
		return source;
	});

	/** The receipts of the hour no record has taken yet, as a create input. */
	const plan = async (context: ServerContext, chunkStart: string) => {
		const sql = sqlOf(context.deps);
		const recordedUpTo = await sourceNow(sql);
		const recordedAfter = await watermarkBefore(context, chunkStart, recordedUpTo);
		const rows = await sourceReceipts(sql, { start: chunkStart, end: hourAfter(chunkStart), after: recordedAfter, upTo: recordedUpTo });
		return rows.length === 0 ? null : { chunkStart, rowsSha256: rowsDigest(rows), recordedUpTo, rows: rows.length };
	};

	const advance = async (context: ServerContext, record: FeatureRecord<ChunkData>): Promise<void> => {
		let current = record;
		for (const step of ["seal", "commit", "verify"] as const) {
			const from = step === "seal" ? "OPEN" : step === "commit" ? "SEALED" : "COMMITTED";
			if (current.state !== from) continue;
			const outcome = await context.features.act<ChunkData>(F.receipts, current.key, step);
			if (outcome.ok) current = outcome.record;
			else if (step === "verify") await context.features.act(F.receipts, current.key, "mismatch");
		}
		if (current.state === "MISMATCHED") await context.features.act(F.receipts, current.key, "replace");
	};

	return [
		feature<ChunkData>({
			id: F.receipts,
			create: creation({
				role: "operator",
				input: z.object({ chunkStart: HourStart, rowsSha256: Digest, recordedUpTo: Instant }).strict(),
				key: (input) => `${input.chunkStart}#${input.rowsSha256}`,
				guard: guarded(async (context) => {
					const { chunkStart, rowsSha256, recordedUpTo } = context.input;
					const recordedAfter = await watermarkBefore(context, chunkStart, recordedUpTo);
					const rows = await rowsFor(context.deps, { chunkStart, chunkEnd: hourAfter(chunkStart), recordedAfter, recordedUpTo });
					return rows.length > 0 && rowsDigest(rows) === rowsSha256 ? null : "the digest does not name the receipts of this chunk";
				}),
				data: async (context) => {
					const { chunkStart, rowsSha256, recordedUpTo } = context.input;
					const recordedAfter = await watermarkBefore(context, chunkStart, recordedUpTo);
					const chunkEnd = hourAfter(chunkStart);
					const rows = (await rowsFor(context.deps, { chunkStart, chunkEnd, recordedAfter, recordedUpTo })).length;
					return { chunkStart, chunkEnd, rows, rowsSha256, snapshotId: null, recordedAfter, recordedUpTo, revision: 0 };
				},
			}),
			actions: {
				seal: action<ChunkData, unknown>({
					from: ["OPEN"],
					to: "SEALED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						const { data } = context.record;
						if (context.deps.now().getTime() < Date.parse(data.chunkEnd)) return "the chunk window has not closed";
						const ledger = context.deps.substrate.greptime;
						if (ledger === null || ledger === undefined) return "the ledger is not configured, so no anchor can be read";
						if ((await ledger.anchorForPeriod(Date.parse(data.chunkStart))) === null) return "the chunk's hour has no anchor yet";
						const source = await rowsFor(context.deps, data);
						return source.length === data.rows && rowsDigest(source) === data.rowsSha256 ? null : "the source rows changed; a new record must name them";
					}),
				}),
				// The snapshot is appended before the move, so COMMITTED never names work that did not happen; the batch key makes it repeatable.
				commit: action<ChunkData, unknown>({
					from: ["SEALED"],
					to: "COMMITTED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						await appended(context);
						return null;
					}),
					data: async (context) => ({ ...context.record.data, snapshotId: await appended(context) }),
					event: "lakehouse.receipts.archived",
				}),
				verify: action<ChunkData, unknown>({
					from: ["COMMITTED"],
					to: "VERIFIED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => ((await compared(context)) ? null : "counts or digest differ from the source")),
				}),
				mismatch: action<ChunkData, unknown>({
					from: ["COMMITTED"],
					to: "MISMATCHED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => ((await compared(context)) ? "counts and digest match the source" : null)),
					event: "lakehouse.receipts.mismatch",
				}),
				replace: action<ChunkData, unknown>({
					from: ["MISMATCHED"],
					to: "SEALED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						if (await expiredHour(context, context.record.data.chunkStart)) return "the hour has expired from the hot tier; the archive is its only copy";
						await replaced(context);
						return null;
					}),
					data: async (context) => {
						const source = await replaced(context);
						return { ...context.record.data, rows: source.length, rowsSha256: rowsDigest(source), revision: context.record.data.revision + 1 };
					},
				}),
			},
			queries: {
				plan: query({
					role: "operator",
					input: z.object({ chunkStart: HourStart }).strict(),
					run: (context) => plan(context, context.input.chunkStart),
				}),
			},
			sweep: {
				everySeconds: 600,
				run: async (context) => {
					// `tool_call_receipts` is an opt-in migration: with the receipts off the table does not exist.
					if (!context.deps.config.toolReceipts || context.deps.sql === null) return;
					const now = context.deps.now().getTime();
					const open = hourOf(now);
					const since = new Date(now - LOOKBACK_MS).toISOString();
					const hours = (await context.deps.sql`
						select distinct date_trunc('hour', started_at) as hour from tool_call_receipts
						where started_at >= ${since}::timestamptz and started_at < ${open}::timestamptz order by hour limit ${LOOKBACK_MS / HOUR_MS}`) as { hour: string | Date }[];
					for (const { hour } of hours) {
						const chunkStart = new Date(hour).toISOString();
						const pending = await plan(context, chunkStart);
						if (pending !== null) await context.features.create(F.receipts, { chunkStart, rowsSha256: pending.rowsSha256, recordedUpTo: pending.recordedUpTo });
						for (const record of await chunksOfHour(context, chunkStart)) if (record.state !== "VERIFIED") await advance(context, record);
					}
				},
			},
		}),
	];
}
