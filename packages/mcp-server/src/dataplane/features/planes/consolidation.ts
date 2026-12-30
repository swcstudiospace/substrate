/** CF-PLANES-01: the Hindsight consolidation watch's failure episodes and retry budget, as records. */
import { z } from "zod";
import { action, creation, feature, type FeatureModule, type FeatureRecord, type ServerContext, walkRecords } from "../../engine/types.ts";
import type { ConsolidationRecoveryRound } from "../../catalogue/planes.ts";
import { planesPort } from "./port.ts";
import { eachIsolated, newest, operatorRead, sha, stored } from "./shared.ts";

export const CONSOLIDATION = "CF-PLANES-01";
/** Recovery rounds a budget holds, and the first backoff between them (each later one doubles). */
export const ROUND_BUDGET = 3;
const BACKOFF_MS = 10 * 60_000;
const ROUNDS_KEPT = 20;

export interface EpisodeData {
	readonly bank: string;
	readonly openedAt: string;
	readonly failedUnits: number;
	readonly failedOperations: number;
	readonly attempts: number;
	readonly budget: number;
	readonly nextAt: string;
	readonly rounds: readonly ConsolidationRecoveryRound[];
}

/** Keys reach the ledger with every event, and bank names are for operators only. */
const bankKey = (bank: string): string => sha(bank).slice(0, 24);

const bankName = z.string().min(1).max(120);
const counts = z.object({ failedUnits: z.number().int().min(0), failedOperations: z.number().int().min(0) });
const none = z.object({});

async function failing(context: Pick<ServerContext, "deps">, bank: string): Promise<boolean | null> {
	const reading = await planesPort(context.deps).consolidation?.read(bank);
	return reading === undefined ? null : reading.failedUnits + reading.failedOperations > 0;
}

const opened = (context: Pick<ServerContext, "deps">, bank: string, at: string, reading: { failedUnits: number; failedOperations: number }): EpisodeData => ({
	bank,
	openedAt: at,
	failedUnits: reading.failedUnits,
	failedOperations: reading.failedOperations,
	attempts: 0,
	budget: ROUND_BUDGET,
	nextAt: context.deps.now().toISOString(),
	rounds: [],
});

async function watch(context: ServerContext, bank: string): Promise<void> {
	const port = planesPort(context.deps).consolidation;
	if (port === undefined) return;
	const reading = await port.read(bank);
	const broken = reading.failedUnits + reading.failedOperations > 0;
	const input = { failedUnits: reading.failedUnits, failedOperations: reading.failedOperations };
	let [record] = await newest<EpisodeData>(context, CONSOLIDATION, `${bankKey(bank)}@`);
	if (record === undefined) {
		if (!broken) return;
		record = stored(await context.features.create<EpisodeData>(CONSOLIDATION, { bank, startedAt: context.deps.now().toISOString() }));
	}
	const act = async (name: string, value: unknown = {}): Promise<FeatureRecord<EpisodeData>> => stored(await context.features.act<EpisodeData>(CONSOLIDATION, (record as FeatureRecord).key, name, value));
	if (!broken) {
		if (record.state !== "cleared") await act("clear");
		return;
	}
	if (record.state === "cleared") record = await act("reopen", input);
	else if (record.state === "recovering") record = await act("stillFailing", input);
	if (record.state !== "failing") return;
	if (record.data.attempts >= record.data.budget) await act("exhaust");
	else if (Date.parse(record.data.nextAt) <= context.deps.now().getTime()) await act("recover", input);
}

