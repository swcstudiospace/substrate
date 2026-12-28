/**
 * CF-LAKEHOUSE-01: typed column contracts. A contract is released with code, checked against the live table or view, and retired once
 * nothing reads the column. An aggregate view a Superset role may read never carries free text.
 */
import { z } from "zod";
import { AGGREGATE_VIEWS, OPERATOR_VIEWS } from "../../../superset/roles.ts";
import { escapeSqlString } from "../../../planes/databend-rows.ts";
import { ICEBERG_TABLES } from "../../../planes/iceberg-schema.ts";
import { IcebergError } from "../../../planes/iceberg.ts";
import type { ColumnContract } from "../../catalogue/lakehouse.ts";
import { action, creation, feature, query, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { TOOL_RECEIPTS } from "./receipt-rows.ts";
import { type ColumnFamily, ICEBERG_PREFIX, type ReleasedColumn } from "./released.ts";
import { F, guarded, memo, NoInput, type Ports, why } from "./shared.ts";

export interface ContractData extends ColumnContract {
	readonly type: ColumnFamily;
	readonly release: string;
	/** Never reused within a table. */
	readonly columnId: number;
	/** What the last check found, while VIOLATED. */
	readonly problem: string | null;
}

type Sensitivity = ColumnContract["sensitivity"];
const RANK: Readonly<Record<Sensitivity, number>> = { number: 0, identifier: 1, text: 2 };
const AGGREGATES: ReadonlySet<string> = new Set<string>([...AGGREGATE_VIEWS, ...OPERATOR_VIEWS]);
const Name = z.string().regex(/^[a-z][a-z0-9_.]{0,100}$/);
const CreateInput = z.object({ table: Name, column: Name, release: z.string().regex(/^[A-Za-z0-9._-]{1,64}$/), sensitivity: z.enum(["number", "identifier", "text"]).optional() }).strict();

function familyOf(type: string): string {
	if (/CHAR|STRING|TEXT/i.test(type)) return "string";
	if (/INT|FLOAT|DOUBLE|DECIMAL/i.test(type)) return "number";
	if (/TIMESTAMP|DATE/i.test(type)) return "time";
	return type.toLowerCase();
}

/** Column name to type family; empty when the table is not there. Null when no engine is configured to ask. */
export type LiveColumns = ReadonlyMap<string, string> | null;

export async function liveColumns(ports: Ports, deps: FeatureDeps, table: string): Promise<LiveColumns> {
	if (table.startsWith(ICEBERG_PREFIX)) {
		const opened = ports.lake();
		if (opened === null) return null;
		const spec = [...ICEBERG_TABLES, TOOL_RECEIPTS].find((candidate) => `${ICEBERG_PREFIX}${candidate.name}` === table);
		if (spec === undefined) return new Map();
		const state = await opened.lake.table(spec);
		// A table not created yet cannot disagree; `table` rejects one whose columns are not this release's.
		return state === null ? null : new Map(state.columns.map((column) => [column.name, familyOf(column.type === "long" ? "int" : column.type)]));
	}
	const warehouse = ports.warehouse(deps);
	if (warehouse === null) return null;
	const rows = await warehouse.rows(`SELECT name, data_type FROM system.columns WHERE database = '${escapeSqlString(warehouse.database)}' AND table = '${escapeSqlString(table)}'`);
	return new Map(rows.map((row) => [String(row.name), familyOf(String(row.data_type))]));
}

async function contractsOf(context: ServerContext, table: string): Promise<FeatureRecord<ContractData>[]> {
	return context.features.list<ContractData>(F.contracts, { keyPrefix: `${table}.`, limit: 500 });
}

/** The tightest sensitivity any release or operator has given the column. */
function effectiveSensitivity(column: ReleasedColumn, records: readonly FeatureRecord<ContractData>[]): Sensitivity {
	let tightest = column.sensitivity;
	for (const { data } of records) if (data.column === column.column && RANK[data.sensitivity] > RANK[tightest]) tightest = data.sensitivity;
	return tightest;
}

/** Why an aggregate view would expose free text, or null. */
function exposedText(ports: Ports, table: string, records: readonly FeatureRecord<ContractData>[], live: LiveColumns): string | null {
	if (!AGGREGATES.has(table)) return null;
	const declared = ports.columns.filter((column) => column.table === table);
	const text = declared.find((column) => effectiveSensitivity(column, records) === "text");
	if (text !== undefined) return `aggregate view ${table} would expose the text column ${text.column}`;
	for (const [name, family] of live ?? []) {
		if (family === "string" && !declared.some((column) => column.column === name)) return `aggregate view ${table} holds the undeclared text column ${name}`;
	}
	return null;
}

/** Why the live table or view disagrees with `contract`, or null. */
export function disagreement(ports: Ports, contract: ContractData, records: readonly FeatureRecord<ContractData>[], live: LiveColumns): string | null {
	if (live === null) return null;
	const found = live.get(contract.column);
	if (found === undefined) return `${contract.table} has no column ${contract.column}`;
	if (found !== contract.type) return `${contract.table}.${contract.column} is ${found}, declared ${contract.type}`;
	const declared = new Set([...ports.columns.filter((column) => column.table === contract.table).map((column) => column.column), ...records.filter((record) => record.state !== "RETIRED").map((record) => record.data.column)]);
	const extra = [...live.keys()].find((name) => !declared.has(name));
	if (extra !== undefined) return `${contract.table} holds the undeclared column ${extra}`;
	return exposedText(ports, contract.table, records, live);
}

/** A writer's check: the columns of `columns` this release does not declare for `table`, or has retired. */
export async function undeclaredColumns(ports: Ports, context: ServerContext, table: string, columns: readonly string[]): Promise<string[]> {
	const retired = new Set((await contractsOf(context, table)).filter((record) => record.state === "RETIRED" && record.data.release === ports.release).map((record) => record.data.column));
	const declared = new Set(ports.columns.filter((column) => column.table === table).map((column) => column.column));
	return columns.filter((column) => !declared.has(column) || retired.has(column));
}

export function contractModules(ports: Ports): FeatureModule[] {
	const checked = memo(async (context: ServerContext & { readonly record: FeatureRecord<ContractData> }) => {
		const { data } = context.record;
		const records = await contractsOf(context, data.table);
		return disagreement(ports, data, records, await liveColumns(ports, context.deps, data.table));
	});

	return [
		feature<ContractData>({
			id: F.contracts,
			read: "surface",
			create: creation({
				role: "operator",
				input: CreateInput,
				key: (input) => `${input.table}.${input.column}@${input.release}`,
				guard: guarded(async (context) => {
					const { input, actor } = context;
					const column = ports.columns.find((candidate) => candidate.table === input.table && candidate.column === input.column);
					if (column === undefined) return `${input.table}.${input.column} is not declared by this release`;
					const sensitivity = effectiveSensitivity(column, await contractsOf(context, input.table));
					if (input.sensitivity !== undefined && RANK[input.sensitivity] < RANK[sensitivity]) return "sensitivity may only be tightened";
					const tightening = actor.isOperator && !actor.isServer && input.sensitivity !== undefined && RANK[input.sensitivity] > RANK[sensitivity];
					if (input.release !== ports.release && !tightening) return `release ${input.release} is not the running release`;
					return null;
				}),
				data: async (context) => {
					const { input } = context;
					const column = ports.columns.find((candidate) => candidate.table === input.table && candidate.column === input.column);
					if (column === undefined) throw new Error("the column left the release between guard and data");
					const records = await contractsOf(context, input.table);
					const same = records.find((record) => record.data.column === input.column);
					const columnId = same?.data.columnId ?? records.reduce((highest, record) => Math.max(highest, record.data.columnId), 0) + 1;
					const declared = effectiveSensitivity(column, records);
					const sensitivity = input.sensitivity !== undefined && RANK[input.sensitivity] > RANK[declared] ? input.sensitivity : declared;
					return { ...column, sensitivity, release: input.release, columnId, problem: null };
				},
			}),
			actions: {
				release: action<ContractData, unknown>({
					from: ["PROPOSED"],
					to: "ACTIVE",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						const { data } = context.record;
						const records = await contractsOf(context, data.table);
						const taken = records.find((record) => record.data.columnId === data.columnId && record.data.column !== data.column);
						if (taken !== undefined) return `column id ${data.columnId} is already ${taken.data.column}'s`;
						return exposedText(ports, data.table, records, await liveColumns(ports, context.deps, data.table));
					}),
				}),
				violate: action<ContractData, unknown>({
					from: ["ACTIVE"],
					to: "VIOLATED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => ((await checked(context)) === null ? "the live table agrees with the contract" : null)),
					data: async (context) => ({ ...context.record.data, problem: await checked(context) }),
					event: "lakehouse.contract.violated",
				}),
				correct: action<ContractData, unknown>({
					from: ["VIOLATED"],
					to: "ACTIVE",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						try {
							return await checked(context);
						} catch (cause) {
							if (cause instanceof IcebergError && cause.rule === "schema") return cause.message;
							return why(cause);
						}
					}),
					data: (context) => ({ ...context.record.data, problem: null }),
				}),
				retire: action<ContractData, unknown>({
					from: ["ACTIVE"],
					to: "RETIRED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						const { data } = context.record;
						if (ports.columns.some((column) => column.table === data.table && column.column === data.column)) return "this release still declares the column";
						if ((await liveColumns(ports, context.deps, data.table))?.has(data.column) === true) return "the live table still has the column";
						const superset = ports.superset(context.deps);
						if (superset !== null) {
							const named = new RegExp(`\\b${data.column}\\b`);
							const reader = (await superset.dashboards()).flatMap((dashboard) => dashboard.charts).find((chart) => chart.dataset === data.table && named.test(JSON.stringify(chart.params)));
							if (reader !== undefined) return `the chart ${reader.name} still reads the column`;
						}
						return null;
					}),
				}),
			},
			queries: {
				admit: query({
					role: "surface",
					input: z.object({ table: Name, columns: z.array(Name).min(1).max(100) }).strict(),
					run: async (context) => {
						const undeclared = await undeclaredColumns(ports, context, context.input.table, context.input.columns);
						return { admitted: undeclared.length === 0, undeclared };
					},
				}),
			},
			// Contracts are released with code: the server proposes and releases what this release declares, then checks it.
			sweep: {
				everySeconds: 300,
				run: async (context) => {
					const records = await context.features.list<ContractData>(F.contracts, { limit: 500 });
					const known = new Set(records.map((record) => record.key));
					for (const { table, column } of ports.columns) {
						if (!known.has(`${table}.${column}@${ports.release}`)) await context.features.create(F.contracts, { table, column, release: ports.release });
					}
					const live = new Map<string, Promise<LiveColumns | "unreadable">>();
					for (const record of await context.features.list<ContractData>(F.contracts, { state: ["PROPOSED", "ACTIVE", "VIOLATED"], limit: 500 })) {
						const { table, column } = record.data;
						if (record.state === "PROPOSED") {
							await context.features.act(F.contracts, record.key, "release");
							continue;
						}
						if (!ports.columns.some((candidate) => candidate.table === table && candidate.column === column)) {
							if (record.state === "ACTIVE") await context.features.act(F.contracts, record.key, "retire");
							continue;
						}
						let columns = live.get(table);
						if (columns === undefined) {
							columns = liveColumns(ports, context.deps, table).catch(() => "unreadable" as const);
							live.set(table, columns);
						}
						const found = await columns;
						if (found === "unreadable") continue;
						const problem = disagreement(ports, record.data, records, found);
						if (record.state === "ACTIVE" && problem !== null) await context.features.act(F.contracts, record.key, "violate");
						else if (record.state === "VIOLATED" && problem === null) await context.features.act(F.contracts, record.key, "correct");
					}
				},
			},
		}),
	];
}
