/** CF-MEMORY-20: a supersession the index made is applied to the Hindsight banks and the nexus, and proven there. */
import { z } from "zod";
import { spaceForSurface, SHARED_SPACE } from "../../../../anda/port.ts";
import { bankForSurface, deleteDocument, getDocument, retainMemories } from "../../../../planes/hindsight.ts";
import type { MemoryEntry } from "../../../../types.ts";
import { routeMemory } from "../../../bank-router.ts";
import { bankLineage, treeBankName } from "../../../bank-tree.ts";
import { action, creation, feature, type ServerContext } from "../../../engine/types.ts";
import { allRecords } from "../common.ts";
import { chainHead, documentIdOf, NO_INDEX, normalizeText, requireIndex, shortHash, treeDocumentId, type LatePorts } from "./shared.ts";

const ID = "CF-MEMORY-20";
export const MIRROR_LAG_LIMIT_MS = 5 * 60_000;

interface MirrorData {
	readonly oldId: string;
	readonly newId: string;
	readonly system: "hindsight" | "anda";
	readonly refused: string | null;
}

/** `clean`: the old version is served nowhere. `stale`: it still is. `unknown`: the system could not be read. */
type Proof = "clean" | "stale" | "unknown";

export function mirrorModule(ports: LatePorts) {
	/** The predecessor and whatever is in force now, which a chain delivered out of order makes newer than `newId`. */
	async function versions(context: ServerContext, data: MirrorData): Promise<{ old: MemoryEntry; head: MemoryEntry } | null> {
		const index = requireIndex(context.deps);
		const old = await index.readEntry(data.oldId);
		return old === null ? null : { old, head: await chainHead(index, old) };
	}

	function copies(entry: MemoryEntry, surfaceBank: string): Array<readonly [string, string]> {
		const prefix = ports.prefix();
		return [[surfaceBank, documentIdOf(entry)], ...bankLineage(routeMemory(entry)).map((key) => [treeBankName(prefix, key), treeDocumentId(entry)] as const)];
	}

	async function prove(context: ServerContext, data: MirrorData): Promise<Proof> {
		const found = await versions(context, data);
		if (found === null) return "unknown";
		const { old } = found;
		if (data.system === "anda") {
			const port = context.deps.substrate.andaPort?.();
			if (port === undefined || !port.configured) return "unknown";
			for (const space of [SHARED_SPACE, spaceForSurface(String(old.writer))]) {
				if (space === null) continue;
				const recalled = await port.recall({ space, query: old.text.slice(0, 500), limit: 10 });
				if (!recalled.ok) return "unknown";
				if (recalled.value.hits.some((hit) => normalizeText(hit.text) === normalizeText(old.text))) return "stale";
			}
			return "clean";
		}
		const hindsight = ports.hindsight();
		if (hindsight === null) return "unknown";
		for (const [bank, id] of copies(old, bankForSurface(hindsight, String(old.writer)))) {
			const document = await getDocument(hindsight, bank, id, ports.fetchImpl);
			if (!document.ok) return "unknown";
			if (document.value?.text !== undefined && normalizeText(document.value.text) === normalizeText(old.text)) return "stale";
		}
		return "clean";
	}

	/** Why the system refused the change, or null; an unreachable system is not a refusal and is left to the lag limit. */
	async function push(context: ServerContext, data: MirrorData): Promise<string | null> {
		const found = await versions(context, data);
		if (found === null) return "the superseded entry is gone";
		const { old, head } = found;
		if (data.system === "anda") {
			const port = context.deps.substrate.andaPort?.();
			if (port === undefined || !port.configured) return null;
			for (const space of [SHARED_SPACE, spaceForSurface(String(old.writer))]) {
				if (space === null) continue;
				const recalled = await port.recall({ space, query: old.text.slice(0, 500), limit: 10 });
				if (!recalled.ok) return null;
				for (const hit of recalled.value.hits.filter((hit) => normalizeText(hit.text) === normalizeText(old.text))) {
					const forgotten = await port.forget({ space, assertionId: hit.provenance ?? hit.concept, dryRun: false });
					if (!forgotten.ok && forgotten.reason === "input-refused") return "the nexus refused to forget the old assertion";
				}
			}
			return null;
		}
		const hindsight = ports.hindsight();
		if (hindsight === null) return null;
		const surfaceBank = bankForSurface(hindsight, String(old.writer));
		const current = new Map(copies(head, surfaceBank).map(([bank, id]) => [`${bank} ${id}`, head]));
		for (const [bank, id] of copies(old, surfaceBank)) {
			// A subject-addressed document is shared with the head: replace it, never delete it.
			const sent = current.has(`${bank} ${id}`) && head.superseded_by === undefined
				? await retainMemories(hindsight, bank, [{ document_id: id, content: head.text, tags: [`surface:${head.writer}`], metadata: { entry_id: head.id, scope: head.scope } }], ports.fetchImpl)
				: await deleteDocument(hindsight, bank, id, ports.fetchImpl);
			// A bank that was never created holds no copy.
			if (!sent.ok && sent.error.status !== 404) {
				return sent.error.status !== undefined && sent.error.status >= 400 && sent.error.status < 500 ? sent.error.message.slice(0, 200) : null;
			}
		}
		return null;
	}

	async function converge(context: ServerContext, key: string, data: MirrorData): Promise<void> {
		const refused = await push(context, data);
		if (refused !== null) await context.features.act(ID, key, "diverge", { refused });
		else await context.features.act(ID, key, "mirrored");
	}

	let scanned: string | null = null;

	return feature<MirrorData>({
		id: ID,
		create: creation({
			role: "surface",
			input: z.object({ oldId: z.string().min(1).max(128), newId: z.string().min(1).max(128), system: z.enum(["hindsight", "anda"]) }),
			key: (input) => `${shortHash(`${input.oldId}|${input.newId}`)}|${input.system}`,
			guard: async ({ input, actor, deps }) => {
				if (deps.substrate.index === null) return NO_INDEX;
				const next = await deps.substrate.index.readEntry(input.newId);
				if (next === null || next.supersedes !== input.oldId) return "the index records no such supersession";
				return actor.isServer || actor.isOperator || next.writer === actor.surface ? null : "mirroring follows the authority of the original write";
			},
			data: ({ input }) => ({ ...input, refused: null }),
			effect: (context) => converge(context, context.record.key, context.record.data),
		}),
		actions: {
			mirrored: action<MirrorData, unknown>({
				from: ["PENDING"],
				to: "MIRRORED",
				role: "server",
				input: z.unknown(),
				guard: async (context) => ((await prove(context, context.record.data)) === "clean" ? null : "the system still serves the old version or cannot be read"),
				event: "memory.supersede.mirrored",
			}),
			diverge: action<MirrorData, { refused?: string | undefined }>({
				from: ["PENDING"],
				to: "DIVERGED",
				role: "server",
				input: z.object({ refused: z.string().max(200).optional() }),
				guard: async (context) => {
					if ((await prove(context, context.record.data)) === "clean") return "the system no longer serves the old version";
					const lagged = context.deps.now().getTime() - Date.parse(context.record.updatedAt) > MIRROR_LAG_LIMIT_MS;
					return context.input.refused !== undefined || lagged ? null : "the system is within the lag limit";
				},
				data: ({ record, input }) => ({ ...record.data, refused: input.refused ?? null }),
				event: "memory.supersede.diverged",
			}),
			repair: action<MirrorData, unknown>({
				from: ["DIVERGED"],
				to: "PENDING",
				role: "surface",
				input: z.unknown(),
				guard: async ({ record, actor, deps }) => {
					const next = await deps.substrate.index?.readEntry(record.data.newId);
					return actor.isServer || actor.isOperator || next?.writer === actor.surface ? null : "repair follows the authority of the original write";
				},
				data: ({ record }) => ({ ...record.data, refused: null }),
				effect: (context) => converge(context, context.record.key, context.moved.data),
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				const index = context.deps.substrate.index;
				if (index === null) return;
				const page = await index.memoryEntriesAfterCursor(scanned, 200);
				for (const entry of page.entries) {
					if (entry.supersedes === undefined) continue;
					for (const system of ["hindsight", "anda"]) await context.features.create(ID, { oldId: entry.supersedes, newId: entry.id, system });
				}
				scanned = page.nextCursor ?? scanned;
				for (const record of await allRecords<MirrorData>(context, ID, { state: "PENDING" })) {
					if (context.deps.now().getTime() - Date.parse(record.updatedAt) > MIRROR_LAG_LIMIT_MS) await context.features.act(ID, record.key, "diverge", {});
					else await converge(context, record.key, record.data);
				}
			},
		},
	});
}
