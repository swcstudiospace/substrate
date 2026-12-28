/** CF-SUBSTRATE-08: one bounded queue for writes to derived planes. It holds references, never bodies. */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { within } from "../../../fabric/gather.ts";
import type { DerivedWriteItem } from "../../catalogue/substrate.ts";
import { action, creation, feature, query, walkRecords } from "../../engine/types.ts";
import type { FeatureApi, FeatureModule, FeatureRecord } from "../../engine/types.ts";
import { ident, noInput, sha256Hex } from "./shared.ts";

const ID = "CF-SUBSTRATE-08";
const SEND_TIMEOUT_MS = 10_000;
/** A claimed item whose worker stopped answering is queued again after this. */
const WORKER_LEASE_MS = 60_000;

interface ItemData extends DerivedWriteItem {
	readonly contentHash: string;
	readonly worker: string | null;
	readonly leaseExpiresAt: string | null;
}

/** Writes the referenced source to its target; throwing means the target did not accept it. */
export type DerivedSender = (sourceRef: string) => Promise<void>;

export interface DerivedQueueOptions {
	/** Queued items a target may hold, below the 500 a listing returns. */
	readonly bound?: number;
	readonly maxAttempts?: number;
	readonly senders?: Readonly<Record<string, DerivedSender>>;
}

export interface DerivedWrite {
	readonly target: string;
	readonly sourceRef: string;
	readonly contentHash: string;
}

/**
 * Queues a derived write without ever failing the authoritative request: callers may leave the promise unawaited.
 * False means the write was not queued.
 */
export async function enqueueDerivedWrite(features: FeatureApi, item: DerivedWrite): Promise<boolean> {
	try {
		return (await features.create(ID, item)).ok;
	} catch {
		return false;
	}
}

function itemsOf(features: FeatureApi, target: string, state: string): Promise<FeatureRecord<ItemData>[]> {
	return features.list<ItemData>(ID, { keyPrefix: `${target}|`, state, limit: 500 });
}

/**
 * Takes and sends queued items. Targets drain side by side, so one that is down holds back only its own items.
 * A worker sends only what its own `take` won.
 */
export async function drainDerivedWrites(features: FeatureApi, senders: Readonly<Record<string, DerivedSender>>, maxAttempts: number, batch = 50): Promise<void> {
	const worker = randomUUID();
	await Promise.all(
		Object.entries(senders).map(async ([target, send]) => {
			const queued = await features.list<ItemData>(ID, { keyPrefix: `${target}|`, state: "QUEUED", order: "oldest", limit: batch });
			for (const item of queued) {
				const taken = await features.act<ItemData>(ID, item.key, "take", { worker });
				if (!taken.ok || taken.replayed) continue;
				const attempt = taken.record.data.attempts;
				const sent = await within(() => send(taken.record.data.sourceRef), SEND_TIMEOUT_MS);
				if (sent.ok) {
					await features.act(ID, item.key, "deliver", { worker, attempt });
					continue;
				}
				await features.act(ID, item.key, attempt >= maxAttempts ? "exhaust" : "requeue", { worker, attempt });
				// The target is not accepting: leave the rest of its items for the next run.
				break;
			}
		}),
	);
}

const attemptInput = z.object({ worker: ident(64), attempt: z.number().int().min(1).max(1000) }).strict();

function holds(data: ItemData, input: { readonly worker: string; readonly attempt: number }): string | null {
	return data.worker === input.worker && data.attempts === input.attempt ? null : "another attempt holds the item";
}

export function derivedQueueModule(options: DerivedQueueOptions = {}): FeatureModule {
	const bound = Math.min(options.bound ?? 400, 499);
	const maxAttempts = options.maxAttempts ?? 5;
	const senders = options.senders ?? {};
	return feature<ItemData>({
		id: ID,
		create: creation({
			role: "server",
			input: z.object({ target: ident(64), sourceRef: ident(100), contentHash: sha256Hex }).strict(),
			key: (input) => `${input.target}|${input.sourceRef}|${input.contentHash}`,
			data: ({ input, deps }) => ({ ...input, enqueuedAt: deps.now().toISOString(), attempts: 0, worker: null, leaseExpiresAt: null }),
			effect: async ({ record, features }) => {
				if ((await itemsOf(features, record.data.target, "QUEUED")).length > bound) await features.act(ID, record.key, "drop");
			},
		}),
		actions: {
			take: action({
				from: ["QUEUED"],
				to: "SENDING",
				role: "server",
				input: z.object({ worker: ident(64) }).strict(),
				data: ({ record, input, deps }) => ({
					...record.data,
					worker: input.worker,
					attempts: record.data.attempts + 1,
					leaseExpiresAt: new Date(deps.now().getTime() + WORKER_LEASE_MS).toISOString(),
				}),
			}),
			deliver: action({
				from: ["SENDING"],
				to: "DELIVERED",
				role: "server",
				input: attemptInput,
				guard: ({ record, input }) => holds(record.data, input),
				data: ({ record }) => ({ ...record.data, leaseExpiresAt: null }),
			}),
			requeue: action({
				from: ["SENDING"],
				to: "QUEUED",
				role: "server",
				input: attemptInput,
				guard: ({ record, input }) => holds(record.data, input) ?? (record.data.attempts < maxAttempts ? null : "attempts are exhausted"),
				data: ({ record }) => ({ ...record.data, worker: null, leaseExpiresAt: null }),
			}),
			exhaust: action({
				from: ["SENDING"],
				to: "DROPPED",
				role: "server",
				input: attemptInput,
				event: "substrate.derived.dropped",
				guard: ({ record, input }) => holds(record.data, input) ?? (record.data.attempts >= maxAttempts ? null : "attempts remain"),
			}),
			drop: action({
				from: ["QUEUED"],
				to: "DROPPED",
				role: "server",
				input: noInput,
				event: "substrate.derived.dropped",
				guard: async ({ record, features }) => ((await itemsOf(features, record.data.target, "QUEUED")).length > bound ? null : "the queue is within its bound"),
			}),
		},
		queries: {
			losses: query({
				role: "operator",
				input: z.object({ target: ident(64) }).strict(),
				run: async ({ features, input }) => {
					const dropped = (await itemsOf(features, input.target, "DROPPED")).length;
					return { target: input.target, dropped, atLeast: dropped === 500 };
				},
			}),
		},
		sweep: {
			everySeconds: 5,
			run: async (context) => {
				const { features, deps } = context;
				for await (const item of walkRecords<ItemData>(context, ID, { state: "SENDING" })) {
					const { worker, attempts, leaseExpiresAt } = item.data;
					if (worker === null || leaseExpiresAt === null || Date.parse(leaseExpiresAt) > deps.now().getTime()) continue;
					await features.act(ID, item.key, attempts >= maxAttempts ? "exhaust" : "requeue", { worker, attempt: attempts });
				}
				await drainDerivedWrites(features, senders, maxAttempts);
			},
		},
	});
}
