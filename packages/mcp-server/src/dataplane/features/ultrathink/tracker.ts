/** CF-ULTRATHINK-09 tracker write sagas and CF-ULTRATHINK-16 plan record erasure. */
import { z } from "zod";
import type { SubstrateEvent, Surface } from "../../../types.ts";
import { action, creation, feature, query, WALK_MAX, walkLedger, walkRecords, writerOf, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import {
	allRecords, digest, facts, loadGraph, ownerFacts, ownerRefusal, payloadString, planIdSchema, recordKey, repoRefusal, repoSchema,
	shortDigest, tokenSchema,
} from "./shared.ts";

const SAGA = "CF-ULTRATHINK-09";
const ERASURE = "CF-ULTRATHINK-16";

export interface SagaData {
	readonly planSessionId: string;
	/** The stable key the tracker row carries: a retry finds the row by it before creating one. */
	readonly target: { readonly system: "linear" | "notion" | "plane"; readonly nodeKey: string };
	readonly title: string;
	readonly worker?: Surface;
	readonly claimedAt?: string;
	readonly failedAt?: string;
	readonly externalId?: string;
}

const write = z.object({
	planSessionId: planIdSchema,
	system: z.enum(["linear", "notion", "plane"]),
	nodeKey: tokenSchema,
	title: z.string().min(1).max(500),
	repo: repoSchema,
});

/** The session owner's tracker credential only: the owner's surface, never a delegate or another workspace. */
async function credentialRefusal(context: ServerContext & { actor: { surface: Surface; isServer: boolean; isOperator: boolean } }, planSessionId: string): Promise<string | null> {
	if (context.actor.isServer) return null;
	const graph = await loadGraph(context.deps, planSessionId);
	return graph?.surface === context.actor.surface ? null : "only the session owner's tracker credential writes these rows";
}

/** The owner's reports about one saga, newest first. */
async function sagaReports(context: ServerContext, key: string, data: SagaData, name: string): Promise<SubstrateEvent[]> {
	return (await ownerFacts(context.deps, data.planSessionId, name)).filter((event) => event.payload["saga"] === key);
}

/** The external row, from a write result or from a lookup by stable key that adopted it. */
async function externalRow(context: ServerContext, key: string, data: SagaData): Promise<string | null> {
	for (const name of ["ultrathink.tracker.result", "ultrathink.tracker.lookup"]) {
		for (const event of await sagaReports(context, key, data, name)) {
			const id = payloadString(event, "externalId");
			if (id !== null) return id;
		}
	}
	return null;
}

export const trackerModule = feature<SagaData>({
	id: SAGA,
	create: creation<SagaData, z.infer<typeof write>>({
		role: "surface",
		input: write,
		key: (input) => recordKey(input.planSessionId, input.system, input.nodeKey),
		repo: (input) => input.repo,
		guard: async (context) => (await credentialRefusal(context, context.input.planSessionId)) ?? repoRefusal(context.deps, context.input.planSessionId, context.input.repo),
		data: ({ input }) => ({ planSessionId: input.planSessionId, target: { system: input.system, nodeKey: input.nodeKey }, title: input.title }),
	}),
	actions: {
		claim: action<SagaData, unknown>({
			from: ["intended"],
			to: "writing",
			role: "surface",
			input: z.unknown(),
			guard: (context) => credentialRefusal(context, context.record.data.planSessionId),
			data: ({ record, actor, deps }) => ({ ...record.data, worker: actor.surface, claimedAt: deps.now().toISOString() }),
		}),
		reconcile: action<SagaData, unknown>({
			from: ["writing"],
			to: "reconciled",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => ((await externalRow(context, context.record.key, context.record.data)) === null ? "the target has not returned an external id" : null),
			data: async (context) => {
				const externalId = await externalRow(context, context.record.key, context.record.data);
				return externalId === null ? context.record.data : { ...context.record.data, externalId };
			},
			event: "ultrathink.tracker.reconciled",
		}),
		fail: action<SagaData, unknown>({
			from: ["writing"],
			to: "partial",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { key, data } = context.record;
				if ((await externalRow(context, key, data)) !== null) return "the row exists: reconcile adopts it";
				const reports = await sagaReports(context, key, data, "ultrathink.tracker.result");
				return reports.some((event) => payloadString(event, "error") !== null && event.ts >= (data.claimedAt ?? "")) ? null : "no failure of this write has been reported";
			},
			data: ({ record, deps }) => ({ ...record.data, failedAt: deps.now().toISOString() }),
			event: "ultrathink.tracker.partial",
		}),
		retry: action<SagaData, unknown>({
			from: ["partial"],
			to: "writing",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { key, data } = context.record;
				if ((await externalRow(context, key, data)) === null) {
					const lookup = (await sagaReports(context, key, data, "ultrathink.tracker.lookup")).find((event) => event.ts >= (data.failedAt ?? ""));
					if (lookup?.payload["found"] !== false) return "look the row up by its stable key first; an existing row is adopted, not written again";
				}
				return credentialRefusal(context, data.planSessionId);
			},
			// A row found by its stable key is adopted: the write is not made again.
			data: async (context) => {
				const { record, actor, deps } = context;
				const externalId = await externalRow(context, record.key, record.data);
				return { ...record.data, worker: actor.surface, claimedAt: deps.now().toISOString(), ...(externalId === null ? {} : { externalId }) };
			},
			effect: async (context) => {
				if (context.moved.data.externalId !== undefined) await context.features.act(SAGA, context.moved.key, "reconcile");
			},
		}),
		compensate: action<SagaData, unknown>({
			from: ["partial"],
			to: "compensated",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const { key, data } = context.record;
				const refusal = await credentialRefusal(context, data.planSessionId);
				if (refusal !== null) return refusal;
				const row = await externalRow(context, key, data);
				if (row === null) return null;
				const closed = await sagaReports(context, key, data, "ultrathink.tracker.closed");
				return closed.some((event) => event.payload["externalId"] === row) ? null : "the created row has not been closed";
			},
		}),
	},
	queries: {
		/** The outbox: only unfinished writes, so a restarted worker repeats none. */
		pending: query<{ planSessionId: string }>({
			role: "surface",
			input: z.object({ planSessionId: planIdSchema }),
			run: async (context) => {
				const records = await allRecords<SagaData>(context, SAGA, { state: ["intended", "writing", "partial"], keyPrefix: `${context.input.planSessionId}|` });
				return {
					writes: records.map(({ key, state, data }) => ({ key, state, ...data.target, title: data.title, ...(data.externalId === undefined ? {} : { externalId: data.externalId }) })),
				};
			},
		}),
	},
	observe: {
		wants: (event) => typeof event.payload["saga"] === "string",
		handle: async (event, context) => {
			const key = payloadString(event, "saga");
			if (key === null) return;
			const record = await context.features.get<SagaData>(SAGA, key);
			// A row that turns up after the write was marked failed is adopted.
			if (record?.state === "partial") {
				if ((await externalRow(context, key, record.data)) !== null) await context.features.act(SAGA, key, "retry");
			} else if (!(await context.features.act(SAGA, key, "reconcile")).ok) await context.features.act(SAGA, key, "fail");
		},
	},
});

