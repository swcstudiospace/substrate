/**
 * CF-LEDGER-16: a hypertable chunk is sealed with a root over its rows, archived only when the copy gives that root, and
 * dropped only when archived. A late insert seals a new version; a changed or missing row is corruption.
 */
import { hourStart, merkleRootHex } from "@substrate/ledger";
import { z } from "zod";
import { canonicalJson, sha256Hex } from "../../../event.ts";
import type { ChunkSeal } from "../../catalogue/ledger.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import type { ExpiryData } from "../lakehouse/expiry.ts";
import { allRecords, carry, type LedgerPorts, noInput, operatorRead, refusal, step, zDigest } from "./common.ts";

/** The sealed hypertables and their time columns. Only these names ever reach SQL text. */
const HYPERTABLES = { tool_call_receipts: { time: "started_at", order: "started_at, receipt_id" } } as const;
type Hypertable = keyof typeof HYPERTABLES;
const MAX_ROWS = 20_000;
export const RETENTION_MS = 90 * 24 * 3_600_000;
const EMPTY_ROOT = sha256Hex("");

export interface SealData extends ChunkSeal {
	version: number;
	rangeStart: string;
	rangeEnd: string;
	/** One digest per row, in order: what tells a late insert from a change. */
	leaves: string[];
	/** Each row's `started_at` and `recorded_at`, in the same order: what tells an expired row from a lost one. */
	stamps: Array<[string, string]>;
}

type Access = Pick<ServerContext, "features" | "deps">;

interface ChunkRow {
	chunk_name: string;
	range_start: string | Date;
	range_end: string | Date;
}

function db(deps: FeatureDeps) {
	if (deps.sql === null) throw new Error("no index database is configured");
	return deps.sql;
}

async function chunks(deps: FeatureDeps, hypertable: Hypertable): Promise<Array<{ chunk: string; start: string; end: string }>> {
	const rows: ChunkRow[] = await db(deps).unsafe(
		"select chunk_name, range_start, range_end from timescaledb_information.chunks where hypertable_name = $1 order by range_start limit 500",
		[hypertable],
	);
	return rows.map((row) => ({ chunk: row.chunk_name, start: new Date(row.range_start).toISOString(), end: new Date(row.range_end).toISOString() }));
}

const rowLeaf = (row: unknown): string => sha256Hex(canonicalJson(row));
const rootOf = (leaves: readonly string[]): string => (leaves.length === 0 ? EMPTY_ROOT : merkleRootHex(leaves));

async function readRows(deps: FeatureDeps, data: Pick<SealData, "hypertable" | "rangeStart" | "rangeEnd">): Promise<unknown[]> {
	const table = data.hypertable as Hypertable;
	const { time, order } = HYPERTABLES[table];
	const rows: Array<{ row: unknown }> = await db(deps).unsafe(
		`select to_jsonb(t) as row from public."${table}" t where ${time} >= $1 and ${time} < $2 order by ${order} limit ${MAX_ROWS + 1}`,
		[data.rangeStart, data.rangeEnd],
	);
	if (rows.length > MAX_ROWS) throw new Error(`the chunk holds more than ${MAX_ROWS} rows`);
	return rows.map((entry) => entry.row);
}

const stampOf = (row: unknown): [string, string] => {
	const { started_at, recorded_at } = row as { started_at?: unknown; recorded_at?: unknown };
	return [String(started_at ?? ""), String(recorded_at ?? "")];
};

/** Which sealed rows an executed, approved expiry (CF-LAKEHOUSE-03) may have removed. */
async function expiredRows(context: Access): Promise<(stamp: [string, string]) => boolean> {
	const plans = await allRecords<Pick<ExpiryData, "chunks">>(context, "CF-LAKEHOUSE-03", { state: ["EXECUTING", "EXPIRED"] });
	const upTo = new Map<number, number>();
	for (const chunk of plans.flatMap((plan) => plan.data.chunks)) {
		const hour = Date.parse(chunk.hour);
		upTo.set(hour, Math.max(upTo.get(hour) ?? 0, Date.parse(chunk.upTo)));
	}
	return ([started, recorded]) => {
		const limit = upTo.get(hourStart(Date.parse(started)));
		return limit !== undefined && Date.parse(recorded) <= limit;
	};
}

