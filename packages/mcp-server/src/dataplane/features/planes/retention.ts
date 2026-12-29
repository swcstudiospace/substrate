/** CF-PLANES-09 delivery row retention and CF-PLANES-10 the index tables' retention declarations. */
import { z } from "zod";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { DeliveryRowRetention, TableRetentionDeclaration } from "../../catalogue/planes.ts";
import { type OutboxTable, planesPort } from "./port.ts";
import { eachIsolated, int, iso, newest, operatorRead, sharedRead, stored } from "./shared.ts";

export const DELIVERY_RETENTION = "CF-PLANES-09";
export const TABLE_RETENTION = "CF-PLANES-10";
const BATCH = 1000;
const BATCHES_PER_RUN = 20;
const DAY_MS = 86_400_000;
const none = z.object({});

/** Whether rows younger than the cutoff could still be redelivered or announced again. Unknown horizons count as inside. */
function insideHorizon(deps: FeatureDeps, table: OutboxTable, cutoff: string): boolean {
	const outbox = planesPort(deps).outbox;
	return outbox === undefined || Date.parse(cutoff) > deps.now().getTime() - outbox.horizonSeconds(table) * 1000;
}

async function eligible(deps: FeatureDeps, data: Pick<DeliveryRowRetention, "table" | "cutoff">) {
	const outbox = planesPort(deps).outbox;
	if (outbox === undefined) throw new Error("no delivery row backend");
	return outbox.count(data.table, data.cutoff);
}

export const deliveryRetentionModule: FeatureModule = feature<DeliveryRowRetention>({
	id: DELIVERY_RETENTION,
	read: operatorRead,
	create: creation({
		role: "operator",
		input: z.object({ table: z.enum(["fabric_outbox", "fabric_consumed"]), cutoff: z.iso.datetime() }),
		key: (input) => `${input.table}/${input.cutoff}`,
		data: async ({ input, deps }) => ({ ...input, ...(await eligible(deps, input)), removed: 0 }),
		effect: async (context) => {
			if (insideHorizon(context.deps, context.input.table, context.input.cutoff)) stored(await context.features.act(DELIVERY_RETENTION, context.record.key, "refuse"));
		},
	}),
	actions: {
		approve: action({
			from: ["planned"],
			to: "approved",
			role: "operator",
			input: none,
			guard: ({ record, deps }) => (insideHorizon(deps, record.data.table, record.data.cutoff) ? "the cutoff is inside the redelivery and announcement lookback" : null),
		}),
		refuse: action({
			from: ["planned"],
			to: "refused",
			role: "operator",
			input: none,
			guard: ({ record, deps }) => (insideHorizon(deps, record.data.table, record.data.cutoff) ? null : "the cutoff is outside every horizon"),
			event: "planes.delivery_retention.refused",
		}),
		start: action({
			from: ["approved"],
			to: "removing",
			role: "server",
			input: none,
			guard: ({ record, deps }) => (insideHorizon(deps, record.data.table, record.data.cutoff) ? "the cutoff is inside a lookback horizon" : null),
		}),
		batch: action({
			from: ["removing"],
			to: "removing",
			role: "server",
			repeat: "move",
			input: z.object({ removed: z.number().int().min(1) }),
			data: ({ record, input }) => ({ ...record.data, removed: record.data.removed + input.removed }),
		}),
		complete: action({
			from: ["removing"],
			to: "completed",
			role: "server",
			input: none,
			guard: async ({ record, deps }) => ((await eligible(deps, record.data)).eligible === 0 ? null : "eligible rows remain"),
			data: async ({ record, deps }) => ({ ...record.data, pendingKept: (await eligible(deps, record.data)).pendingKept }),
			event: "planes.delivery_retention.completed",
		}),
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			await eachIsolated(walkRecords<DeliveryRowRetention>(context, DELIVERY_RETENTION, { state: ["approved", "removing"] }), async (record) => {
				const outbox = planesPort(context.deps).outbox;
				if (outbox === undefined) return;
				if (record.state === "approved") stored(await context.features.act(DELIVERY_RETENTION, record.key, "start"));
				for (let batches = 0; batches < BATCHES_PER_RUN; batches += 1) {
					const removed = await outbox.removeBatch(record.data.table, record.data.cutoff, BATCH);
					if (removed === 0) {
						stored(await context.features.act(DELIVERY_RETENTION, record.key, "complete"));
						return;
					}
					stored(await context.features.act(DELIVERY_RETENTION, record.key, "batch", { removed }));
				}
			});
		},
	},
});