export const ERASURE_SURFACES = ["memory", "tracker", "local", "ledger"] as const;
export type ErasureSurface = (typeof ERASURE_SURFACES)[number];

export interface ErasureData {
	readonly planSessionId: string;
	readonly requestedBy: Surface;
	readonly surfaces: readonly ErasureSurface[];
	readonly memoryEntryIds: readonly string[];
	readonly approvedBy?: Surface;
	readonly secondApprover?: Surface;
	readonly tombstone?: string;
	readonly blocked?: { readonly surface: ErasureSurface; readonly why: string };
}

const erasure = z
	.object({
		planSessionId: planIdSchema,
		surfaces: z.array(z.enum(ERASURE_SURFACES)).min(1).max(4),
		memoryEntryIds: z.array(tokenSchema).max(200).default([]),
		repo: repoSchema,
	})
	.refine((value) => !value.surfaces.includes("memory") || value.memoryEntryIds.length > 0, { path: ["memoryEntryIds"], message: "erasing memory needs the entry ids" });

const CONFIRMED = "ultrathink.erasure.surface_confirmed";

/**
 * Surfaces already confirmed, so a resumed job does not repeat them: the server's own word for what it erased or
 * checked, the owner's host for its own records and trackers.
 */
async function confirmed(context: ServerContext, key: string, data: ErasureData): Promise<Set<string>> {
	const owner = (await loadGraph(context.deps, data.planSessionId))?.surface;
	const done = new Set<string>();
	for (const event of await facts(context.deps, data.planSessionId, CONFIRMED)) {
		const surface = payloadString(event, "surface");
		if (surface === null || event.payload["erasure"] !== key) continue;
		const writer = writerOf(event);
		if (surface === "local" || surface === "tracker" ? writer !== null && writer === owner : writer === "server") done.add(surface);
	}
	return done;
}

