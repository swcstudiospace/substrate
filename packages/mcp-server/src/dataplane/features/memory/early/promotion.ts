/** CF-MEMORY-02 and 03: promotion of corroborated leaf entries into parent banks, and its retraction. */
import { z } from "zod";
import { CASE_SUBJECT_PREFIX, decodeCase } from "../../../../court.ts";
import { normalizeAssertion } from "../../../../memory-contradiction.ts";
import type { MemoryEntry } from "../../../../types.ts";
import { routeMemory } from "../../../bank-router.ts";
import { bankLineage, treeBankName } from "../../../bank-tree.ts";
import type { PromotionCandidate, PromotionTombstone } from "../../../catalogue/memory.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type ServerContext } from "../../../engine/types.ts";
import { allRecords, treeView } from "../common.ts";
import {
	allGone,
	BANK,
	entryCopies,
	entryItem,
	ID,
	indexOf,
	inForce,
	isForgotten,
	isPrivateScope,
	NO_INPUT,
	putDocument,
	readDocument,
	readEntry,
	removeDocument,
	sharedWithLiveEntry,
	type DocumentRef,
	type Plane,
} from "./shared.ts";

const PROMOTION = "CF-MEMORY-02";
const RETRACTION = "CF-MEMORY-03";
const RETRY_AFTER_MS = 60_000;

/** `vetoedBy`: the operator who vetoed it, who alone (with any operator) may bring it back. */
type PromotionData = PromotionCandidate & { readonly documentId: string; readonly vetoedBy?: string };

interface RetractionData extends PromotionTombstone {
	readonly documents: readonly DocumentRef[];
	readonly failedBanks: readonly string[];
}

/** The other entries that state the same claim, or a different one under the same subject. */
async function sameClaimKind(deps: FeatureDeps, entry: MemoryEntry): Promise<MemoryEntry[]> {
	const page = await indexOf(deps).searchMemoryPage({ scope: entry.scope, kind: entry.kind, includeSuperseded: true, limit: 500 });
	return page.entries.filter((other) => other.id !== entry.id && !isForgotten(other));
}

/** Surfaces that independently wrote this very statement; repeats by one surface count once. */
async function corroborators(deps: FeatureDeps, entry: MemoryEntry): Promise<string[]> {
	const claim = normalizeAssertion(entry.text);
	const same = (await sameClaimKind(deps, entry)).filter((other) => normalizeAssertion(other.text) === claim);
	return [...new Set([entry, ...same].map((row) => String(row.writer)))].sort();
}

/** A court case naming the entry that is open or ruled against it, or another standing claim under its subject that no ruling upheld it over. */
async function contradiction(deps: FeatureDeps, entry: MemoryEntry): Promise<string | null> {
	const ref = `memory:${entry.id}`;
	const cases = await indexOf(deps).searchMemoryPage({ scope: entry.scope, subjectPrefix: CASE_SUBJECT_PREFIX, limit: 200 });
	const upheldOver = new Set<string>();
	for (const row of cases.entries) {
		const filed = decodeCase(row.text);
		if (filed === null || !filed.refs.includes(ref)) continue;
		if (filed.status === "open") return `court case ${row.subject ?? row.id} is open`;
		const outcome = filed.ruling?.outcome ?? "";
		if (outcome.startsWith("uphold:") && filed.refs[Number(outcome.slice(7))] !== ref) return `court case ${row.subject ?? row.id} ruled against the entry`;
		for (const other of filed.refs) upheldOver.add(other);
	}
	if (!entry.subject) return null;
	const claim = normalizeAssertion(entry.text);
	const rival = (await sameClaimKind(deps, entry)).find((other) => other.subject === entry.subject && !other.superseded_by && !upheldOver.has(`memory:${other.id}`) && normalizeAssertion(other.text) !== claim);
	return rival === undefined ? null : `entry ${rival.id} claims otherwise under ${entry.subject}`;
}

