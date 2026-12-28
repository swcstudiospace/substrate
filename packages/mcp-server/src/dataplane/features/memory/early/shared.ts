/** Helpers shared by the memory features CF-MEMORY-01..14: the Hindsight client boundary, the index, and where an entry's copies live. */
import { z } from "zod";
import { sha256Hex } from "../../../../event.ts";
import type { IndexStore } from "../../../../index-store.ts";
import { forgetDocumentId } from "../../../../memory-forget-plane.ts";
import { retainDocumentId } from "../../../../memory-retain.ts";
import {
	bankForSurface,
	deleteDocument,
	ensureBank,
	forgetEnsuredBank,
	getDocument,
	hindsightBankPrefixFromEnv,
	hindsightFromEnv,
	retainMemories,
	type FetchLike,
	type HindsightConfig,
	type HindsightDocument,
	type RetainItem,
} from "../../../../planes/hindsight.ts";
import { redact } from "../../../../redact.ts";
import type { MemoryEntry } from "../../../../types.ts";
import { routeMemory } from "../../../bank-router.ts";
import { bankLineage, treeBankName } from "../../../bank-tree.ts";
import type { FeatureDeps } from "../../../engine/types.ts";

export interface SummaryMember {
	readonly id: string;
	readonly text: string;
}

export interface EarlyOptions {
	readonly hindsight?: () => HindsightConfig | null;
	readonly fetchImpl?: FetchLike;
	/** The area summariser; rejects when it is unavailable. */
	readonly summarise?: (members: readonly SummaryMember[]) => Promise<string>;
}

export interface Plane {
	readonly fetch: FetchLike;
	config(): HindsightConfig | null;
	prefix(): string;
	summarise(members: readonly SummaryMember[]): Promise<string>;
}

const SUMMARY_LINE = 600;
/** The bound for a request whose caller set none. */
const FETCH_TIMEOUT_MS = 30_000;

/** Extractive: every distinct member statement, each cut to one bounded line. */
function digest(members: readonly SummaryMember[]): Promise<string> {
	const lines = new Set(members.map((member) => member.text.replace(/\s+/g, " ").trim().slice(0, SUMMARY_LINE)));
	return Promise.resolve([...lines].map((line) => `- ${line}`).join("\n"));
}

export function planeFor(options: EarlyOptions): Plane {
	const config = options.hindsight ?? (() => hindsightFromEnv());
	return {
		fetch: options.fetchImpl ?? ((input, init) => fetch(input, { ...init, signal: init?.signal ?? AbortSignal.timeout(FETCH_TIMEOUT_MS) })),
		config,
		prefix: () => config()?.bankPrefix ?? hindsightBankPrefixFromEnv(),
		summarise: options.summarise ?? digest,
	};
}

export const NO_INPUT = z.object({}).default({});
export const ID = z.string().min(1).max(128);
export const BANK = z.string().min(1).max(63);
export const DOCUMENT_ID = z.string().min(1).max(256);
export const TEXT = z.string().max(4000);

export interface DocumentRef {
	readonly bank: string;
	readonly documentId: string;
}

export type PutResult = { readonly ok: true } | { readonly ok: false; readonly transient: boolean; readonly reason: string };

const TRANSIENT = new Set(["timeout", "network", "server", "rate-limit"]);
const NOT_CONFIGURED = "hindsight is not configured";

/** Upserts one document by its id, so a replay stores it once. */
export async function putDocument(plane: Plane, bank: string, item: RetainItem): Promise<PutResult> {
	const config = plane.config();
	if (config === null) return { ok: false, transient: true, reason: NOT_CONFIGURED };
	const ensured = await ensureBank(config, bank, plane.fetch);
	const sent = ensured.ok ? await retainMemories(config, bank, [item], plane.fetch) : ensured;
	if (sent.ok) return { ok: true };
	if (sent.error.status === 404) forgetEnsuredBank(config, bank);
	return { ok: false, transient: TRANSIENT.has(sent.error.kind) || sent.error.status === 404, reason: `hindsight ${sent.error.kind}` };
}

export type ReadResult = { readonly ok: true; readonly document: HindsightDocument | null } | { readonly ok: false; readonly reason: string };

export async function readDocument(plane: Plane, ref: DocumentRef): Promise<ReadResult> {
	const config = plane.config();
	if (config === null) return { ok: false, reason: NOT_CONFIGURED };
	const got = await getDocument(config, ref.bank, ref.documentId, plane.fetch);
	return got.ok ? { ok: true, document: got.value } : { ok: false, reason: `hindsight ${got.error.kind}` };
}