/** The ledger is append-only: it needs no erasure only while the plan's events hold digests, never content. */
async function ledgerHoldsContent(context: ServerContext, planSessionId: string): Promise<boolean> {
	let checked = 0;
	for await (const event of walkLedger(context.deps, { graph_id: planSessionId })) {
		if (event.kind === "prompt" || ["prompt", "content", "text"].some((field) => typeof event.payload[field] === "string")) return true;
		checked += 1;
	}
	// A walk that hit its bound leaves older events unchecked.
	return checked >= WALK_MAX;
}

/** Erases the surfaces the server can, recording each on the ledger once. Returns what blocks the rest, if anything. */
async function eraseServerSurfaces(context: ServerContext, key: string, data: ErasureData): Promise<{ surface: ErasureSurface; why: string } | null> {
	const done = await confirmed(context, key, data);
	const confirm = async (surface: ErasureSurface): Promise<void> => {
		await context.deps.substrate.emit(
			{
				surface: "substrate",
				kind: "note",
				graph_id: data.planSessionId,
				summary: `erasure: ${surface} confirmed`,
				action: CONFIRMED,
				payload: { action: CONFIRMED, erasure: key, surface },
			},
			{ writer: "server" },
		);
	};
	if (data.surfaces.includes("memory") && !done.has("memory")) {
		try {
			const report = await context.deps.substrate.memoryForget({ reason: "operator", entry_ids: [...data.memoryEntryIds], actor: "human" }, { surface: "substrate" });
			if (report.counts.missing > 0) return { surface: "memory", why: `${report.counts.missing} memory entries were not found, so nothing proves they are gone` };
			if (report.plane_pending > 0) return { surface: "memory", why: `${report.plane_pending} document(s) could not be deleted yet` };
			await confirm("memory");
		} catch {
			return { surface: "memory", why: "the memory store is unreachable" };
		}
	}
	if (data.surfaces.includes("ledger") && !done.has("ledger")) {
		if (await ledgerHoldsContent(context, data.planSessionId)) return { surface: "ledger", why: "the ledger is append-only and holds content" };
		await confirm("ledger");
	}
	const unreachable = (await ownerFacts(context.deps, data.planSessionId, "ultrathink.erasure.surface_unreachable")).find((event) => {
		const surface = payloadString(event, "surface");
		return event.payload["erasure"] === key && surface !== null && !done.has(surface);
	});
	if (unreachable !== undefined) {
		const surface = data.surfaces.find((candidate) => candidate === unreachable.payload["surface"]);
		if (surface !== undefined) return { surface, why: `${surface} was reported unreachable` };
	}
	return null;
}