type Policy = Exclude<TableRetentionDeclaration["policy"], "undeclared">;

export interface TableData {
	readonly kind: "table";
	readonly table: string;
	readonly policy: TableRetentionDeclaration["policy"];
	readonly horizonDays: number | null;
	readonly proposedBy: string | null;
	readonly proposal: { readonly policy: Policy; readonly horizonDays: number | null } | null;
}

export interface ReadingData {
	readonly kind: "reading";
	readonly table: string;
	readonly at: string;
	readonly rows: number;
	readonly oldestAt: string | null;
	/** The table could not be measured: rows and age are the last reading's. */
	readonly failed: boolean;
}

const tableName = z.string().regex(/^[a-z_][a-z0-9_]{0,62}$/);
const policyInput = z.object({ policy: z.enum(["swept", "bounded-by-writer", "permanent"]), horizonDays: z.number().int().min(1).max(36_500).nullable().default(null) });
/** A reading older than this no longer says whether the table is within its horizon. */
const READING_STALE_MS = 2 * DAY_MS;

async function latestReading(context: Pick<ServerContext, "features" | "deps">, table: string): Promise<(ReadingData & { stale: boolean }) | null> {
	const [record] = await newest<ReadingData>(context, TABLE_RETENTION, `~reading/${table}/`);
	return record === undefined ? null : { ...record.data, stale: record.data.failed || context.deps.now().getTime() - Date.parse(record.data.at) > READING_STALE_MS };
}

/** True when the newest fresh reading puts the oldest row beyond the horizon, false when inside, null when not known. */
async function breach(context: Pick<ServerContext, "features" | "deps">, data: TableData): Promise<boolean | null> {
	const reading = await latestReading(context, data.table);
	if (reading === null || reading.stale || data.horizonDays === null) return null;
	return reading.oldestAt !== null && context.deps.now().getTime() - Date.parse(reading.oldestAt) > data.horizonDays * DAY_MS;
}

const TIME_COLUMNS = ["created_at", "created", "at", "ts", "recorded_at"];

/** Rows and oldest age of one table. Throws when it cannot be measured, leaving the last reading to age. */
async function measure(sql: NonNullable<FeatureDeps["sql"]>, table: string): Promise<{ rows: number; oldestAt: string | null }> {
	const columns = (await sql`
		select column_name from information_schema.columns
		where table_schema = current_schema() and table_name = ${table} and data_type like 'timestamp%'
		order by ordinal_position`) as { column_name: string }[];
	const names = columns.map((column) => column.column_name);
	const column = TIME_COLUMNS.find((name) => names.includes(name)) ?? names[0];
	const [row] = (column === undefined
		? await sql`select count(*) as rows, null as oldest from ${sql(table)}`
		: await sql`select count(*) as rows, min(${sql(column)}) as oldest from ${sql(table)}`) as { rows: unknown; oldest: unknown }[];
	if (row === undefined) throw new Error(`table ${table} could not be measured`);
	return { rows: int(row.rows), oldestAt: row.oldest === null ? null : iso(row.oldest) };
}