/** `inserted`: every sealed row is still there or expired, with more. `changed`: a sealed row is otherwise gone or altered. */
async function compare(context: Access, data: SealData): Promise<"same" | "inserted" | "changed"> {
	const now = (await readRows(context.deps, data)).map(rowLeaf);
	const present = new Map<string, number>();
	for (const leaf of now) present.set(leaf, (present.get(leaf) ?? 0) + 1);
	let expired: ((stamp: [string, string]) => boolean) | undefined;
	let matched = 0;
	for (const [index, leaf] of data.leaves.entries()) {
		const left = present.get(leaf) ?? 0;
		if (left > 0) {
			present.set(leaf, left - 1);
			matched += 1;
			continue;
		}
		expired ??= await expiredRows(context);
		const stamp = data.stamps[index];
		if (stamp === undefined || !expired(stamp)) return "changed";
	}
	return now.length === matched ? "same" : "inserted";
}

const chunkKey = (hypertable: string, chunk: string, version: number): string => (version === 1 ? `${hypertable}:${chunk}` : `${hypertable}:${chunk}:v${version}`);

const sealInput = z.strictObject({ hypertable: z.enum(["tool_call_receipts"]), chunk: z.string().min(1).max(100), version: z.number().int().min(1).max(10_000).optional() });
type SealInput = z.infer<typeof sealInput>;

