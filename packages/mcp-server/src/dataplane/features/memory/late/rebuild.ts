/** CF-MEMORY-25: a ct2 bank restored from the governed index, proven complete or reported short. */
import { z } from "zod";
import { ensureBank, getDocument, recallBank, retainMemories, type HindsightConfig } from "../../../../planes/hindsight.ts";
import type { MemoryEntry } from "../../../../types.ts";
import type { BankRebuildReport } from "../../../catalogue/memory.ts";
import { routeMemory } from "../../../bank-router.ts";
import { BANK_TREE, bankLineage, treeBankName } from "../../../bank-tree.ts";
import { action, creation, feature, query, type ActionContext, type ServerContext } from "../../../engine/types.ts";
import { allRecords, treeView } from "../common.ts";
import { liveEntries, NO_INDEX, requireIndex, treeDocumentId, type LatePorts } from "./shared.ts";

const ID = "CF-MEMORY-25";
const KEYS = BANK_TREE.map((node) => node.key);

interface RebuildData extends BankRebuildReport {
	readonly rebuildId: string;
}

export function rebuildModule(ports: LatePorts) {
	const hindsight = (): HindsightConfig => {
		const config = ports.hindsight();
		if (config === null) throw new Error("Hindsight is not configured");
		return config;
	};
	const bankName = (bank: string): string => treeBankName(ports.prefix(), bank as (typeof KEYS)[number]);
	/** An entry past its lifetime, or with no words left, cannot be reconstructed. */
	const lost = (entry: MemoryEntry): boolean => entry.expired === true || entry.text.trim() === "";

	/** Of `entries`, those the tree bank holds, as it may hold them. */
	async function held(context: ServerContext, entries: readonly MemoryEntry[], bank: string): Promise<MemoryEntry[]> {
		const view = await treeView(context);
		return entries.flatMap((entry) => ((bankLineage(routeMemory(entry)) as string[]).includes(bank) ? (view(entry) ?? []) : []));
	}
	const expected = async (context: ServerContext, bank: string): Promise<MemoryEntry[]> => held(context, await liveEntries(requireIndex(context.deps)), bank);

	async function report(context: ServerContext, data: RebuildData): Promise<RebuildData> {
		const config = hindsight();
		const entries = await expected(context, data.bank);
		const missing: string[] = [];
		for (const entry of entries) {
			if (lost(entry)) {
				missing.push(entry.id);
				continue;
			}
			const found = await getDocument(config, bankName(data.bank), treeDocumentId(entry), ports.fetchImpl);
			if (!found.ok) throw new Error(found.error.message);
			if (found.value === null) missing.push(entry.id);
		}
		return { ...data, expected: entries.length, restored: entries.length - missing.length, missingEntryIds: missing.slice(0, 500) };
	}

	async function run(context: ServerContext, key: string, data: RebuildData): Promise<void> {
		const config = hindsight();
		const bank = bankName(data.bank);
		const ensured = await ensureBank(config, bank, ports.fetchImpl);
		if (!ensured.ok) throw new Error(ensured.error.message);
		for (const entry of await expected(context, data.bank)) {
			if (lost(entry)) continue;
			// The write path's document id, so a write that lands during the rebuild stays one document.
			const sent = await retainMemories(
				config,
				bank,
				[{ document_id: treeDocumentId(entry), content: entry.text, context: `memory ${entry.kind} at ${entry.scope}`, tags: [`surface:${entry.writer}`, `leaf:${routeMemory(entry)}`], metadata: { entry_id: entry.id, source_event: entry.id, scope: entry.scope, kind: entry.kind } }],
				ports.fetchImpl,
			);
			if (!sent.ok) throw new Error(sent.error.message);
		}
		if (!(await context.features.act(ID, key, "verify")).ok) await context.features.act(ID, key, "short");
	}

	const begin = (from: "REQUESTED" | "SHORT") =>
		action<RebuildData, unknown>({
			from: [from],
			to: "REBUILDING",
			role: "operator",
			input: z.unknown(),
			guard: ({ deps }) => (deps.substrate.index === null ? NO_INDEX : ports.hindsight() === null ? "Hindsight is not configured" : null),
			effect: (context) => run(context, context.record.key, context.moved.data),
		});

	const outcome = (to: "VERIFIED" | "SHORT", complete: boolean, event?: string) =>
		action<RebuildData, unknown>({
			from: ["REBUILDING"],
			to,
			role: "server",
			input: z.unknown(),
			guard: async (context: ActionContext<RebuildData, unknown>) => (((await report(context, context.record.data)).missingEntryIds.length === 0) === complete ? null : complete ? "entries are missing" : "nothing is missing"),
			data: (context) => report(context, context.record.data),
			...(event === undefined ? {} : { event }),
		});

	return feature<RebuildData>({
		id: ID,
		create: creation({
			role: "operator",
			input: z.object({ bank: z.enum(KEYS as [string, ...string[]]), rebuildId: z.string().min(1).max(64) }),
			key: (input) => `${input.bank}|${input.rebuildId}`,
			data: ({ input }) => ({ ...input, expected: 0, restored: 0, missingEntryIds: [] }),
		}),
		actions: { confirm: begin("REQUESTED"), retry: begin("SHORT"), verify: outcome("VERIFIED", true, "memory.bank.rebuilt"), short: outcome("SHORT", false) },
		queries: {
			/** Recall of one tree bank, answered from the index while that bank rebuilds. */
			recall: query({
				role: "surface",
				input: z.object({ bank: z.enum(KEYS as [string, ...string[]]), query: z.string().min(1).max(500) }),
				run: async (context) => {
					const { input, deps, features } = context;
					const rebuilding = (await features.list(ID, { state: "REBUILDING", keyPrefix: `${input.bank}|`, limit: 1 })).length > 0;
					if (!rebuilding) {
						const found = await recallBank(hindsight(), bankName(input.bank), { query: input.query }, ports.fetchImpl);
						if (found.ok) return { from: "bank", entryIds: found.value.flatMap((hit) => (typeof hit.metadata["entry_id"] === "string" ? [hit.metadata["entry_id"]] : [])) };
					}
					const entries = await requireIndex(deps).searchMemory(input.query, undefined, 20);
					return { from: "index", entryIds: (await held(context, entries, input.bank)).map((entry) => entry.id) };
				},
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				for (const record of await allRecords<RebuildData>(context, ID, { state: "REBUILDING" })) {
					// One bank that cannot be written must not starve the others; the next sweep tries it again.
					await run(context, record.key, record.data).catch(() => undefined);
				}
			},
		},
	});
}