export const tableRetentionModule: FeatureModule = feature<TableData | ReadingData>({
	id: TABLE_RETENTION,
	read: sharedRead,
	create: creation({
		role: "operator",
		input: z.discriminatedUnion("kind", [
			z.object({ kind: z.literal("table"), table: tableName }),
			z.object({ kind: z.literal("reading"), table: tableName, at: z.iso.datetime(), rows: z.number().int().min(0), oldestAt: z.iso.datetime().nullable(), failed: z.boolean() }),
		]),
		key: (input) => (input.kind === "table" ? `table/${input.table}` : `~reading/${input.table}/${input.at}`),
		guard: ({ input, actor }) => (input.kind === "reading" && !actor.isServer ? "only the server measures" : null),
		data: ({ input }): TableData | ReadingData => (input.kind === "reading" ? input : { ...input, policy: "undeclared", horizonDays: null, proposedBy: null, proposal: null }),
	}),
	actions: {
		propose: action({
			from: ["undeclared", "declared"],
			to: "proposed",
			role: "operator",
			input: policyInput,
			guard: ({ input }) => (input.policy === "swept" && input.horizonDays === null ? "a swept table needs a horizon" : null),
			data: ({ record, input, actor }) => ({ ...(record.data as TableData), proposal: input, proposedBy: actor.surface }),
		}),
		accept: action({
			from: ["proposed"],
			to: "declared",
			role: "operator",
			input: policyInput,
			guard: ({ record, input, actor }) => {
				const data = record.data as TableData;
				if (actor.surface === data.proposedBy) return "a different operator accepts a proposal";
				return data.proposal?.policy === input.policy && data.proposal.horizonDays === input.horizonDays ? null : "that is not the standing proposal";
			},
			data: ({ record }) => {
				const data = record.data as TableData;
				return { ...data, policy: data.proposal?.policy ?? "undeclared", horizonDays: data.proposal?.horizonDays ?? null, proposal: null };
			},
			event: "planes.table_retention.declared",
		}),
		reject: action({
			from: ["proposed"],
			to: "undeclared",
			role: "operator",
			input: none,
			data: ({ record }) => ({ ...(record.data as TableData), policy: "undeclared" as const, horizonDays: null, proposal: null, proposedBy: null }),
		}),
		breach: action({
			from: ["declared"],
			to: "breached",
			role: "server",
			input: none,
			guard: async (context) => ((await breach(context, context.record.data as TableData)) === true ? null : "the oldest row is not beyond the horizon"),
			event: "planes.table_retention.breached",
		}),
		recover: action({
			from: ["breached"],
			to: "declared",
			role: "server",
			input: none,
			guard: async (context) => ((await breach(context, context.record.data as TableData)) === false ? null : "the oldest row is not known to be inside the horizon"),
		}),
	},
	queries: {
		register: {
			role: "surface",
			input: z.object({}),
			run: async (context) => {
				const tables: (TableRetentionDeclaration & { state: string; stale: boolean; withinPolicy: boolean | null })[] = [];
				for await (const record of walkRecords<TableData>(context, TABLE_RETENTION, { keyPrefix: "table/" })) {
					const reading = await latestReading(context, record.data.table);
					const beyond = record.state === "declared" || record.state === "breached" ? await breach(context, record.data) : null;
					tables.push({
						table: record.data.table,
						policy: record.data.policy,
						horizonDays: record.data.horizonDays,
						rows: reading?.rows ?? 0,
						oldestAt: reading?.oldestAt ?? null,
						state: record.state,
						stale: reading?.stale ?? true,
						withinPolicy: beyond === null ? null : !beyond,
					});
				}
				return { tables: tables.sort((a, b) => a.table.localeCompare(b.table)) };
			},
		},
	},
	sweep: {
		everySeconds: 86_400,
		run: async (context) => {
			const sql = context.deps.sql;
			if (sql === null) return;
			const tables = (await sql`
				select table_name from information_schema.tables
				where table_schema = current_schema() and table_type = 'BASE TABLE' order by table_name`) as { table_name: string }[];
			await eachIsolated(tables, async ({ table_name: table }) => {
				const record: FeatureRecord = stored(await context.features.create(TABLE_RETENTION, { kind: "table", table }));
				const at = context.deps.now().toISOString();
				let reading: Awaited<ReturnType<typeof measure>>;
				try {
					reading = await measure(sql, table);
				} catch (cause) {
					const last = await latestReading(context, table);
					stored(await context.features.create(TABLE_RETENTION, { kind: "reading", table, at, rows: last?.rows ?? 0, oldestAt: last?.oldestAt ?? null, failed: true }));
					throw cause;
				}
				stored(await context.features.create(TABLE_RETENTION, { kind: "reading", table, at, ...reading, failed: false }));
				if (record.state !== "declared" && record.state !== "breached") return;
				const beyond = await breach(context, record.data as TableData);
				if (record.state === "declared" && beyond === true) stored(await context.features.act(TABLE_RETENTION, record.key, "breach"));
				else if (record.state === "breached" && beyond === false) stored(await context.features.act(TABLE_RETENTION, record.key, "recover"));
			});
		},
	},
});