/** True once Hindsight answered that the document is deleted or was never there. */
export async function removeDocument(plane: Plane, ref: DocumentRef): Promise<boolean> {
	const config = plane.config();
	if (config === null) return false;
	const deleted = await deleteDocument(config, ref.bank, ref.documentId, plane.fetch);
	return deleted.ok || deleted.error.kind === "not-found";
}

/** Read back: true only when Hindsight answers that none of the documents exists. */
export async function allGone(plane: Plane, refs: readonly DocumentRef[]): Promise<boolean> {
	const reads = await Promise.all(refs.map((ref) => readDocument(plane, ref)));
	return reads.every((read) => read.ok && read.document === null);
}

export function indexOf(deps: FeatureDeps): IndexStore {
	const index = deps.substrate.index;
	if (!index) throw new Error("the memory index is not configured");
	return index;
}

export function readEntry(deps: FeatureDeps, id: string): Promise<MemoryEntry | null> {
	return indexOf(deps).readEntry(id);
}

export async function readEntries(deps: FeatureDeps, ids: readonly string[]): Promise<Array<MemoryEntry | null>> {
	const index = indexOf(deps);
	return Promise.all(ids.map((id) => index.readEntry(id)));
}

export function inForce(entry: MemoryEntry | null): entry is MemoryEntry {
	return entry !== null && !entry.superseded_by;
}

export function isForgotten(entry: MemoryEntry): boolean {
	return entry.superseded_by?.startsWith("forgotten:") === true;
}

export function isPrivateScope(scope: string): boolean {
	const lower = scope.trim().toLowerCase();
	return lower.startsWith("agent:") || lower.startsWith("person:");
}

export const textHash = (text: string): string => sha256Hex(text.trim());

export interface EntryCopy extends DocumentRef {
	readonly layer: "surface" | "leaf" | "area" | "top";
}

/** The id one entry has in one bank: the writer's bank keeps the retain id, a tree bank the bank sink's. */
export function entryDocumentId(plane: Plane, entry: MemoryEntry, bank: string): string {
	const own = bank === bankForSurface({ bankPrefix: plane.prefix() }, entry.writer);
	return (own ? forgetDocumentId(entry) : null) ?? `ct2_${retainDocumentId(entry, entry.id)}`;
}

/** Every bank the normal write path puts an entry in: its writer's bank, its leaf, area and top. */
export function entryCopies(plane: Plane, entry: MemoryEntry): EntryCopy[] {
	const prefix = plane.prefix();
	const layers = ["leaf", "area", "top"] as const;
	const own = bankForSurface({ bankPrefix: prefix }, entry.writer);
	const tree = bankLineage(routeMemory(entry)).map((key, at): EntryCopy => {
		const bank = treeBankName(prefix, key);
		return { layer: layers[at] ?? "top", bank, documentId: entryDocumentId(plane, entry, bank) };
	});
	return [{ layer: "surface", bank: own, documentId: entryDocumentId(plane, entry, own) }, ...tree];
}

/** Another entry in force writes to the same subject document, so deleting it would remove live memory. */
export async function sharedWithLiveEntry(deps: FeatureDeps, entry: MemoryEntry): Promise<boolean> {
	if (!entry.subject) return false;
	const page = await indexOf(deps).searchMemoryPage({ scope: entry.scope, kind: entry.kind, subjectPrefix: entry.subject, limit: 100 });
	return page.entries.some((other) => other.id !== entry.id && other.subject === entry.subject && !other.superseded_by);
}

export function entryItem(entry: MemoryEntry, documentId: string, extra: Record<string, string> = {}): RetainItem {
	const metadata: Record<string, string> = {
		surface: String(entry.writer),
		scope: entry.scope,
		kind: entry.kind,
		entry_id: entry.id,
		source: entry.id,
		created: entry.created,
		...(entry.source_event ? { source_event: entry.source_event } : {}),
		...extra,
	};
	return { content: redact(entry.text), context: `memory ${entry.kind} at ${entry.scope}`, tags: [`surface:${entry.writer}`], metadata, document_id: documentId };
}

export const message = (cause: unknown): string => redact(cause instanceof Error ? cause.message : String(cause)).slice(0, 300);
