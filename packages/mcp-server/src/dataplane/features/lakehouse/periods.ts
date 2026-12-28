/**
 * CF-LAKEHOUSE-05: the overlap-safe period writer. A window reserves its hours before it writes them; an hour already written or
 * reserved rejects the window, and of two that race, the one requested first reserves.
 */
import { z } from "zod";
import { ledgerPeriodRows } from "../../../planes/iceberg-ledger-periods.ts";
import { LEDGER_PERIODS } from "../../../planes/iceberg-schema.ts";
import { batchProperty } from "../../../planes/iceberg.ts";
import type { PeriodWindow } from "../../catalogue/lakehouse.ts";
import { action, creation, feature, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { DAY_MS, F, guarded, HOUR_MS, hourOf, HourStart, memo, NoInput, type Ports, why } from "./shared.ts";

export interface PeriodData extends PeriodWindow {
	readonly reservedAt: string | null;
	/** The first hour that rejected the window. */
	readonly conflictHour: string | null;
}

const RESERVATION_MS = HOUR_MS / 2;
const MAX_WINDOW_MS = 31 * DAY_MS;
const batchOf = (data: PeriodWindow): string => `hours.${data.fromHour}.${data.toHour}`;
/** The first hour two windows share, or null. */
const shared = (a: PeriodWindow, b: PeriodWindow): string | null => (a.fromHour < b.toHour && b.fromHour < a.toHour ? new Date(Math.max(Date.parse(a.fromHour), Date.parse(b.fromHour))).toISOString() : null);

export function periodModules(ports: Ports): FeatureModule[] {
	type Context = ServerContext & { readonly record: FeatureRecord<PeriodData> };

	/** True when this window's own batch is already in the table: a crash after the commit. */
	const committed = async (data: PeriodWindow): Promise<boolean> => {
		const state = await ports.requireLake().lake.table(LEDGER_PERIODS);
		return state?.properties[batchProperty(batchOf(data))] !== undefined;
	};

	/** The first hour of the window that is already written or reserved by another, or null. */
	const conflictOf = memo(async (context: Context): Promise<string | null> => {
		const { data, key } = context.record;
		let first: string | null = null;
		const note = (hour: string | null) => {
			if (hour !== null && (first === null || hour < first)) first = hour;
		};
		for await (const other of walkRecords<PeriodData>(context, F.periods, { state: ["RESERVED", "WRITTEN"] })) if (other.key !== key) note(shared(data, other.data));
		if (!(await committed(data))) {
			for await (const rows of ports.requireLake().lake.batches(LEDGER_PERIODS)) {
				for (const row of rows) {
					const hour = row.grain === "hour" ? new Date(String(row.period_start)).toISOString() : null;
					if (hour !== null && hour >= data.fromHour && hour < data.toHour) note(hour);
				}
			}
		}
		return first;
	});

	/** Appends the window's hours once. Rejects until every one is anchored: WRITTEN covers the whole window. */
	const written = memo(async (context: Context): Promise<void> => {
		const { data } = context.record;
		const { lake } = ports.writableLake();
		if (await committed(data)) return;
		const ledger = context.deps.substrate.greptime;
		if (ledger === null || ledger === undefined) throw new Error("no ledger");
		const anchors = await ledger.anchorsBetween(Date.parse(data.fromHour), Date.parse(data.toHour));
		const anchored = new Set(anchors.map((anchor) => hourOf(anchor.period_start)));
		for (let ms = Date.parse(data.fromHour); ms < Date.parse(data.toHour); ms += HOUR_MS) {
			const hour = new Date(ms).toISOString();
			if (!anchored.has(hour)) throw new RangeError(`hour ${hour} is not anchored yet`);
		}
		const periods = anchors.map((anchor) => ({ periodStart: hourOf(anchor.period_start), periodEnd: new Date(Date.parse(hourOf(anchor.period_start)) + HOUR_MS).toISOString(), root: anchor.root, eventCount: anchor.event_count }));
		const rows = ledgerPeriodRows({ rpcUrl: context.deps.config.solana?.rpcUrl ?? "", periods, anchors, nowMs: context.deps.now().getTime() });
		await lake.append(
			LEDGER_PERIODS,
			batchOf(data),
			rows.map((row) => ({ ...row, grain: "hour", archive_sha256: null, archived_at: null })),
			{ commit: true },
		);
	});

	const earlier = async (context: Context): Promise<FeatureRecord<PeriodData> | undefined> => {
		const { record } = context;
		for await (const other of walkRecords<PeriodData>(context, F.periods, { state: "REQUESTED" })) {
			if (other.key !== record.key && shared(record.data, other.data) !== null && (other.createdAt < record.createdAt || (other.createdAt === record.createdAt && other.key < record.key))) return other;
		}
		return undefined;
	};

	return [
		feature<PeriodData>({
			id: F.periods,
			create: creation({
				role: "operator",
				input: z
					.object({ fromHour: HourStart, toHour: HourStart })
					.strict()
					.refine((input) => input.fromHour < input.toHour && Date.parse(input.toHour) - Date.parse(input.fromHour) <= MAX_WINDOW_MS, "a window is 1 hour to 31 days, from before to"),
				key: (input) => `${input.fromHour}_${input.toHour}`,
				data: ({ input }) => ({ fromHour: input.fromHour, toHour: input.toHour, writerFence: 0, reservedAt: null, conflictHour: null }),
			}),
			actions: {
				reserve: action<PeriodData, unknown>({
					from: ["REQUESTED"],
					to: "RESERVED",
					role: "operator",
					input: NoInput,
					// One reservation at a time, so no other window can reserve between the overlap check and this move.
					lock: () => F.periods,
					guard: guarded(async (context) => {
						const hour = await conflictOf(context);
						if (hour !== null) return `hour ${hour} is already written or reserved`;
						const first = await earlier(context);
						return first === undefined ? null : `the window ${first.key} was requested first and shares hours`;
					}),
					data: (context) => ({ ...context.record.data, writerFence: context.record.data.writerFence + 1, reservedAt: context.deps.now().toISOString() }),
				}),
				reject: action<PeriodData, unknown>({
					from: ["REQUESTED"],
					to: "REJECTED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => ((await conflictOf(context)) === null ? "no hour of the window overlaps" : null)),
					data: async (context) => ({ ...context.record.data, conflictHour: await conflictOf(context) }),
					event: "lakehouse.period.rejected",
				}),
				write: action<PeriodData, unknown>({
					from: ["RESERVED"],
					to: "WRITTEN",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						try {
							await written(context);
						} catch (cause) {
							return cause instanceof RangeError ? cause.message : why(cause);
						}
						return null;
					}),
					event: "lakehouse.period.written",
				}),
				expire: action<PeriodData, unknown>({
					from: ["RESERVED"],
					to: "REQUESTED",
					role: "operator",
					input: NoInput,
					guard: guarded(async (context) => {
						const { data } = context.record;
						if (data.reservedAt !== null && context.deps.now().getTime() - Date.parse(data.reservedAt) < RESERVATION_MS) return "the reservation has not expired";
						return (await committed(data)) ? "the snapshot is committed: write records it" : null;
					}),
					data: (context) => ({ ...context.record.data, reservedAt: null }),
				}),
			},
			sweep: {
				everySeconds: 60,
				run: async (context) => {
					if (ports.lake() === null) return;
					const open = await context.features.list<PeriodData>(F.periods, { state: ["REQUESTED", "RESERVED"], limit: 100 });
					for (const record of [...open].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
						if (record.state === "REQUESTED") {
							if (!(await context.features.act(F.periods, record.key, "reject")).ok) await context.features.act(F.periods, record.key, "reserve");
						} else if (!(await context.features.act(F.periods, record.key, "write")).ok) await context.features.act(F.periods, record.key, "expire");
					}
				},
			},
		}),
	];
}
