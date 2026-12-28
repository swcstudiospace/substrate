/** CF-MEMORY-19: an observation the claude-mem collector stored and the governed write of the same fact become one. */
import { z } from "zod";
import type { MemoryEntry } from "../../../../types.ts";
import type { IdentityLink } from "../../../catalogue/memory.ts";
import { action, creation, feature, query, type ServerContext } from "../../../engine/types.ts";
import { allRecords } from "../common.ts";
import { NO_INDEX, normalizeText, requireIndex, shortHash, tokens } from "./shared.ts";

const ID = "CF-MEMORY-19";
const RESEMBLANCE = 0.6;

interface LinkData {
	readonly collectorRowId: string;
	readonly collectedEntryId: string;
	readonly scope: string;
	/** The collected words without the collector's dated header line. */
	readonly text: string;
	readonly entryId: string | null;
	readonly matchedBy: IdentityLink["matchedBy"] | null;
	readonly exact: boolean;
}

const collected = (entry: MemoryEntry): boolean => entry.source_event?.startsWith("claude-mem:") === true;
const bodyOf = (text: string): string => normalizeText(text.replace(/^claude-mem [^\n]*\n/, ""));

function resemblance(a: string, b: string): number {
	const left = tokens(a);
	const right = tokens(b);
	if (left.size === 0 || right.size === 0) return 0;
	let shared = 0;
	for (const word of left) if (right.has(word)) shared += 1;
	return shared / Math.min(left.size, right.size);
}

/** The governed entry a collected one matches: the same source event or words exactly, else a close resemblance. */
async function matchFor(context: ServerContext, data: LinkData): Promise<{ entryId: string; matchedBy: IdentityLink["matchedBy"]; exact: boolean } | null> {
	const index = requireIndex(context.deps);
	const self = await index.readEntry(data.collectedEntryId);
	const lead = data.text.slice(0, 80);
	const candidates = [...(await index.searchMemory(lead, data.scope, 50)), ...(await index.searchMemory("", data.scope, 200))].filter((entry) => !collected(entry) && entry.id !== data.collectedEntryId && entry.superseded_by === undefined);
	const bySource = candidates.find((entry) => entry.source_event !== undefined && entry.source_event === self?.source_event);
	if (bySource !== undefined) return { entryId: bySource.id, matchedBy: "source_event", exact: true };
	const byWords = candidates.find((entry) => normalizeText(entry.text) === data.text);
	if (byWords !== undefined) return { entryId: byWords.id, matchedBy: "content-hash", exact: true };
	const close = candidates.find((entry) => resemblance(entry.text, data.text) >= RESEMBLANCE);
	return close === undefined ? null : { entryId: close.id, matchedBy: "content-hash", exact: false };
}

/** Keyset position of the last collected-entry scan in this process; a restart rescans and every create replays. */
let scanned: string | null = null;

export const identityModule = feature<LinkData>({
	id: ID,
	create: creation({
		role: "surface",
		// The words of the collector row, so a reinstalled claude-mem that restarts its row ids re-creates nothing.
		input: z.object({ scope: z.string().min(1).max(200), text: z.string().min(1).max(8000), entryId: z.string().min(1).max(128) }),
		key: (input) => shortHash(`${input.scope}\n${bodyOf(input.text)}`),
		guard: async ({ input, deps }) => {
			if (deps.substrate.index === null) return NO_INDEX;
			const entry = await deps.substrate.index.readEntry(input.entryId);
			if (entry === null || !collected(entry)) return "not a row the claude-mem collector stored";
			return entry.scope === input.scope && bodyOf(entry.text) === bodyOf(input.text) ? null : "the text is not this row's";
		},
		data: async ({ input, deps }) => {
			const entry = await requireIndex(deps).readEntry(input.entryId);
			return { collectorRowId: entry?.source_event ?? "", collectedEntryId: input.entryId, scope: input.scope, text: bodyOf(input.text), entryId: null, matchedBy: null, exact: false };
		},
		effect: async (context) => {
			const moved = await context.features.act<LinkData>(ID, context.record.key, "propose");
			if (moved.ok && moved.record.data.exact) await context.features.act(ID, context.record.key, "link");
		},
	}),
	actions: {
		propose: action<LinkData, unknown>({
			from: ["UNLINKED"],
			to: "PROPOSED",
			role: "server",
			input: z.unknown(),
			guard: async (context) => ((await matchFor(context, context.record.data)) === null ? "no governed memory matches" : null),
			data: async (context) => ({ ...context.record.data, ...(await matchFor(context, context.record.data)) }),
		}),
		link: action<LinkData, unknown>({
			from: ["PROPOSED"],
			to: "LINKED",
			role: "server",
			input: z.unknown(),
			guard: ({ record }) => (record.data.exact ? null : "only an exact match links"),
			event: "memory.identity.linked",
		}),
		reject: action<LinkData, unknown>({ from: ["PROPOSED"], to: "SEPARATED", role: "operator", input: z.unknown() }),
		split: action<LinkData, unknown>({ from: ["LINKED"], to: "SEPARATED", role: "operator", input: z.unknown() }),
	},
	queries: {
		/** Recall ids with each linked collected copy replaced by the governed entry it duplicates. */
		collapse: query({
			role: "surface",
			input: z.object({ entryIds: z.array(z.string().max(128)).max(200) }),
			run: async (context) => {
				const { input } = context;
				const links = await allRecords<LinkData>(context, ID, { state: "LINKED" });
				const governed = new Map(links.map((record) => [record.data.collectedEntryId, record.data.entryId]));
				return { entryIds: [...new Set(input.entryIds.map((id) => governed.get(id) ?? id))] };
			},
		}),
	},
	sweep: {
		everySeconds: 300,
		run: async (context) => {
			const index = context.deps.substrate.index;
			if (index === null) return;
			const page = await index.memoryEntriesAfterCursor(scanned, 200);
			for (const entry of page.entries) {
				if (collected(entry)) await context.features.create(ID, { scope: entry.scope, text: entry.text, entryId: entry.id });
			}
			scanned = page.nextCursor ?? scanned;
		},
	},
});
