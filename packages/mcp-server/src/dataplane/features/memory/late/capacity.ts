/** CF-MEMORY-21: a soft limit per bank, compacted by dropping copies a current summary already covers. */
import { z } from "zod";
import { parseBankName } from "../../../../memory-banks.ts";
import { deleteDocument, getDocument, listBanks, type HindsightConfig } from "../../../../planes/hindsight.ts";
import { MEMORY_KINDS } from "../../../../types.ts";
import type { BankCapacity } from "../../../catalogue/memory.ts";
import { action, creation, feature, type FeatureApi, query, type ServerContext } from "../../../engine/types.ts";
import { allRecords } from "../common.ts";
import { treeDocumentId, type LatePorts } from "./shared.ts";

const ID = "CF-MEMORY-21";
/** CF-MEMORY-14 holds summaries; a FRESH one still covers its members. */
const SUMMARIES = "CF-MEMORY-14";
const KEPT_KINDS: ReadonlySet<string> = new Set(["decision", "warning"]);
const MAX_REMOVALS = 200;

interface CapacityData extends BankCapacity {
	readonly runId: string;
	readonly removed: number;
}

interface Summary {
	readonly areaBank: string;
	readonly documentId: string;
	readonly memberEntryIds: readonly string[];
}

export interface BankAdmission {
	/** Whether a new item of `kind` may be retained: a saturated bank sheds everything but governed memory, and counts it. */
	admit(features: FeatureApi, bank: string, kind: string): Promise<{ deliver: boolean; shed: number }>;
}

export function bankAdmission(): BankAdmission {
	/** Receipts refused since boot, per saturated bank. */
	const shed = new Map<string, number>();
	return {
		async admit(features, bank, kind) {
			const saturated = (await features.list<CapacityData>(ID, { state: "SATURATED", keyPrefix: `${bank}|`, limit: 1 })).length > 0;
			const deliver = !saturated || (MEMORY_KINDS as readonly string[]).includes(kind);
			if (!deliver) shed.set(bank, (shed.get(bank) ?? 0) + 1);
			return { deliver, shed: shed.get(bank) ?? 0 };
		},
	};
}

export function capacityModule(ports: LatePorts, admission: BankAdmission = bankAdmission()) {

	function hindsightOrThrow(): HindsightConfig {
		const config = ports.hindsight();
		if (config === null) throw new Error("Hindsight is not configured");
		return config;
	}

	async function documents(bank: string): Promise<number> {
		const listed = await listBanks(hindsightOrThrow(), ports.fetchImpl);
		if (!listed.ok) throw new Error(listed.error.message);
		const count = listed.value.banks.find((entry) => entry.bank_id === bank)?.fact_count;
		if (count === null || count === undefined) throw new Error(`Hindsight reports no document count for ${bank}`);
		return count;
	}

	/** Copies in `bank` a fresh summary covers, never a decision or warning entry, never the summary itself. */
	async function droppable(context: ServerContext, bank: string): Promise<string[]> {
		const config = hindsightOrThrow();
		const found: string[] = [];
		for (const summary of await allRecords<Summary>(context, SUMMARIES, { state: "FRESH" })) {
			for (const member of summary.data.memberEntryIds) {
				if (found.length >= MAX_REMOVALS) return found;
				const entry = (await context.deps.substrate.index?.readEntry(member)) ?? null;
				if (entry !== null && KEPT_KINDS.has(entry.kind)) continue;
				const id = entry === null ? `ct2_${member}` : treeDocumentId(entry);
				if (id === summary.data.documentId || found.includes(id)) continue;
				const document = await getDocument(config, bank, id, ports.fetchImpl);
				if (!document.ok) throw new Error(document.error.message);
				if (document.value !== null) found.push(id);
			}
		}
		return found;
	}

	const count = async (context: ServerContext & { readonly record: { readonly data: CapacityData } }) => documents(context.record.data.bank);

	return feature<CapacityData>({
		id: ID,
		create: creation({
			role: "operator",
			input: z.object({ bank: z.string().min(1).max(63), runId: z.string().min(1).max(64), softLimit: z.number().int().min(1).max(10_000_000) }),
			key: (input) => `${input.bank}|${input.runId}`,
			guard: ({ input }) => {
				const parsed = parseBankName(input.bank, ports.prefix());
				return "problem" in parsed ? parsed.problem : null;
			},
			data: async ({ input }) => ({ ...input, documents: await documents(input.bank), compactable: 0, removed: 0 }),
			effect: async (context) => {
				await context.features.act(ID, context.record.key, "pressure");
			},
		}),
		actions: {
			pressure: action<CapacityData, unknown>({
				from: ["NORMAL"],
				to: "PRESSURED",
				role: "operator",
				input: z.unknown(),
				guard: async (context) => ((await count(context)) > context.record.data.softLimit ? null : "the bank is within its limit"),
				data: async (context) => ({ ...context.record.data, documents: await count(context) }),
				event: "memory.bank.pressure",
			}),
			compact: action<CapacityData, unknown>({
				from: ["PRESSURED"],
				to: "COMPACTING",
				role: "operator",
				input: z.unknown(),
				guard: async (context) => ((await droppable(context, context.record.data.bank)).length > 0 ? null : "no consolidated member can be dropped"),
				data: async (context) => ({ ...context.record.data, compactable: (await droppable(context, context.record.data.bank)).length }),
				effect: async (context) => {
					const config = hindsightOrThrow();
					const bank = context.moved.data.bank;
					for (const id of await droppable(context, bank)) {
						const deleted = await deleteDocument(config, bank, id, ports.fetchImpl);
						if (!deleted.ok) throw new Error(deleted.error.message);
					}
					if (!(await context.features.act(ID, context.record.key, "settle")).ok) await context.features.act(ID, context.record.key, "saturate");
				},
			}),
			settle: action<CapacityData, unknown>({
				from: ["COMPACTING"],
				to: "NORMAL",
				role: "server",
				input: z.unknown(),
				guard: async (context) => ((await count(context)) <= context.record.data.softLimit ? null : "the bank is still over its limit"),
				data: async (context) => {
					const now = await count(context);
					return { ...context.record.data, removed: context.record.data.documents - now, documents: now, compactable: 0 };
				},
				event: "memory.bank.compacted",
			}),
			saturate: action<CapacityData, unknown>({
				from: ["COMPACTING"],
				to: "SATURATED",
				role: "server",
				input: z.unknown(),
				guard: async (context) => {
					if ((await count(context)) <= context.record.data.softLimit) return "the bank is within its limit";
					return (await droppable(context, context.record.data.bank)).length === 0 ? null : "members can still be dropped";
				},
				data: async (context) => ({ ...context.record.data, documents: await count(context), compactable: 0 }),
			}),
			raise: action<CapacityData, { softLimit: number }>({
				from: ["SATURATED"],
				to: "PRESSURED",
				role: "operator",
				input: z.object({ softLimit: z.number().int().min(1).max(10_000_000) }),
				guard: ({ record, input }) => (input.softLimit > record.data.softLimit ? null : "the limit is not raised"),
				data: ({ record, input }) => ({ ...record.data, softLimit: input.softLimit }),
			}),
		},
		queries: {
			admit: query({
				role: "surface",
				input: z.object({ bank: z.string().max(63), kind: z.string().max(32) }),
				run: ({ input, features }) => admission.admit(features, input.bank, input.kind),
			}),
		},
	});
}
