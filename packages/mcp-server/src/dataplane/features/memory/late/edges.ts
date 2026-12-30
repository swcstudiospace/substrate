/** CF-MEMORY-22: a bank edge is proposed, replayed in shadow, and applied only by an operator. */
import { z } from "zod";
import { BANK_EDGE_KINDS, MAX_NEIGHBOUR_BANKS, parseBankName, type BankEdgeKind } from "../../../../memory-banks.ts";
import { recallBank } from "../../../../planes/hindsight.ts";
import type { EdgeProposal } from "../../../catalogue/memory.ts";
import { action, creation, feature, type Actor, type FeatureDeps } from "../../../engine/types.ts";
import { NO_INDEX, requireIndex, type LatePorts } from "./shared.ts";

const ID = "CF-MEMORY-22";

interface Preview {
	/** `none`: there was nothing to replay, so approval must say it accepts that. */
	readonly history: "replayed" | "none";
	readonly addedHits: readonly string[];
	readonly addedReaders: readonly string[];
}

interface EdgeData extends EdgeProposal {
	readonly kind: BankEdgeKind;
	readonly queries: readonly string[];
	readonly preview: Preview | null;
	readonly displaced: string | null;
}

export function edgeModule(ports: LatePorts) {
	/** A surface bank belongs to the surface in its name; a repo or topic bank to whoever registered it. */
	async function owns(deps: FeatureDeps, actor: Actor, bank: string): Promise<boolean> {
		if (actor.isOperator) return true;
		const parsed = parseBankName(bank, ports.prefix());
		if ("problem" in parsed) return false;
		if (parsed.surface !== null) return parsed.surface === actor.surface;
		const [row] = await requireIndex(deps).readMemoryBanks([bank]);
		return row?.created_by === actor.surface;
	}

	async function preview(deps: FeatureDeps, data: EdgeData, operator: boolean): Promise<Preview> {
		const rows = await requireIndex(deps).readMemoryBanks([data.from, data.to]);
		const readers = (bank: string): string[] => {
			const parsed = parseBankName(bank, ports.prefix());
			return rows.find((row) => row.bank === bank)?.readers ?? ("problem" in parsed || parsed.surface === null ? [] : [parsed.surface]);
		};
		const into = readers(data.to);
		const mayRead = operator || into.includes(data.proposedBy) || into.includes("*");
		const addedReaders = readers(data.from).filter((reader) => into.includes(reader) || into.includes("*"));
		// The preview answers with document ids of the target, so it replays only a bank the proposer may read.
		const hindsight = mayRead ? ports.hindsight() : null;
		const hits = new Set<string>();
		let replayed = 0;
		for (const query of hindsight === null ? [] : data.queries) {
			const found = hindsight === null ? null : await recallBank(hindsight, data.to, { query }, ports.fetchImpl, 2000);
			if (found?.ok !== true) continue;
			replayed += 1;
			for (const hit of found.value) hits.add(hit.document_id ?? hit.id);
		}
		return { history: replayed > 0 ? "replayed" : "none", addedHits: [...hits].slice(0, 100), addedReaders: addedReaders.slice(0, 64) };
	}

	return feature<EdgeData>({
		id: ID,
		create: creation({
			role: "surface",
			input: z.object({
				proposalId: z.string().min(1).max(64),
				from: z.string().min(1).max(63),
				to: z.string().min(1).max(63),
				kind: z.enum(BANK_EDGE_KINDS),
				weight: z.number().min(0).max(1),
				queries: z.array(z.string().min(1).max(500)).max(10).default([]),
			}),
			key: (input) => input.proposalId,
			guard: ({ input, deps }) => {
				if (deps.substrate.index === null) return NO_INDEX;
				for (const bank of [input.from, input.to]) {
					const parsed = parseBankName(bank, ports.prefix());
					if ("problem" in parsed) return parsed.problem;
				}
				return input.from === input.to ? "a bank is not linked to itself" : null;
			},
			data: ({ input, actor }) => ({ ...input, proposedBy: actor.surface, preview: null, displaced: null }),
			effect: async (context) => {
				if (!(await owns(context.deps, context.actor, context.record.data.from))) await context.features.act(ID, context.record.key, "refuseUnowned");
			},
		}),
		actions: {
			refuseUnowned: action<EdgeData, unknown>({
				from: ["PROPOSED"],
				to: "REJECTED",
				role: "server",
				input: z.unknown(),
				guard: async ({ record, deps }) => ((await owns(deps, { surface: record.owner, isOperator: false, isServer: false }, record.data.from)) ? "the proposer owns the bank" : null),
			}),
			preview: action<EdgeData, unknown>({
				from: ["PROPOSED"],
				to: "PREVIEWED",
				role: "owner",
				input: z.unknown(),
				guard: async ({ record, actor, deps }) => ((await owns(deps, actor, record.data.from)) ? null : "only the bank's owner proposes an edge from it"),
				data: async ({ record, actor, deps }) => ({ ...record.data, preview: await preview(deps, record.data, actor.isOperator) }),
			}),
			approve: action<EdgeData, { acceptNoHistory?: boolean | undefined }>({
				from: ["PREVIEWED"],
				to: "APPLIED",
				role: "operator",
				input: z.object({ acceptNoHistory: z.boolean().optional() }),
				// The link is written here: a bank that refuses it (the edge limit, a missing grant) leaves the proposal PREVIEWED.
				guard: async ({ record, input, actor, deps }) => {
					if (deps.substrate.index === null) return NO_INDEX;
					if (record.data.preview?.history === "none" && input.acceptNoHistory !== true) return "no recall history was replayed: approve with acceptNoHistory";
					const { from, to, kind, weight } = record.data;
					const reply = await deps.substrate.memoryBankLink(actor.surface, true, { from_bank: from, to_bank: to, kind, weight });
					return reply.ok ? null : `the bank link was refused: ${reply.problem}`;
				},
				data: async ({ record, deps }) => {
					const { from, to, kind, weight } = record.data;
					const held = (await requireIndex(deps).listMemoryBankEdges(null, 2000)).filter((edge) => edge.from_bank === from && !(edge.to_bank === to && edge.kind === kind));
					const ranked = [...held.map((edge) => ({ to: edge.to_bank, weight: edge.weight })), { to, weight }].sort((a, b) => b.weight - a.weight || a.to.localeCompare(b.to));
					return { ...record.data, displaced: ranked[MAX_NEIGHBOUR_BANKS]?.to ?? null };
				},
				event: "memory.bank.edge_applied",
			}),
			reject: action<EdgeData, { reader: string }>({
				from: ["PREVIEWED"],
				to: "REJECTED",
				role: "owner",
				input: z.object({ reader: z.string().min(1).max(64) }),
				guard: ({ record, input }) => (record.data.preview?.addedReaders.includes(input.reader) === true ? null : "the preview shows no such reader"),
			}),
		},
	});
}