export const consolidationModule: FeatureModule = feature<EpisodeData>({
	id: CONSOLIDATION,
	read: operatorRead,
	create: creation({
		role: "server",
		input: z.object({ bank: bankName, startedAt: z.iso.datetime() }),
		key: (input) => `${bankKey(input.bank)}@${input.startedAt}`,
		guard: async (context) => ((await failing(context, context.input.bank)) === true ? null : "the bank does not read as failing"),
		data: async (context) => {
			const reading = await planesPort(context.deps).consolidation?.read(context.input.bank);
			return opened(context, context.input.bank, context.input.startedAt, reading ?? { failedUnits: 0, failedOperations: 0 });
		},
		event: "planes.consolidation.failing",
	}),
	actions: {
		recover: action({
			from: ["failing"],
			to: "recovering",
			role: "server",
			input: counts,
			lock: ({ record }) => `planes:consolidation:${record.data.bank}`,
			guard: ({ record, deps }) => {
				if (planesPort(deps).consolidation === undefined) return "no consolidation backend";
				if (record.data.attempts >= record.data.budget) return "the recovery budget is spent";
				return Date.parse(record.data.nextAt) > deps.now().getTime() ? "the backoff has not passed" : null;
			},
			data: ({ record, deps, input }) => {
				const attempts = record.data.attempts + 1;
				const at = deps.now();
				return {
					...record.data,
					...input,
					attempts,
					nextAt: new Date(at.getTime() + BACKOFF_MS * 2 ** (attempts - 1)).toISOString(),
					rounds: [...record.data.rounds, { bank: record.data.bank, attempt: attempts, at: at.toISOString() }].slice(-ROUNDS_KEPT),
				};
			},
			// After the count is stored, so a round that is not counted never runs.
			effect: async ({ moved, deps }) => planesPort(deps).consolidation?.recover(moved.data.bank),
		}),
		stillFailing: action({
			from: ["recovering"],
			to: "failing",
			role: "server",
			input: counts,
			guard: async (context) => ((await failing(context, context.record.data.bank)) === true ? null : "the bank no longer reads as failing"),
			data: ({ record, input }) => ({ ...record.data, ...input }),
		}),
		exhaust: action({
			from: ["failing"],
			to: "exhausted",
			role: "server",
			input: none,
			guard: ({ record }) => (record.data.attempts >= record.data.budget ? null : "the recovery budget is not spent"),
			event: "planes.consolidation.exhausted",
		}),
		clear: action({
			from: ["recovering", "failing", "exhausted"],
			to: "cleared",
			role: "server",
			input: none,
			guard: async (context) => ((await failing(context, context.record.data.bank)) === false ? null : "the bank does not read as clear"),
			data: ({ record }) => ({ ...record.data, failedUnits: 0, failedOperations: 0 }),
			event: "planes.consolidation.cleared",
		}),
		grant: action({
			from: ["exhausted"],
			to: "failing",
			role: "operator",
			input: none,
			data: ({ record, deps }) => ({ ...record.data, budget: record.data.budget + ROUND_BUDGET, nextAt: deps.now().toISOString() }),
		}),
		reopen: action({
			from: ["cleared"],
			to: "failing",
			role: "server",
			input: counts,
			guard: async (context) => ((await failing(context, context.record.data.bank)) === true ? null : "the bank does not read as failing"),
			data: (context) => opened(context, context.record.data.bank, context.deps.now().toISOString(), context.input),
			event: "planes.consolidation.failing",
		}),
	},
	sweep: {
		everySeconds: 900,
		run: async (context) => {
			const banks = planesPort(context.deps).consolidation?.banks() ?? [];
			// A bank that cannot be read keeps its episode as it is.
			await eachIsolated(banks, (bank) => context.lock(`planes:consolidation-watch:${bank}`, () => watch(context, bank)));
			// An episode of a bank no longer configured is left as it stands.
		},
	},
	queries: {
		rounds: {
			role: "operator",
			input: z.object({}),
			run: async (context) => {
				const rounds: ConsolidationRecoveryRound[] = [];
				for await (const record of walkRecords<EpisodeData>(context, CONSOLIDATION)) rounds.push(...record.data.rounds);
				return { rounds: rounds.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 200) };
			},
		},
	},
});