export function promotionModules(plane: Plane): FeatureModule[] {
	/** Retain into the parent bank, then move on what reads back. */
	const promote = async (context: ServerContext, key: string, data: PromotionData): Promise<void> => {
		const entry = await readEntry(context.deps, data.entryId);
		const ref = { bank: data.toBank, documentId: data.documentId };
		if (!inForce(entry)) return;
		if ((await contradiction(context.deps, entry)) !== null) {
			await context.features.act(PROMOTION, key, "reject");
			return;
		}
		const held = (await treeView(context))(entry);
		if (held === null) return;
		const put = await putDocument(plane, data.toBank, entryItem(held, data.documentId, { promoted_from: data.fromBank }));
		if (!put.ok) return;
		const applied = await context.features.act(PROMOTION, key, "apply");
		if (applied.ok) return;
		// The retain landed after the source changed: take the copy back.
		const now = await readEntry(context.deps, data.entryId);
		if (!inForce(now)) await removeDocument(plane, ref);
		else if ((await contradiction(context.deps, now)) !== null) await context.features.act(PROMOTION, key, "reject");
	};

	const promotion = feature<PromotionData>({
		id: PROMOTION,
		create: creation<PromotionData, { entryId: string; toBank: string }>({
			role: "surface",
			input: z.object({ entryId: ID, toBank: BANK }),
			key: (input) => `${input.entryId}:${input.toBank}`,
			guard: async (context) => {
				const { deps, input } = context;
				const entry = await readEntry(deps, input.entryId);
				if (!inForce(entry)) return "the entry is not in force";
				if (isPrivateScope(entry.scope)) return "a private scope is never promoted";
				if ((await treeView(context))(entry) === null) return "only what every surface may read is promoted";
				if (!entry.source_event) return "an unprovenanced entry is never promoted";
				const parents = bankLineage(routeMemory(entry)).slice(1);
				return parents.some((key) => treeBankName(plane.prefix(), key) === input.toBank) ? null : "toBank is not a parent of the entry's leaf bank";
			},
			data: async ({ deps, input }) => {
				const entry = await readEntry(deps, input.entryId);
				if (entry === null) throw new Error("the entry disappeared");
				const surfaces = await corroborators(deps, entry);
				return { entryId: entry.id, fromBank: treeBankName(plane.prefix(), routeMemory(entry)), toBank: input.toBank, corroboratingSurfaces: surfaces, score: surfaces.length, documentId: `ct2p_${entry.id}` };
			},
			effect: async ({ record, features }) => {
				await features.act(PROMOTION, record.key, "nominate");
			},
		}),
		actions: {
			nominate: action<PromotionData, { force?: boolean | undefined }>({
				from: ["OBSERVED"],
				to: "NOMINATED",
				role: "surface",
				input: z.object({ force: z.boolean().optional() }).default({}),
				guard: async ({ deps, record, input, actor }) => {
					const entry = await readEntry(deps, record.data.entryId);
					if (!inForce(entry)) return "the entry is not in force";
					if (input.force === true) return actor.isOperator ? null : "only an operator forces a promotion";
					return (await corroborators(deps, entry)).length >= 2 ? null : "fewer than two independent surfaces corroborate the entry";
				},
				data: async ({ deps, record }) => {
					const entry = await readEntry(deps, record.data.entryId);
					const surfaces = entry === null ? [] : await corroborators(deps, entry);
					return { ...record.data, corroboratingSurfaces: surfaces, score: surfaces.length };
				},
				effect: async (context) => promote(context, context.record.key, context.moved.data),
				event: "memory.promotion.nominated",
			}),
			apply: action<PromotionData, object>({
				from: ["NOMINATED"],
				to: "PROMOTED",
				role: "server",
				input: NO_INPUT,
				guard: async ({ deps, record }) => {
					const entry = await readEntry(deps, record.data.entryId);
					if (!inForce(entry)) return "the entry is not in force";
					const disputed = await contradiction(deps, entry);
					if (disputed !== null) return disputed;
					const read = await readDocument(plane, { bank: record.data.toBank, documentId: record.data.documentId });
					return read.ok && read.document !== null ? null : "the parent bank has not accepted the retain";
				},
				event: "memory.promotion.applied",
			}),
			reject: action<PromotionData, { veto?: boolean | undefined }>({
				from: ["NOMINATED"],
				to: "REJECTED",
				role: "surface",
				input: z.object({ veto: z.boolean().optional() }).default({}),
				guard: async ({ deps, record, input, actor }) => {
					if (input.veto === true) return actor.isOperator ? null : "only an operator vetoes";
					const entry = await readEntry(deps, record.data.entryId);
					return entry !== null && (await contradiction(deps, entry)) !== null ? null : "no contradicting claim exists";
				},
				data: ({ record, input, actor }) => (input.veto === true ? { ...record.data, vetoedBy: actor.surface } : record.data),
				effect: async ({ record }) => {
					await removeDocument(plane, { bank: record.data.toBank, documentId: record.data.documentId });
				},
			}),
			renominate: action<PromotionData, object>({
				from: ["REJECTED"],
				to: "NOMINATED",
				role: "surface",
				input: NO_INPUT,
				guard: async ({ deps, record, actor }) => {
					if (record.data.vetoedBy !== undefined && !actor.isOperator) return "an operator vetoed this promotion: only an operator renominates it";
					const entry = await readEntry(deps, record.data.entryId);
					if (!inForce(entry)) return "the entry is not in force";
					if ((await corroborators(deps, entry)).length < 2) return "fewer than two independent surfaces corroborate the entry";
					return (await contradiction(deps, entry)) === null ? null : "the contradiction is not ruled keep";
				},
				data: async ({ deps, record }) => {
					const { vetoedBy: _vetoedBy, ...data } = record.data;
					const entry = await readEntry(deps, data.entryId);
					const surfaces = entry === null ? [] : await corroborators(deps, entry);
					return { ...data, corroboratingSurfaces: surfaces, score: surfaces.length };
				},
				effect: async (context) => promote(context, context.record.key, context.moved.data),
				event: "memory.promotion.nominated",
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for (const row of await allRecords<PromotionData>(context, PROMOTION, { state: "NOMINATED" })) {
					await promote(context, row.key, row.data);
				}
				for (const row of await allRecords(context, PROMOTION, { state: "OBSERVED" })) {
					await context.features.act(PROMOTION, row.key, "nominate");
				}
				for (const row of await allRecords<PromotionData>(context, PROMOTION, { state: "PROMOTED" })) {
					const entry = await readEntry(context.deps, row.data.entryId);
					if (entry === null) continue;
					const cause = isForgotten(entry) ? "forgotten" : entry.superseded_by ? "superseded" : entry.needs_reverification ? "trust-drop" : null;
					if (cause !== null) await context.features.create(RETRACTION, { sourceEntryId: entry.id, cause });
				}
			},
		},
	});

	const causeHolds = async (deps: FeatureDeps, id: string, cause: PromotionTombstone["cause"]): Promise<string | null> => {
		const entry = await readEntry(deps, id);
		if (entry === null) return "the source entry is unknown";
		const holds = cause === "forgotten" ? isForgotten(entry) : cause === "superseded" ? Boolean(entry.superseded_by) : entry.needs_reverification;
		return holds ? null : `the source is not ${cause}`;
	};

	const retractAll = async (context: ServerContext, key: string, documents: readonly DocumentRef[]): Promise<void> => {
		for (const ref of documents) await removeDocument(plane, ref);
		const moved = await context.features.act(RETRACTION, key, "retracted");
		if (!moved.ok) await context.features.act(RETRACTION, key, "partial");
	};

	const stillThere = async (documents: readonly DocumentRef[]): Promise<string[]> => {
		const reads = await Promise.all(documents.map(async (ref) => ((await allGone(plane, [ref])) ? null : ref.bank)));
		return reads.filter((bank) => bank !== null);
	};

	const retraction = feature<RetractionData>({
		id: RETRACTION,
		create: creation<RetractionData, { sourceEntryId: string; cause: PromotionTombstone["cause"] }>({
			role: "surface",
			input: z.object({ sourceEntryId: ID, cause: z.enum(["superseded", "forgotten", "trust-drop"]) }),
			key: (input) => `${input.sourceEntryId}:${input.cause}`,
			guard: async ({ deps, features, input }) => {
				const promotions = await features.list(PROMOTION, { keyPrefix: `${input.sourceEntryId}:`, limit: 10 });
				return promotions.length === 0 ? "the entry was never promoted" : causeHolds(deps, input.sourceEntryId, input.cause);
			},
			data: async ({ deps, features, input }) => {
				const promotions = await features.list<PromotionData>(PROMOTION, { keyPrefix: `${input.sourceEntryId}:`, limit: 10 });
				const documents: DocumentRef[] = promotions.map((row) => ({ bank: row.data.toBank, documentId: row.data.documentId }));
				const entry = await readEntry(deps, input.sourceEntryId);
				// A subject document a successor now writes to holds the successor's text, not the old one.
				if (entry !== null && !(await sharedWithLiveEntry(deps, entry))) {
					for (const copy of entryCopies(plane, entry)) {
						if (copy.layer === "area" || copy.layer === "top") documents.push({ bank: copy.bank, documentId: copy.documentId });
					}
				}
				return { sourceEntryId: input.sourceEntryId, cause: input.cause, documents, retractedBanks: [], failedBanks: [] };
			},
			effect: async ({ record, features }) => {
				await features.act(RETRACTION, record.key, "retract");
			},
		}),
		actions: {
			retract: action<RetractionData, object>({
				from: ["CURRENT"],
				to: "RETRACTING",
				role: "surface",
				input: NO_INPUT,
				guard: ({ deps, record }) => causeHolds(deps, record.data.sourceEntryId, record.data.cause),
				effect: async (context) => retractAll(context, context.record.key, context.record.data.documents),
			}),
			retracted: action<RetractionData, object>({
				from: ["RETRACTING"],
				to: "RETRACTED",
				role: "server",
				input: NO_INPUT,
				guard: async ({ record }) => ((await allGone(plane, record.data.documents)) ? null : "a descendant document is not confirmed deleted"),
				data: ({ record }) => ({ ...record.data, retractedBanks: record.data.documents.map((ref) => ref.bank), failedBanks: [] }),
				event: "memory.promotion.retracted",
			}),
			partial: action<RetractionData, object>({
				from: ["RETRACTING"],
				to: "PARTIAL",
				role: "server",
				input: NO_INPUT,
				guard: async ({ record }) => ((await stillThere(record.data.documents)).length > 0 ? null : "every descendant is deleted"),
				data: async ({ record }) => {
					const failed = await stillThere(record.data.documents);
					return { ...record.data, failedBanks: failed, retractedBanks: record.data.documents.map((ref) => ref.bank).filter((bank) => !failed.includes(bank)) };
				},
				event: "memory.promotion.retract_failed",
			}),
			retry: action<RetractionData, object>({
				from: ["PARTIAL"],
				to: "RETRACTING",
				role: "operator",
				input: NO_INPUT,
				guard: ({ deps, record }) => (deps.now().getTime() - Date.parse(record.updatedAt) >= RETRY_AFTER_MS ? null : "the retry is not due"),
				effect: async (context) => retractAll(context, context.record.key, context.record.data.documents),
			}),
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for (const row of await allRecords<RetractionData>(context, RETRACTION, { state: "RETRACTING" })) {
					await retractAll(context, row.key, row.data.documents);
				}
				for (const row of await allRecords(context, RETRACTION, { state: ["CURRENT", "PARTIAL"] })) {
					await context.features.act(RETRACTION, row.key, row.state === "CURRENT" ? "retract" : "retry");
				}
			},
		},
	});

	return [promotion, retraction];
}
