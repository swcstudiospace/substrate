/** CF-OBSERVABILITY-06: the drop ledger of bounded derived queues, and the rebuild of what they lost. */
import { z } from "zod";
import type { Substrate } from "../../../service.ts";
import type { SubstrateEvent } from "../../../types.ts";
import type { BankSink } from "../../bank-sink.ts";
import type { ObsBackfillTask, ObsDropRecord } from "../../catalogue/observability.ts";
import type { ToolCallReceipt } from "../../contracts.ts";
import { buildToolCallReceipt } from "../../receipts.ts";
import { PostgresToolReceiptStore } from "../../receipts-store.ts";
import { action, creation, feature, trustedRunner, type ActionContext, type FeatureDeps, type FeatureModule } from "../../engine/types.ts";
import { HISTORY_MAX, NAME, NO_INPUT, readAll, recordKey } from "./shared.ts";

const DROPS = "CF-OBSERVABILITY-06";
const WINDOW_SECONDS = 300;
/** The derived queues whose lost items this server can rebuild from the ledger. */
const RECEIPT_QUEUE = "tool-receipts";
const BANK_QUEUE = "bank-retain";

/** The derived copy of the bank queue: the bank sink's replay of ledger events. */
export type BankReplayTarget = Pick<BankSink, "replay" | "missing">;

/** The derived copy of the receipt queue. */
export interface ReceiptTarget {
	insert(receipt: ToolCallReceipt): Promise<void>;
	/** The ids it does not hold. */
	missing(ids: readonly string[]): Promise<string[]>;
}

export interface DropData extends ObsDropRecord {
	readonly windowSeconds: number;
	readonly backfill?: ObsBackfillTask;
}

function postgresTarget(deps: FeatureDeps): ReceiptTarget | null {
	const { sql } = deps;
	if (sql === null) return null;
	const store = new PostgresToolReceiptStore(sql);
	return {
		insert: async (receipt) => {
			await store.insert(receipt);
		},
		missing: async (ids) => {
			if (ids.length === 0) return [];
			const rows = (await sql`select receipt_id from tool_call_receipts where receipt_id in ${sql([...ids])}`) as Array<{ receipt_id: string }>;
			const held = new Set(rows.map((row) => row.receipt_id));
			return ids.filter((id) => !held.has(id));
		},
	};
}

function serviceBankSink(deps: FeatureDeps): BankReplayTarget | null {
	const service = deps.substrate as Substrate & { bankReplayTarget?: () => BankReplayTarget | null };
	return service.bankReplayTarget?.() ?? null;
}

const dropCreate = z.object({
	queue: NAME,
	host: NAME,
	window: z.string().datetime(),
	windowSeconds: z.number().int().min(1).max(86_400).default(WINDOW_SECONDS),
	reason: z.enum(["full", "refused", "shutdown"]),
	count: z.number().int().min(1),
	firstKey: z.string().min(1).max(200),
	lastKey: z.string().min(1).max(200),
});

export interface DropLedgerOptions {
	readonly target?: (deps: FeatureDeps) => ReceiptTarget | null;
	readonly bank?: (deps: FeatureDeps) => BankReplayTarget | null;
}

