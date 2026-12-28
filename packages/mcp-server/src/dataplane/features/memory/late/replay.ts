/** CF-MEMORY-24: entries of a legacy surface or repository bank replayed into a ct2 leaf. The source is never touched. */
import { z } from "zod";
import { parseBankName } from "../../../../memory-banks.ts";
import { ensureBank, getDocument, retainMemories, type HindsightConfig } from "../../../../planes/hindsight.ts";
import type { MemoryEntry } from "../../../../types.ts";
import type { BankReplayCursor } from "../../../catalogue/memory.ts";
import { BANK_TREE, treeBankName } from "../../../bank-tree.ts";
import { action, creation, feature, type ServerContext } from "../../../engine/types.ts";
import { allRecords, treeView } from "../common.ts";
import { liveEntries, NO_INDEX, requireIndex, treeDocumentId, type LatePorts } from "./shared.ts";

const ID = "CF-MEMORY-24";
export const REPLAY_ERROR_BUDGET = 5;
const BATCH = 200;

interface ReplayData extends BankReplayCursor {
	readonly targetLeaf: string;
	readonly expected: number;
}

const LEAVES = BANK_TREE.filter((node) => node.level === "leaf").map((node) => node.key);

export function replayModule(ports: LatePorts) {
	/** The source bank's live entries a tree bank may hold: forgotten and superseded ones are not live. */
	async function eligible(context: ServerContext, data: ReplayData): Promise<MemoryEntry[]> {
		const source = parseBankName(data.sourceBank, ports.prefix());
		if ("problem" in source) throw new Error(source.problem);
		const view = await treeView(context);
		return (await liveEntries(requireIndex(context.deps))).flatMap((entry) =>
			(source.surface !== null ? entry.writer === source.surface : entry.repo?.toLowerCase() === source.repo) ? (view(entry) ?? []) : [],
		);
	}

	function connection(data: ReplayData): { config: HindsightConfig; bank: string } {
		const config = ports.hindsight();
		if (config === null) throw new Error("Hindsight is not configured");
		return { config, bank: treeBankName(ports.prefix(), data.targetLeaf as (typeof LEAVES)[number]) };
	}

	/** Entries missing from the target. */
	async function missing(context: ServerContext, data: ReplayData): Promise<MemoryEntry[]> {
		const { config, bank } = connection(data);
		const gone: MemoryEntry[] = [];
		for (const entry of await eligible(context, data)) {
			const found = await getDocument(config, bank, treeDocumentId(entry), ports.fetchImpl);
			if (!found.ok) throw new Error(found.error.message);
			if (found.value === null) gone.push(entry);
		}
		return gone;
	}

	/** One bounded batch. Document ids are the entries', so a resumed or repeated batch writes nothing twice. */
	async function run(context: ServerContext, key: string, data: ReplayData): Promise<void> {
		const { config, bank } = connection(data);
		let errors = 0;
		const ensured = await ensureBank(config, bank, ports.fetchImpl);
		if (!ensured.ok) errors = REPLAY_ERROR_BUDGET;
		else {
			for (const entry of (await missing(context, data)).slice(0, BATCH)) {
				const sent = await retainMemories(
					config,
					bank,
					[{ document_id: treeDocumentId(entry), content: entry.text, context: `memory ${entry.kind} at ${entry.scope}`, tags: [`surface:${entry.writer}`, `leaf:${data.targetLeaf}`], metadata: { entry_id: entry.id, scope: entry.scope, kind: entry.kind } }],
					ports.fetchImpl,
				);
				if (!sent.ok && ++errors >= REPLAY_ERROR_BUDGET) break;
			}
		}
		if (errors >= REPLAY_ERROR_BUDGET) await context.features.act(ID, key, "pause", { errors });
		else await context.features.act(ID, key, "verify");
	}

	return feature<ReplayData>({
		id: ID,
		create: creation({
			role: "operator",
			input: z.object({ sourceBank: z.string().min(1).max(63), targetLeaf: z.enum(LEAVES as [string, ...string[]]), generation: z.string().min(1).max(16) }),
			key: (input) => `${input.sourceBank}|${input.generation}`,
			data: ({ input }) => ({ sourceBank: input.sourceBank, targetLeaf: input.targetLeaf, targetGeneration: input.generation, lastEntryId: "", replayed: 0, expected: 0 }),
		}),
		actions: {
			start: action<ReplayData, unknown>({
				from: ["IDLE"],
				to: "REPLAYING",
				role: "operator",
				input: z.unknown(),
				guard: async ({ record, deps }) => {
					if (deps.substrate.index === null) return NO_INDEX;
					if (ports.hindsight() === null) return "Hindsight is not configured";
					const source = parseBankName(record.data.sourceBank, ports.prefix());
					if ("problem" in source) return source.problem;
					if (source.kind === "topic") return "only a surface or repository bank is legacy";
					const [row] = await deps.substrate.index.readMemoryBanks([record.data.sourceBank]);
					// Every surface reads a tree bank, so only a source every surface reads may go there.
					return row?.readers.includes("*") === true ? null : "the target's readers would exceed the source's readers";
				},
				effect: (context) => run(context, context.record.key, context.moved.data),
			}),
			pause: action<ReplayData, { errors: number }>({
				from: ["REPLAYING"],
				to: "PAUSED",
				role: "server",
				input: z.object({ errors: z.number().int() }),
				guard: ({ input }) => (input.errors >= REPLAY_ERROR_BUDGET ? null : "the error budget is not spent"),
			}),
			resume: action<ReplayData, unknown>({
				from: ["PAUSED"],
				to: "REPLAYING",
				role: "operator",
				input: z.unknown(),
				effect: (context) => run(context, context.record.key, context.moved.data),
			}),
			verify: action<ReplayData, unknown>({
				from: ["REPLAYING"],
				to: "VERIFIED",
				role: "server",
				input: z.unknown(),
				guard: async (context) => {
					const gone = await missing(context, context.record.data);
					return gone.length === 0 ? null : `${gone.length} entries are not in the target`;
				},
				data: async (context) => {
					const { record } = context;
					const entries = await eligible(context, record.data);
					return { ...record.data, expected: entries.length, replayed: entries.length, lastEntryId: entries.at(-1)?.id ?? "" };
				},
				event: "memory.bank.replayed",
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for (const record of await allRecords<ReplayData>(context, ID, { state: "REPLAYING" })) {
					// One replay that cannot proceed must not starve the others; the next sweep tries it again.
					await run(context, record.key, record.data).catch(() => undefined);
				}
			},
		},
	});
}
