/** CF-INSIGHTS-07: the memory health scorecard, taken hourly per bank and kept. */
import { z } from "zod";
import { authorizeMemoryScope } from "../../../memory-scope.ts";
import type { BankHealthEpisode, BankHealthSnapshot } from "../../catalogue/insights.ts";
import { action, creation, feature, type FeatureModule, query, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { InsightsPorts } from "./ports.ts";
import { floorTo, HOUR, iso, NONE, nowMs, SurfaceName } from "./shared.ts";

export const BANK_HEALTH = "CF-INSIGHTS-07";

export interface Snapshot extends BankHealthSnapshot {
	readonly readable: boolean;
}
export interface BankData {
	readonly bank: string;
	/** The surface whose memory the bank holds. */
	readonly writer: string;
	readonly episode: BankHealthEpisode | null;
}
type Data = Snapshot | BankData;

const Bank = z.string().regex(/^[A-Za-z0-9_.-]{1,100}$/);
const Signal = z.number().min(0).nullable();
const create = z.discriminatedUnion("kind", [
	z.strictObject({ kind: z.literal("bank"), bank: Bank }),
	z.strictObject({ kind: z.literal("snapshot"), bank: Bank, hour: z.string().max(13), readable: z.boolean(), stalenessDays: Signal, contradictionRate: Signal, hitRate: Signal, utility: Signal, writeRejectionRate: Signal }),
]);

export const writerOfBankName = (bank: string): string => {
	const prefix = process.env.HINDSIGHT_BANK_PREFIX?.trim() || "sub-";
	return bank.startsWith(prefix) ? bank.slice(prefix.length) : bank;
};

/** The signals outside their bounds; null when nothing was read. */
export function breaches(snapshot: Snapshot): readonly string[] | null {
	const checks: readonly [string, number | null, (value: number) => boolean][] = [
		["staleness", snapshot.stalenessDays, (value) => value > 14],
		["contradiction", snapshot.contradictionRate, (value) => value > 0.1],
		["hit-rate", snapshot.hitRate, (value) => value < 0.3],
		["utility", snapshot.utility, (value) => value < 0.3],
		["write-rejection", snapshot.writeRejectionRate, (value) => value > 0.2],
	];
	if (!snapshot.readable || checks.every(([, value]) => value === null)) return null;
	return checks.filter(([, value, outside]) => value !== null && outside(value)).map(([name]) => name);
}

const newest = async (context: ServerContext, bank: string, limit: number): Promise<Snapshot[]> =>
	(await context.features.list<Snapshot>(BANK_HEALTH, { keyPrefix: `snap|${bank}|`, order: "newest", limit })).map((record) => record.data);

export function bankHealthModule(ports: InsightsPorts): FeatureModule {
	const move = (from: readonly string[], to: string, wanted: (context: ServerContext, data: BankData) => Promise<boolean>, event?: string) =>
		action<Data, unknown>({
			from,
			to,
			role: "server",
			input: NONE,
			guard: async (context) => {
				if (!context.record.key.startsWith("bank|")) return "a snapshot does not move";
				return (await wanted(context, context.record.data as BankData)) ? null : "the scorecards do not support this move";
			},
			data: async (context) => {
				const data = context.record.data as BankData;
				const [latest] = await newest(context, data.bank, 1);
				const signals = latest === undefined ? null : breaches(latest);
				const episode = to === "degraded" ? { bank: data.bank, signals: signals ?? [], since: iso(nowMs(context)) } : to === "healthy" ? null : data.episode;
				return { ...data, episode };
			},
			...(event === undefined ? {} : { event }),
		});
	const latestIs = (outside: boolean) => async (context: ServerContext, data: BankData): Promise<boolean> => {
		const [latest] = await newest(context, data.bank, 1);
		const signals = latest === undefined ? null : breaches(latest);
		return signals !== null && signals.length > 0 === outside;
	};
	return feature<Data>({
		id: BANK_HEALTH,
		read: (actor, record) => actor.isOperator || actor.surface === writerOfBankName(record.data.bank),
		create: creation<Data, z.infer<typeof create>>({
			role: "server",
			input: create,
			state: "unmeasured",
			key: (input) => (input.kind === "bank" ? `bank|${input.bank}` : `snap|${input.bank}|${input.hour}`),
			data: ({ input, deps }) => {
				if (input.kind === "bank") return { bank: input.bank, writer: writerOfBankName(input.bank), episode: null };
				const { kind: _kind, hour: _hour, ...snapshot } = input;
				return { ...snapshot, takenAt: deps.now().toISOString() };
			},
		}),
		actions: {
			measured_healthy: move(["unmeasured"], "healthy", latestIs(false)),
			measured_degraded: move(["unmeasured"], "degraded", latestIs(true), "insights.bank_health.degraded"),
			degrade: move(["healthy"], "degraded", latestIs(true), "insights.bank_health.degraded"),
			recover: move(
				["degraded"],
				"healthy",
				async (context, data) => {
					const two = await newest(context, data.bank, 2);
					return two.length === 2 && two.every((snapshot) => breaches(snapshot)?.length === 0);
				},
				"insights.bank_health.recovered",
			),
			lose: move(["healthy"], "unmeasured", async (context, data) => {
				const [latest] = await newest(context, data.bank, 1);
				return latest !== undefined && breaches(latest) === null;
			}),
			retire: move(["healthy", "degraded", "unmeasured"], "retired", async (context, data) => {
				const card = await ports.memoryHealth(context.deps);
				return card?.state === "ok" && !card.banks.some((score) => score.bank === data.bank) && !card.unavailable.some((entry) => entry.bank === data.bank);
			}),
		},
		queries: {
			history: query({
				role: "surface",
				input: z.strictObject({ bank: Bank }),
				run: async (context) => {
					const writer = writerOfBankName(context.input.bank);
					const granted = context.actor.isOperator || context.actor.surface === writer || authorizeGrant(context, context.actor.surface, writer);
					if (!granted) return { result: "not-granted" };
					const snapshots = await newest(context, context.input.bank, 168);
					const latest = snapshots[0];
					return { result: "ok", ageSeconds: latest === undefined ? null : Math.floor((nowMs(context) - Date.parse(latest.takenAt)) / 1000), snapshots };
				},
			}),
		},
		sweep: {
			everySeconds: 900,
			run: async (context) => {
				// Off or unreadable: nothing is sampled, and records keep what they last showed.
				const card = await ports.memoryHealth(context.deps);
				if (card === null || card.state !== "ok") return;
				const blank = { stalenessDays: null, contradictionRate: null, hitRate: null, utility: null, writeRejectionRate: null };
				const readings = [
					...card.banks.map((score) => ({
						bank: score.bank,
						readable: true,
						stalenessDays: score.staleness_days,
						contradictionRate: score.contradiction_rate,
						hitRate: score.hit_rate,
						utility: score.utility,
						writeRejectionRate: score.write_rejection_rate,
					})),
					...card.unavailable.map((entry) => ({ bank: entry.bank, readable: false, ...blank })),
				];
				const hour = iso(floorTo(nowMs(context), HOUR)).slice(0, 13);
				for (const reading of readings) {
					await context.features.create(BANK_HEALTH, { kind: "snapshot", hour, ...reading });
					await context.features.create(BANK_HEALTH, { kind: "bank", bank: reading.bank });
				}
				for await (const record of walkRecords<BankData>(context, BANK_HEALTH, { keyPrefix: "bank|", state: ["healthy", "degraded", "unmeasured"] })) {
					const moves = { healthy: ["retire", "degrade", "lose"], degraded: ["retire", "recover"], unmeasured: ["retire", "measured_healthy", "measured_degraded"] }[record.state as "healthy" | "degraded" | "unmeasured"];
					for (const name of moves) if ((await context.features.act(BANK_HEALTH, record.key, name)).ok) break;
				}
			},
		},
	});
}

function authorizeGrant(context: ServerContext, surface: string, writer: string): boolean {
	const scope = `agent:${writer}`;
	const config = context.deps.substrate.memoryScopeView();
	return config.registry.has(scope) && authorizeMemoryScope(config, SurfaceName.parse(surface), scope, "read").ok;
}