export function dropLedgerModule(options: DropLedgerOptions = {}): FeatureModule {
	const targetOf = options.target ?? postgresTarget;
	const bankOf = options.bank ?? serviceBankSink;
	/** The process counters already recorded; they restart at zero with the process, as this does. */
	const seen = new Map<string, number>();
	/** Drops counted after a window's record was created, folded in when it is flushed. */
	const pending = new Map<string, number>();

	/** The ledger events of the window and one window of slack before it; null when they cannot all be read. */
	async function windowEvents(deps: FeatureDeps, data: DropData, kind?: SubstrateEvent["kind"]): Promise<SubstrateEvent[] | null> {
		const start = Date.parse(data.window) - data.windowSeconds * 1000;
		const end = Date.parse(data.window) + data.windowSeconds * 1000;
		const read = await readAll(deps, { since: new Date(start).toISOString(), until: new Date(end).toISOString(), ...(kind === undefined ? {} : { kind }) }, HISTORY_MAX);
		// A window that cannot be read whole cannot be declared matching.
		if (read === null || read.truncated) return null;
		return read.events.filter((event) => Date.parse(event.ts) < end);
	}

	/** The receipts the ledger says the window should hold; null when unreadable. */
	async function expected(deps: FeatureDeps, data: DropData): Promise<ToolCallReceipt[] | null> {
		return (await windowEvents(deps, data, "tool.call"))?.flatMap((event) => buildToolCallReceipt(event) ?? []) ?? null;
	}

	async function lost(context: ActionContext<DropData, unknown>): Promise<number | null> {
		if (context.record.data.queue === BANK_QUEUE) {
			const bank = bankOf(context.deps);
			const events = await windowEvents(context.deps, context.record.data);
			return bank === null || events === null ? null : bank.missing(events);
		}
		const target = targetOf(context.deps);
		const receipts = await expected(context.deps, context.record.data);
		if (target === null || receipts === null) return null;
		try {
			return (await target.missing(receipts.map((receipt) => receipt.receipt_id))).length;
		} catch {
			return null;
		}
	}

	return feature<DropData>({
		id: DROPS,
		read: "surface",
		create: creation({
			role: "surface",
			input: dropCreate,
			key: (input) => recordKey(input.queue, input.host, input.window),
			// A drop raises an alert, so only a service records one: the server, an operator or a runner.
			guard: ({ deps, actor }) => (actor.isServer || actor.isOperator || trustedRunner(deps.config, actor.surface) ? null : "drops are recorded by the service that dropped them"),
			data: ({ input }) => ({ ...input }),
		}),
		actions: {
			flush: action({
				from: ["counting"],
				to: "persisted",
				role: "server",
				input: NO_INPUT,
				guard: (context: ActionContext<DropData, unknown>) =>
					context.deps.now().getTime() >= Date.parse(context.record.data.window) + context.record.data.windowSeconds * 1000 ? null : "the window is still open",
				data: (context) => ({ ...context.record.data, count: context.record.data.count + (pending.get(context.record.key) ?? 0) }),
				effect: async (context) => {
					pending.delete(context.record.key);
				},
				event: "alert.derived.dropped",
			}),
			backfill: action({
				from: ["persisted"],
				to: "backfilling",
				role: "operator",
				input: NO_INPUT,
				guard: (context: ActionContext<DropData, unknown>) => {
					const { queue } = context.record.data;
					if (queue !== RECEIPT_QUEUE && queue !== BANK_QUEUE) return "no rebuild path exists for this queue";
					const target = queue === BANK_QUEUE ? bankOf(context.deps) : targetOf(context.deps);
					return target === null ? "the derived store is not configured" : null;
				},
				data: (context) => ({ ...context.record.data, backfill: { queue: context.record.data.queue, window: context.record.data.window, status: "running" } }),
				effect: async (context) => {
					// Both rebuilds replace by id, so a second one adds nothing; what still lacks, `settle` finds.
					if (context.moved.data.queue === BANK_QUEUE) {
						const bank = bankOf(context.deps);
						const events = await windowEvents(context.deps, context.moved.data);
						if (bank !== null && events !== null) await bank.replay(events);
						return;
					}
					const target = targetOf(context.deps);
					const receipts = await expected(context.deps, context.moved.data);
					if (target === null || receipts === null) return;
					// Only what the copy lacks is written, once per id, so a second rebuild adds no row.
					const byId = new Map(receipts.map((receipt) => [receipt.receipt_id, receipt]));
					for (const id of await target.missing([...byId.keys()])) {
						const receipt = byId.get(id);
						if (receipt !== undefined) await target.insert(receipt);
					}
				},
			}),
			settle: action({
				from: ["backfilling"],
				to: "settled",
				role: "operator",
				input: NO_INPUT,
				guard: async (context: ActionContext<DropData, unknown>) => {
					const missing = await lost(context);
					if (missing === null) return "the derived copy cannot be compared with the ledger";
					return missing === 0 ? null : `${missing} rows are still missing`;
				},
			}),
			fail: action({
				from: ["backfilling"],
				to: "persisted",
				role: "operator",
				input: NO_INPUT,
				guard: async (context: ActionContext<DropData, unknown>) => ((await lost(context)) === 0 ? "the derived copy matches" : null),
				data: (context) => ({ ...context.record.data, backfill: { queue: context.record.data.queue, window: context.record.data.window, status: "failed" } }),
			}),
		},
		sweep: {
			everySeconds: 30,
			run: async (context) => {
				const counts = context.deps.substrate.dataPlaneCounts();
				const now = context.deps.now().getTime();
				const window = new Date(Math.floor(now / (WINDOW_SECONDS * 1000)) * WINDOW_SECONDS * 1000).toISOString();
				for (const [queue, total] of [[RECEIPT_QUEUE, counts.toolReceipts?.dropped], [BANK_QUEUE, counts.bankTree?.dropped]] as const) {
					const before = seen.get(queue) ?? 0;
					if (total === undefined || total <= before) continue;
					const key = recordKey(queue, "server", window);
					const held = await context.features.get<DropData>(DROPS, key);
					if (held === null) {
						const created = await context.features.create(DROPS, { queue, host: "server", window, reason: "full", count: total - before, firstKey: `${queue}#${before + 1}`, lastKey: `${queue}#${total}` });
						// Not stored: the process counter still holds it, and the next sweep tries again.
						if (!created.ok) continue;
					} else if (held.state === "counting") {
						pending.set(key, (pending.get(key) ?? 0) + total - before);
					} else {
						continue;
					}
					seen.set(queue, total);
				}
				for (const record of await context.features.list(DROPS, { state: "counting", limit: 100 })) await context.features.act(DROPS, record.key, "flush");
				for (const record of await context.features.list(DROPS, { state: "backfilling", limit: 20 })) {
					if (!(await context.features.act(DROPS, record.key, "settle")).ok) await context.features.act(DROPS, record.key, "fail");
				}
			},
		},
	});
}
