/** CF-MEMORY-08 and 09: provenance for every bank document, and the durable ledger of which entry reached which bank. */
import { z } from "zod";
import { bankForSurface } from "../../../../planes/hindsight.ts";
import type { MemoryEntry, SubstrateEvent, Surface } from "../../../../types.ts";
import type { BankDeliveryRow, MemoryLineageRef } from "../../../catalogue/memory.ts";
import { action, creation, feature, walkLedger, type Actor, type FeatureDeps, type FeatureModule, type ServerContext } from "../../../engine/types.ts";
import { allRecords, secretRewrites, treeView } from "../common.ts";
import { BANK, entryCopies, entryDocumentId, entryItem, ID, indexOf, inForce, message, NO_INPUT, putDocument, readDocument, readEntry, textHash, type Plane } from "./shared.ts";

const LINEAGE = "CF-MEMORY-08";
const DELIVERY = "CF-MEMORY-09";
/** A source-less entry younger than this is a governed write in flight, not a legacy row. */
const FRESH_MS = 15 * 60_000;
const RETRY_WINDOW_MS = 24 * 60 * 60_000;
const MAX_BACKOFF_MS = 15 * 60_000;

type LineageData = MemoryLineageRef & { readonly bank: string };

const eventMatches = (event: SubstrateEvent, entry: MemoryEntry, hash: string): boolean =>
	event.id === entry.source_event ||
	event.payload["content_sha256"] === hash ||
	textHash(event.summary) === hash ||
	(typeof event.payload["text"] === "string" && textHash(event.payload["text"]) === hash);

async function findSource(deps: FeatureDeps, entry: MemoryEntry): Promise<string | null> {
	const hash = textHash(entry.text);
	for await (const event of walkLedger(deps, entry.repo ? { repo: entry.repo } : {})) {
		if (eventMatches(event, entry, hash)) return event.id;
	}
	return null;
}

/** Who may copy `entry` where: its writer or an operator, into a bank the write path puts it in. */
async function copyRefusal(plane: Plane, context: ServerContext, actor: Actor, entry: MemoryEntry, bank: string): Promise<string | null> {
	if (!actor.isServer && !actor.isOperator && entry.writer !== actor.surface) return "only the entry's writer or an operator copies it";
	const copy = entryCopies(plane, entry).find((candidate) => candidate.bank === bank);
	if (copy === undefined) return "that bank is not one the entry is written to";
	return copy.layer === "surface" || (await treeView(context))(entry) !== null ? null : "only what every surface may read goes into a tree bank";
}

/** The entry's document with every secret rule applied. */
async function itemFor(context: ServerContext, entry: MemoryEntry, documentId: string, extra?: Record<string, string>) {
	const rules = await secretRewrites(context);
	return entryItem({ ...entry, text: rules(entry.text) }, documentId, extra);
}

const isFresh = (deps: FeatureDeps, entry: MemoryEntry): boolean => !entry.source_event && deps.now().getTime() - Date.parse(entry.created) < FRESH_MS;

