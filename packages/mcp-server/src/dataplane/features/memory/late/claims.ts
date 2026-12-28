/** One claim key read from each memory system (CF-MEMORY-17). */
import { spaceForSurface, SHARED_SPACE } from "../../../../anda/port.ts";
import { bankForSurface, getDocument } from "../../../../planes/hindsight.ts";
import type { IndexStore } from "../../../../index-store.ts";
import type { MemoryEntry, MemoryKind, MemorySearchPage } from "../../../../types.ts";
import type { CrossStoreClaim, MemorySystem } from "../../../catalogue/memory.ts";
import { routeMemory } from "../../../bank-router.ts";
import { treeBankName } from "../../../bank-tree.ts";
import type { FeatureDeps } from "../../../engine/types.ts";
import { documentIdOf, textHash, treeDocumentId, type LatePorts } from "./shared.ts";

export interface ClaimRef {
	readonly scope: string;
	readonly kind: MemoryKind;
	readonly subject: string;
}

export type StoredClaim = CrossStoreClaim & { readonly writer: string | null };

export interface ClaimRead {
	readonly claims: readonly StoredClaim[];
	/** Stores that could not be read: never reported as clear. */
	readonly unchecked: readonly MemorySystem[];
}

export const claimKeyOf = (ref: ClaimRef): string => `${ref.scope}|${ref.kind}|${ref.subject}`;

/** Pages one claim read goes through; a subject prefix shared by more entries than this reports the index unchecked. */
const CLAIM_PAGES = 10;

/** The live entries under exactly this subject, whatever their words say. */
async function entriesUnder(index: IndexStore, ref: ClaimRef): Promise<{ entries: MemoryEntry[]; complete: boolean }> {
	const entries: MemoryEntry[] = [];
	let next: { before: string; before_id: string } | null = null;
	for (let page = 0; page < CLAIM_PAGES; page += 1) {
		const read: MemorySearchPage = await index.searchMemoryPage({
			scope: ref.scope,
			kind: ref.kind,
			subjectPrefix: ref.subject,
			limit: 100,
			...(next === null ? {} : { before: next.before, beforeId: next.before_id }),
		});
		entries.push(...read.entries.filter((entry) => entry.subject === ref.subject && entry.superseded_by === undefined));
		next = read.next;
		if (next === null) return { entries, complete: true };
	}
	return { entries, complete: false };
}

export async function readClaims(ports: LatePorts, deps: FeatureDeps, ref: ClaimRef): Promise<ClaimRead> {
	const claims: StoredClaim[] = [];
	const unchecked = new Set<MemorySystem>();
	const claimKey = claimKeyOf(ref);
	const at = deps.now().toISOString();
	const add = (system: MemorySystem, id: string, text: string, writer: string | null, assertedAt = at): void => {
		claims.push({ claimKey, system, ref: id, textSha256: textHash(text), assertedAt, writer });
	};

	let entries: MemoryEntry[] = [];
	const index = deps.substrate.index;
	try {
		if (index === null) throw new Error("no index");
		const read = await entriesUnder(index, ref);
		entries = read.entries;
		if (!read.complete) unchecked.add("index");
	} catch {
		unchecked.add("index");
	}
	for (const entry of entries) {
		add(entry.source_event?.startsWith("claude-mem:") === true ? "claude-mem" : "index", entry.id, entry.text, String(entry.writer), entry.created);
	}
	// claude-mem is read through what its collector stored: with nothing collected it was not checked.
	if (!claims.some((claim) => claim.system === "claude-mem")) {
		const collected = index === null ? [] : await index.searchMemory("claude-mem", ref.scope, 20).catch(() => []);
		if (!collected.some((entry) => entry.source_event?.startsWith("claude-mem:") === true)) unchecked.add("claude-mem");
	}

	const hindsight = ports.hindsight();
	if (hindsight === null) unchecked.add("hindsight");
	else {
		const prefix = ports.prefix();
		const targets = new Map<string, string | null>();
		for (const entry of entries) {
			targets.set(`${treeBankName(prefix, routeMemory(entry))} ${treeDocumentId(entry)}`, String(entry.writer));
			targets.set(`${bankForSurface(hindsight, String(entry.writer))} ${documentIdOf(entry)}`, String(entry.writer));
		}
		for (const [target, writer] of targets) {
			const [bank = "", id = ""] = target.split(" ");
			const found = await getDocument(hindsight, bank, id, ports.fetchImpl);
			if (!found.ok) unchecked.add("hindsight");
			else if (found.value?.text !== undefined) add("hindsight", `${bank}/${id}`, found.value.text, writer);
		}
	}

	const anda = deps.substrate.andaPort?.();
	if (anda === undefined || !anda.configured) unchecked.add("anda");
	else {
		const spaces = new Set([SHARED_SPACE, ...entries.flatMap((entry) => spaceForSurface(String(entry.writer)) ?? [])]);
		const subject = ref.subject.toLowerCase();
		for (const space of spaces) {
			const found = await anda.recall({ space, query: ref.subject, limit: 5 });
			if (!found.ok) {
				unchecked.add("anda");
				continue;
			}
			for (const hit of found.value.hits) {
				if (hit.concept.toLowerCase() === subject || hit.text.toLowerCase().includes(subject)) add("anda", `${space}#${hit.provenance ?? hit.concept}`, hit.text, hit.actor);
			}
		}
	}
	return { claims, unchecked: [...unchecked] };
}
