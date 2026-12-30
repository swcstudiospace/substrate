/** CF-MEMORY-26: what a bank held at a past instant, cut from the delivery receipts, under today's reader rights. */
import { z } from "zod";
import { parseBankName } from "../../../../memory-banks.ts";
import type { LoggedReceipt } from "../../../../memory-receipts-store.ts";
import type { BankSnapshotCut } from "../../../catalogue/memory.ts";
import { action, creation, feature, type Actor, type FeatureDeps } from "../../../engine/types.ts";
import { isForgotten, NO_INDEX, requireIndex, shortHash, tokens, type LatePorts } from "./shared.ts";

const ID = "CF-MEMORY-26";

interface Item {
	readonly entryId: string;
	readonly text: string;
	/** `superseded-since`: in force at the instant, replaced after it. */
	readonly label: "in-force" | "superseded-since";
}

type CutData = BankSnapshotCut & { readonly items: readonly Item[] };

export function asofModule(ports: LatePorts) {
	async function mayRead(deps: FeatureDeps, actor: Actor, bank: string): Promise<string | null> {
		if (actor.isOperator || actor.isServer) return null;
		const parsed = parseBankName(bank, ports.prefix());
		if ("problem" in parsed) return parsed.problem;
		if (parsed.surface === actor.surface) return null;
		const [row] = await requireIndex(deps).readMemoryBanks([bank]);
		return row?.readers.includes(actor.surface) === true || row?.readers.includes("*") === true ? null : "the caller may not read this bank now";
	}

	/** The bank's deliveries up to the instant, or why history does not cover it. */
	async function history(deps: FeatureDeps, cut: BankSnapshotCut): Promise<LoggedReceipt[] | string> {
		try {
			const receipts = (await requireIndex(deps).memoryReceiptStore().list()).filter((receipt) => receipt.bank === cut.bank && Date.parse(receipt.recorded_at) <= Date.parse(cut.asOf));
			return receipts.length > 0 ? receipts : "no delivery is recorded at or before the instant";
		} catch {
			return "the delivery history cannot be read";
		}
	}

	return feature<CutData>({
		id: ID,
		create: creation({
			role: "surface",
			input: z.object({ bank: z.string().min(1).max(63), asOf: z.iso.datetime() }),
			key: (input, actor) => `${shortHash(`${input.bank}|${input.asOf}`)}|${actor.surface}`,
			guard: ({ input, actor, deps }) => (deps.substrate.index === null ? NO_INDEX : mayRead(deps, actor, input.bank)),
			data: ({ input }) => ({ ...input, documentIds: [], items: [] }),
			effect: async (context) => {
				if (!(await context.features.act(ID, context.record.key, "cut")).ok) await context.features.act(ID, context.record.key, "unavailable");
			},
		}),
		actions: {
			cut: action<CutData, unknown>({
				from: ["REQUESTED"],
				to: "CUT",
				role: "server",
				input: z.unknown(),
				guard: async ({ record, deps }) => {
					const found = await history(deps, record.data);
					return typeof found === "string" ? found : null;
				},
				data: async ({ record, deps }) => {
					const found = await history(deps, record.data);
					const ids = typeof found === "string" ? [] : found.flatMap((receipt) => (receipt.entry_id === null ? [] : [receipt.entry_id]));
					return { ...record.data, documentIds: [...new Set(ids)].slice(-500) };
				},
			}),
			unavailable: action<CutData, unknown>({
				from: ["REQUESTED"],
				to: "UNAVAILABLE",
				role: "server",
				input: z.unknown(),
				guard: async ({ record, deps }) => (typeof (await history(deps, record.data)) === "string" ? null : "history covers the instant"),
			}),
			answer: action<CutData, { query: string }>({
				from: ["CUT"],
				to: "ANSWERED",
				role: "owner",
				input: z.object({ query: z.string().max(500) }),
				guard: ({ record, actor, deps }) => (deps.substrate.index === null ? NO_INDEX : mayRead(deps, actor, record.data.bank)),
				data: async ({ record, input, actor, deps }) => {
					const index = requireIndex(deps);
					const wanted = tokens(input.query);
					const items: Item[] = [];
					for (const id of record.data.documentIds) {
						const entry = await index.readEntry(id);
						// Forgotten content is gone from every past too.
						if (entry === null || isForgotten(entry)) continue;
						if (entry.scope.startsWith("agent:") && entry.scope !== `agent:${actor.surface}`) continue;
						if (wanted.size > 0 && ![...tokens(entry.text)].some((word) => wanted.has(word))) continue;
						if (entry.superseded_by === undefined) items.push({ entryId: id, text: entry.text, label: "in-force" });
						else {
							const at = await index.successorCreated(id);
							if (at !== null && Date.parse(at) > Date.parse(record.data.asOf)) items.push({ entryId: id, text: entry.text, label: "superseded-since" });
						}
						if (items.length >= 20) break;
					}
					return { ...record.data, items };
				},
				event: "memory.recall.asof",
			}),
		},
	});
}