export function lineageModule(plane: Plane): FeatureModule {
	const push = async (context: ServerContext, key: string, data: LineageData): Promise<void> => {
		const entry = data.entryId === null ? null : await readEntry(context.deps, data.entryId);
		if (!inForce(entry) || data.sourceEvent === null) return;
		await indexOf(context.deps).attachSource(entry.id, data.sourceEvent);
		const put = await putDocument(plane, data.bank, await itemFor(context, entry, data.documentId, { source_event: data.sourceEvent }));
		if (put.ok) await context.features.act(LINEAGE, key, "deliver");
	};

	/** Mints the missing event of a fresh write, then resolves or quarantines. Throws when the ledger is down. */
	const settle = async (context: ServerContext, key: string, entryId: string): Promise<void> => {
		const entry = await readEntry(context.deps, entryId);
		if (entry === null) return;
		const fresh = isFresh(context.deps, entry);
		if (fresh && (await findSource(context.deps, entry)) === null) {
			const minted = await context.deps.substrate.emit({ surface: entry.writer as Surface, kind: "note", summary: `memory write ${entry.id}`, payload: { action: "memory.write", entry_id: entry.id, content_sha256: textHash(entry.text) } }, { writer: "server" });
			if (!minted.stored) return;
		}
		const resolved = await context.features.act(LINEAGE, key, "resolve");
		if (!resolved.ok && !fresh) await context.features.act(LINEAGE, key, "quarantine");
	};

	return feature<LineageData>({
		id: LINEAGE,
		create: creation<LineageData, { entryId: string; bank: string }>({
			role: "surface",
			input: z.object({ entryId: ID, bank: BANK }),
			key: (input) => `${input.entryId}:${input.bank}`,
			guard: async (context) => {
				const entry = await readEntry(context.deps, context.input.entryId);
				return inForce(entry) ? copyRefusal(plane, context, context.actor, entry, context.input.bank) : "the entry is not in force";
			},
			data: async ({ deps, input }) => {
				const entry = await readEntry(deps, input.entryId);
				if (entry === null) throw new Error("the entry disappeared");
				return { entryId: entry.id, bank: input.bank, documentId: entryDocumentId(plane, entry, input.bank), sourceEvent: null, system: "hindsight" };
			},
			effect: async (context) => settle(context, context.record.key, context.input.entryId),
		}),
		actions: {
			resolve: action<LineageData, object>({
				from: ["UNPROVENANCED"],
				to: "RESOLVED",
				role: "server",
				input: NO_INPUT,
				guard: async ({ deps, record }) => {
					const entry = await readEntry(deps, record.data.entryId ?? "");
					if (!inForce(entry)) return "the entry is not in force";
					return (await findSource(deps, entry)) === null ? "no ledger event matches the content" : null;
				},
				data: async ({ deps, record }) => {
					const entry = await readEntry(deps, record.data.entryId ?? "");
					return { ...record.data, sourceEvent: entry === null ? null : await findSource(deps, entry) };
				},
				effect: async (context) => push(context, context.record.key, context.moved.data),
				event: "memory.lineage.resolved",
			}),
			quarantine: action<LineageData, object>({
				from: ["UNPROVENANCED"],
				to: "QUARANTINED",
				role: "server",
				input: NO_INPUT,
				guard: async ({ deps, record }) => {
					const entry = await readEntry(deps, record.data.entryId ?? "");
					return entry !== null && (await findSource(deps, entry)) !== null ? "a ledger event matches the content" : null;
				},
				event: "memory.lineage.quarantined",
			}),
			name: action<LineageData, { eventId: string }>({
				from: ["QUARANTINED"],
				to: "RESOLVED",
				role: "operator",
				input: z.object({ eventId: ID }),
				guard: async ({ deps, input }) => {
					for await (const event of walkLedger(deps)) {
						if (event.id === input.eventId) return null;
					}
					return "the ledger does not hold that event";
				},
				data: ({ record, input }) => ({ ...record.data, sourceEvent: input.eventId }),
				effect: async (context) => push(context, context.record.key, context.moved.data),
				event: "memory.lineage.resolved",
			}),
			deliver: action<LineageData, object>({
				from: ["RESOLVED"],
				to: "DELIVERED",
				role: "server",
				input: NO_INPUT,
				guard: async ({ record }) => {
					const read = await readDocument(plane, { bank: record.data.bank, documentId: record.data.documentId });
					return read.ok && read.document?.metadata["source_event"] === record.data.sourceEvent ? null : "the bank does not hold the sourced document";
				},
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				const index = indexOf(context.deps);
				const prefix = plane.prefix();
				for (const entry of await index.memoryEntriesRecent(100)) {
					if (!entry.source_event) await context.features.create(LINEAGE, { entryId: entry.id, bank: bankForSurface({ bankPrefix: prefix }, entry.writer) });
				}
				for (const row of await allRecords<LineageData>(context, LINEAGE, { state: "UNPROVENANCED" })) {
					await settle(context, row.key, row.data.entryId ?? "");
				}
				for (const row of await allRecords<LineageData>(context, LINEAGE, { state: "RESOLVED" })) {
					await push(context, row.key, row.data);
				}
			},
		},
	});
}

interface DeliveryData extends Omit<BankDeliveryRow, "lastOutcome"> {
	readonly lastOutcome: BankDeliveryRow["lastOutcome"] | null;
	readonly contentHash: string;
	readonly retryUntil: string | null;
	readonly reason: string | null;
}

const DELIVERY_INPUT = z.object({ entryId: ID, bank: BANK, contentHash: z.string().regex(/^[0-9a-f]{64}$/) });
const FAILURE = z.object({ outcome: z.enum(["transient", "permanent", "gone"]), reason: z.string().max(300) });
type Failure = z.infer<typeof FAILURE>;

export function deliveryModule(plane: Plane): FeatureModule {
	/** Backoff only: a restart forgets it and replays every waiting row at once, which loses nothing. */
	const backoff = new Map<string, { tries: number; nextAt: number }>();
	const tries = (key: string): number => backoff.get(key)?.tries ?? 0;

	const attempt = async (context: ServerContext, key: string, data: DeliveryData, state: "PENDING" | "RETRYING"): Promise<void> => {
		const now = context.deps.now().getTime();
		if ((backoff.get(key)?.nextAt ?? 0) > now) return;
		const entry = await readEntry(context.deps, data.entryId);
		let failure: Failure;
		if (inForce(entry)) {
			const put = await putDocument(plane, data.bank, await itemFor(context, entry, data.documentId));
			if (put.ok) {
				const moved = await context.features.act(DELIVERY, key, state === "PENDING" ? "deliver" : "replayed");
				if (moved.ok) backoff.delete(key);
				return;
			}
			failure = { outcome: put.transient ? "transient" : "permanent", reason: put.reason };
		} else failure = { outcome: "gone", reason: "the entry is no longer in force" };
		const count = tries(key) + 1;
		backoff.set(key, { tries: count, nextAt: now + Math.min(MAX_BACKOFF_MS, 1000 * 2 ** count) });
		if (state === "PENDING") await context.features.act(DELIVERY, key, "retry", failure);
		if (failure.outcome !== "transient" || (state === "RETRYING" && data.retryUntil !== null && now >= Date.parse(data.retryUntil))) await context.features.act(DELIVERY, key, "exhaust");
	};

	const present = async (data: DeliveryData): Promise<boolean> => {
		const read = await readDocument(plane, data);
		return read.ok && read.document !== null;
	};
	const delivered = (from: "PENDING" | "RETRYING") =>
		action<DeliveryData, object>({
			from: [from],
			to: "DELIVERED",
			role: "server",
			input: NO_INPUT,
			guard: async ({ deps, record }) => {
				if (!inForce(await readEntry(deps, record.data.entryId))) return "the entry is no longer in force";
				return (await present(record.data)) ? null : "Hindsight has not accepted the document";
			},
			data: ({ record }) => ({ ...record.data, attempts: record.data.attempts + tries(record.key) + 1, lastOutcome: "delivered", reason: null }),
			event: "memory.retain.delivered",
		});

	return feature<DeliveryData>({
		id: DELIVERY,
		create: creation<DeliveryData, z.infer<typeof DELIVERY_INPUT>>({
			role: "surface",
			input: DELIVERY_INPUT,
			key: (input) => `${input.entryId}:${input.bank}:${input.contentHash}`,
			guard: async (context) => {
				const entry = await readEntry(context.deps, context.input.entryId);
				if (!inForce(entry)) return "the entry is not in force";
				const refused = await copyRefusal(plane, context, context.actor, entry, context.input.bank);
				return refused ?? (textHash(entry.text) === context.input.contentHash ? null : "contentHash is not the entry's content");
			},
			data: async ({ deps, input }) => {
				const entry = await readEntry(deps, input.entryId);
				if (entry === null) throw new Error("the entry disappeared");
				return { ...input, documentId: entryDocumentId(plane, entry, input.bank), attempts: 0, lastOutcome: null, retryUntil: null, reason: null };
			},
			effect: async (context) => attempt(context, context.record.key, context.record.data, "PENDING"),
		}),
		actions: {
			deliver: delivered("PENDING"),
			replayed: delivered("RETRYING"),
			retry: action<DeliveryData, Failure>({
				from: ["PENDING"],
				to: "RETRYING",
				role: "server",
				input: FAILURE,
				guard: async ({ record }) => ((await present(record.data)) ? "the document is already delivered" : null),
				data: ({ deps, record, input }) => ({ ...record.data, attempts: record.data.attempts + 1, lastOutcome: input.outcome, reason: input.reason, retryUntil: new Date(deps.now().getTime() + RETRY_WINDOW_MS).toISOString() }),
			}),
			exhaust: action<DeliveryData, object>({
				from: ["RETRYING"],
				to: "DEAD",
				role: "server",
				input: NO_INPUT,
				guard: async ({ deps, record }) => {
					const { lastOutcome, retryUntil, entryId } = record.data;
					if (lastOutcome === "permanent" || lastOutcome === "gone") return null;
					if (retryUntil !== null && deps.now().toISOString() >= retryUntil) return null;
					return inForce(await readEntry(deps, entryId)) ? "attempts are not exhausted" : null;
				},
				data: ({ record }) => ({ ...record.data, attempts: record.data.attempts + tries(record.key) }),
				event: "memory.retain.dead",
			}),
			requeue: action<DeliveryData, object>({
				from: ["DEAD"],
				to: "PENDING",
				role: "operator",
				input: NO_INPUT,
				guard: async ({ deps, record }) => (inForce(await readEntry(deps, record.data.entryId)) ? null : "the entry is no longer in force"),
				data: ({ record }) => ({ ...record.data, attempts: 0, lastOutcome: null, retryUntil: null, reason: null }),
				effect: async (context) => {
					backoff.delete(context.record.key);
					await attempt(context, context.record.key, context.moved.data, "PENDING");
				},
			}),
		},
		sweep: {
			everySeconds: 30,
			run: async (context) => {
				for (const state of ["PENDING", "RETRYING"] as const) {
					for (const row of await allRecords<DeliveryData>(context, DELIVERY, { state })) {
						try {
							await attempt(context, row.key, row.data, state);
						} catch (cause) {
							process.stderr.write(`[substrate] memory delivery ${row.key}: ${message(cause)}\n`);
						}
					}
				}
			},
		},
	});
}