/** Erases what the server can, then completes the record or blocks it on what stands in the way. */
async function settleErasure(context: ServerContext, record: FeatureRecord<ErasureData>): Promise<void> {
	const blocked = await eraseServerSurfaces(context, record.key, record.data);
	await context.features.act(ERASURE, record.key, blocked === null ? "complete" : "block", blocked ?? {});
}

export const erasureModule = feature<ErasureData>({
	id: ERASURE,
	create: creation<ErasureData, z.infer<typeof erasure>>({
		role: "surface",
		input: erasure,
		key: (input) => recordKey(input.planSessionId, shortDigest([[...input.surfaces].sort(), [...input.memoryEntryIds].sort()])),
		repo: (input) => input.repo,
		guard: async ({ deps, input }) => repoRefusal(deps, input.planSessionId, input.repo),
		data: ({ input, actor }) => ({
			planSessionId: input.planSessionId,
			requestedBy: actor.surface,
			surfaces: [...new Set(input.surfaces)],
			memoryEntryIds: input.memoryEntryIds,
		}),
	}),
	actions: {
		approve: action<ErasureData, unknown>({
			from: ["requested"],
			to: "approved",
			role: "surface",
			input: z.unknown(),
			guard: async ({ record, actor, deps }) => {
				const graph = await loadGraph(deps, record.data.planSessionId);
				return graph?.surface === actor.surface ? null : "only the data owner confirms an erasure";
			},
			data: ({ record, actor }) => ({ ...record.data, approvedBy: actor.surface }),
			event: "ultrathink.erasure.approved",
		}),
		// The second approval: an operator other than the one who confirmed, as the authenticated caller.
		start: action<ErasureData, unknown>({
			from: ["approved"],
			to: "erasing",
			role: "surface",
			input: z.unknown(),
			guard: ({ record, actor }) => {
				if (!actor.isOperator) return "an erasure starts on the second approval of an operator";
				return actor.surface === record.data.approvedBy ? "the second approval must come from an operator other than the one who confirmed" : null;
			},
			data: ({ record, actor }) => ({ ...record.data, secondApprover: actor.surface }),
			effect: async (context) => settleErasure(context, context.moved),
		}),
		complete: action<ErasureData, unknown>({
			from: ["erasing"],
			to: "erased",
			role: "server",
			input: z.unknown(),
			guard: async (context) => {
				const done = await confirmed(context, context.record.key, context.record.data);
				const missing = context.record.data.surfaces.filter((surface) => !done.has(surface));
				return missing.length === 0 ? null : `awaiting confirmation from ${missing.join(", ")}`;
			},
			data: ({ record, deps }) => ({ ...record.data, tombstone: digest([record.key, deps.now().toISOString()]) }),
			event: "ultrathink.erasure.completed",
		}),
		block: action<ErasureData, { surface: ErasureSurface; why: string }>({
			from: ["erasing"],
			to: "blocked",
			role: "server",
			input: z.object({ surface: z.enum(ERASURE_SURFACES), why: z.string().max(200) }),
			data: ({ record, input }) => ({ ...record.data, blocked: input }),
		}),
		unblock: action<ErasureData, unknown>({
			from: ["blocked"],
			to: "erasing",
			role: "surface",
			input: z.unknown(),
			guard: async (context) => {
				const refusal = await ownerRefusal(context, context.record.data.planSessionId);
				if (refusal !== null) return refusal;
				const blocked = await eraseServerSurfaces(context, context.record.key, context.record.data);
				return blocked === null ? null : `still blocked: ${blocked.why}`;
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			for await (const record of walkRecords<ErasureData>(context, ERASURE, { state: ["erasing", "blocked"] })) {
				if (record.state === "blocked") await context.features.act(ERASURE, record.key, "unblock");
				else await settleErasure(context, record);
			}
		},
	},
});