export function chunkSeals(ports: LedgerPorts): FeatureModule {
	const read = carry<Pick<SealData, "leaves" | "stamps">>();
	const archived = carry<string>();

	/** Null when the stored copy at `digest` recomputes to `root`. */
	const copyProblem = async (deps: FeatureDeps, digest: string, root: string): Promise<string | null> => {
		const blobs = ports.blobs(deps);
		if (blobs === null) return "no archive store is configured";
		const bytes = await blobs.get(digest);
		if (bytes === null) return "the archive copy is missing";
		const rows: unknown = JSON.parse(new TextDecoder().decode(bytes));
		return Array.isArray(rows) && rootOf(rows.map(rowLeaf)) === root ? null : "the archive copy does not give the sealed root";
	};

	const settle = async (context: ServerContext, record: FeatureRecord<SealData>): Promise<void> => {
		if ((await compare(context, record.data)) === "same") return;
		const version = record.data.version + 1;
		const next = chunkKey(record.data.hypertable, record.data.chunk, version);
		if ((await context.features.get("CF-LEDGER-16", next)) !== null) return;
		if ((await step(context.features, "CF-LEDGER-16", record.key, ["corrupt"])) !== null) return;
		const made = await context.features.create("CF-LEDGER-16", { hypertable: record.data.hypertable, chunk: record.data.chunk, version });
		if (made.ok) await context.features.act("CF-LEDGER-16", next, "seal");
	};

	return feature<SealData>({
		id: "CF-LEDGER-16",
		read: operatorRead,
		create: creation<SealData, SealInput>({
			role: "operator",
			input: sealInput,
			key: (input) => chunkKey(input.hypertable, input.chunk, input.version ?? 1),
			guard: ({ deps, features, input }) =>
				refusal(async () => {
					if (!(await chunks(deps, input.hypertable)).some((entry) => entry.chunk === input.chunk)) return "no such chunk";
					const version = input.version ?? 1;
					if (version === 1) return null;
					const previous = await features.get<SealData>("CF-LEDGER-16", chunkKey(input.hypertable, input.chunk, version - 1));
					if (previous?.state !== "sealed") return "the previous version is not sealed";
					return (await compare({ deps, features }, previous.data)) === "inserted" ? null : "a new version is only for late inserts";
				}),
			data: async ({ deps, input }) => {
				const found = (await chunks(deps, input.hypertable)).find((entry) => entry.chunk === input.chunk);
				if (found === undefined) throw new Error("the chunk is gone");
				return { hypertable: input.hypertable, chunk: input.chunk, rows: 0, contentRoot: "", archiveUri: null, version: input.version ?? 1, rangeStart: found.start, rangeEnd: found.end, leaves: [], stamps: [] };
			},
		}),
		actions: {
			seal: action<SealData, unknown>({
				from: ["open"],
				to: "sealed",
				role: "operator",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => {
						if (Date.parse(record.data.rangeEnd) > deps.now().getTime()) return "the chunk interval is still open";
						const rows = await readRows(deps, record.data);
						read.put(record, { leaves: rows.map(rowLeaf), stamps: rows.map(stampOf) });
						return null;
					}),
				data: ({ record }) => {
					const sealed = read.get(record);
					return { ...record.data, ...sealed, rows: sealed.leaves.length, contentRoot: rootOf(sealed.leaves) };
				},
				event: "ledger.chunk.sealed",
			}),
			corrupt: action<SealData, unknown>({
				from: ["sealed"],
				to: "corrupt",
				role: "operator",
				input: noInput,
				guard: (context) => refusal(async () => ((await compare(context, context.record.data)) === "changed" ? null : "every sealed row is intact")),
				event: "ledger.chunk.corrupt",
			}),
			archive: action<SealData, unknown>({
				from: ["sealed"],
				to: "archived",
				role: "operator",
				input: noInput,
				guard: ({ deps, record }) =>
					refusal(async () => {
						const blobs = ports.blobs(deps);
						if (blobs === null) return "no archive store is configured";
						const rows = await readRows(deps, record.data);
						if (rootOf(rows.map(rowLeaf)) !== record.data.contentRoot) return "the chunk no longer gives its sealed root";
						const digest = await blobs.put(new TextEncoder().encode(canonicalJson(rows)));
						const problem = await copyProblem(deps, digest, record.data.contentRoot);
						if (problem === null) archived.put(record, digest);
						return problem;
					}),
				data: ({ record }) => ({ ...record.data, archiveUri: `blob:sha256:${archived.get(record)}` }),
			}),
			drop: action<SealData, unknown>({
				from: ["archived"],
				to: "dropped",
				role: "operator",
				input: noInput,
				guard: (context) =>
					refusal(async () => {
						const { deps, record } = context;
						if (deps.now().getTime() - Date.parse(record.data.rangeEnd) < RETENTION_MS) return "retention does not apply yet";
						const digest = zDigest.safeParse(record.data.archiveUri?.slice("blob:sha256:".length));
						if (!digest.success) return "the chunk has no verified archive";
						const problem = await copyProblem(deps, digest.data, record.data.contentRoot);
						if (problem !== null) return problem;
						if ((await compare(context, record.data)) !== "same") return "the chunk changed since it was archived";
						// Dropped before the move, so `dropped` is never recorded for a chunk that is still there.
						await db(deps).unsafe(`select drop_chunks('public.${record.data.hypertable}', older_than => $2::timestamptz, newer_than => $1::timestamptz)`, [record.data.rangeStart, record.data.rangeEnd]);
						return null;
					}),
			}),
		},
		sweep: {
			everySeconds: 3600,
			run: async (context) => {
				if (context.deps.sql === null) return;
				const now = context.deps.now().getTime();
				for (const hypertable of Object.keys(HYPERTABLES) as Hypertable[]) {
					for (const entry of await chunks(context.deps, hypertable)) {
						if (Date.parse(entry.end) > now) continue;
						let version = 1;
						let record = await context.features.get<SealData>("CF-LEDGER-16", chunkKey(hypertable, entry.chunk, version));
						if (record === null) {
							await context.features.create("CF-LEDGER-16", { hypertable, chunk: entry.chunk });
							record = await context.features.get<SealData>("CF-LEDGER-16", chunkKey(hypertable, entry.chunk, version));
						}
						for (;;) {
							const next: FeatureRecord<SealData> | null = await context.features.get<SealData>("CF-LEDGER-16", chunkKey(hypertable, entry.chunk, version + 1));
							if (next === null) break;
							record = next;
							version += 1;
						}
						if (record?.state === "open") await context.features.act("CF-LEDGER-16", record.key, "seal");
						else if (record?.state === "sealed") await settle(context, record);
					}
				}
			},
		},
	});
}
