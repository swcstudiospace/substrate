/** CF-MEMORY-13 and 14: summarising alike area members, and withdrawing a summary when a member changes. */
import { z } from "zod";
import { canonicalJson, sha256Hex } from "../../../../event.ts";
import { normalizeAssertion } from "../../../../memory-contradiction.ts";
import type { MemoryEntry } from "../../../../types.ts";
import { routeMemory } from "../../../bank-router.ts";
import { BANK_TREE, bankLineage, treeBankName } from "../../../bank-tree.ts";
import type { ConsolidatedSummary, ConsolidationJob } from "../../../catalogue/memory.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type ServerContext } from "../../../engine/types.ts";
import { allRecords, treeView } from "../common.ts";
import { BANK, ID, indexOf, inForce, message, NO_INPUT, putDocument, readDocument, readEntries, removeDocument, type Plane } from "./shared.ts";

const JOB = "CF-MEMORY-13";
const SUMMARY = "CF-MEMORY-14";
/** The smallest group worth a summary, and the fewest members one survives a change with. */
const MIN_GROUP = 3;
const MIN_REMAINING = 2;
/** Word overlap from which two members count as alike. */
const ALIKE = 0.3;

const membersHash = (ids: readonly string[]): string => sha256Hex(canonicalJson([...new Set(ids)].sort()));

function areaOf(plane: Plane, entry: MemoryEntry): string | null {
	const area = bankLineage(routeMemory(entry))[1];
	return area === undefined ? null : treeBankName(plane.prefix(), area);
}

/** The largest set of alike members sharing one scope and kind. */
function largestGroup(entries: readonly MemoryEntry[]): MemoryEntry[] {
	const words = new Map(entries.map((entry) => [entry.id, new Set(normalizeAssertion(entry.text).split(" "))]));
	const alike = (a: MemoryEntry, b: MemoryEntry): boolean => {
		const left = words.get(a.id) ?? new Set<string>();
		const right = words.get(b.id) ?? new Set<string>();
		let both = 0;
		for (const word of left) if (right.has(word)) both += 1;
		return both / (left.size + right.size - both || 1) >= ALIKE;
	};
	let best: MemoryEntry[] = [];
	for (const seed of entries) {
		const group = entries.filter((entry) => entry.scope === seed.scope && entry.kind === seed.kind && alike(seed, entry));
		if (group.length > best.length) best = group;
	}
	return best;
}

async function summaryItem(plane: Plane, summaryId: string, documentId: string, members: readonly MemoryEntry[]) {
	const ids = members.map((entry) => entry.id).sort();
	const body = await plane.summarise(members.map((entry) => ({ id: entry.id, text: entry.text })));
	return {
		content: `${body}\nSources: ${ids.join(", ")}`,
		context: `consolidated ${members.length} memories at ${members[0]?.scope ?? "global"}`,
		tags: ["summary"],
		metadata: { summary_id: summaryId, members: ids.join(","), members_hash: membersHash(ids), scope: members[0]?.scope ?? "global" },
		document_id: documentId,
	};
}

interface JobData extends ConsolidationJob {
	readonly summaryId: string;
	readonly documentId: string;
	/** The members chosen into the summary. */
	readonly grouped: readonly string[];
}

const JOB_INPUT = z.object({ areaBank: BANK, memberEntryIds: z.array(ID).min(1).max(50) });

export function consolidationModules(plane: Plane): FeatureModule[] {
	const members = async (context: ServerContext, areaBank: string, ids: readonly string[]): Promise<MemoryEntry[]> => {
		const view = await treeView(context);
		return (await readEntries(context.deps, ids))
			.filter(inForce)
			.filter((entry) => areaOf(plane, entry) === areaBank)
			.flatMap((entry) => view(entry) ?? []);
	};

	const summarisedIds = async (context: ServerContext, areaBank: string): Promise<Set<string>> => {
		const done = await allRecords<JobData>(context, JOB, { state: "SUMMARISED", keyPrefix: `${areaBank}:` });
		return new Set(done.flatMap((row) => row.data.grouped));
	};

	/** Retains the summary of the chosen group, or skips. An unavailable summariser or bank leaves the job for the sweep. */
	const finish = async (context: ServerContext, key: string, data: JobData): Promise<void> => {
		if (data.grouped.length < MIN_GROUP) {
			await context.features.act(JOB, key, "skip");
			return;
		}
		const group = await members(context, data.areaBank, data.grouped);
		const item = await summaryItem(plane, data.summaryId, data.documentId, group);
		if ((await putDocument(plane, data.areaBank, item)).ok) await context.features.act(JOB, key, "summarised");
	};

	/** The summariser is probed before the move so that an outage leaves the job QUEUED. */
	const unavailable = async (context: ServerContext, areaBank: string, ids: readonly string[]): Promise<string | null> => {
		const group = largestGroup(await members(context, areaBank, ids));
		if (group.length < MIN_GROUP) return null;
		try {
			await plane.summarise(group.map((entry) => ({ id: entry.id, text: entry.text })));
			return null;
		} catch (cause) {
			return `the summariser is unavailable: ${message(cause)}`;
		}
	};

	const newMembers = async (context: ServerContext, areaBank: string, known: readonly string[], since: string): Promise<string[]> => {
		const view = await treeView(context);
		const recent = await indexOf(context.deps).memoryEntriesRecent(500);
		return recent.filter((entry) => entry.created > since && !known.includes(entry.id) && view(entry) !== null && areaOf(plane, entry) === areaBank).map((entry) => entry.id);
	};

	const job = feature<JobData>({
		id: JOB,
		create: creation<JobData, z.infer<typeof JOB_INPUT>>({
			role: "operator",
			input: JOB_INPUT,
			key: (input) => `${input.areaBank}:${membersHash(input.memberEntryIds)}`,
			guard: ({ input }) => (BANK_TREE.some((node) => node.level === "area" && treeBankName(plane.prefix(), node.key) === input.areaBank) ? null : "areaBank is not an area bank"),
			data: ({ input }) => {
				const ids = [...new Set(input.memberEntryIds)].sort();
				const summaryId = `sum_${sha256Hex(`${input.areaBank}:${membersHash(ids)}`).slice(0, 24)}`;
				return { areaBank: input.areaBank, memberEntryIds: ids, membersHash: membersHash(ids), summaryId, documentId: `ct2_${summaryId}`, grouped: [] };
			},
			effect: async ({ record, features }) => {
				await features.act(JOB, record.key, "cluster");
			},
		}),
		actions: {
			cluster: action<JobData, object>({
				from: ["QUEUED"],
				to: "CLUSTERING",
				role: "operator",
				input: NO_INPUT,
				guard: async (context) => {
					const { areaBank, memberEntryIds } = context.record.data;
					const done = await summarisedIds(context, areaBank);
					if (memberEntryIds.every((id) => done.has(id))) return "the area bank has no new members";
					return unavailable(context, areaBank, memberEntryIds);
				},
				data: async (context) => {
					const { areaBank, memberEntryIds } = context.record.data;
					return { ...context.record.data, grouped: largestGroup(await members(context, areaBank, memberEntryIds)).map((entry) => entry.id).sort() };
				},
				effect: async (context) => finish(context, context.record.key, context.moved.data),
			}),
			summarised: action<JobData, object>({
				from: ["CLUSTERING"],
				to: "SUMMARISED",
				role: "server",
				input: NO_INPUT,
				guard: async ({ record }) => {
					if (record.data.grouped.length < MIN_GROUP) return "no group reaches the minimum size";
					const read = await readDocument(plane, { bank: record.data.areaBank, documentId: record.data.documentId });
					return read.ok && read.document !== null ? null : "the summary is not retained";
				},
				effect: async ({ record, features }) => {
					await features.create(SUMMARY, { summaryId: record.data.summaryId, areaBank: record.data.areaBank, memberEntryIds: record.data.grouped });
				},
				event: "memory.consolidation.summarised",
			}),
			skip: action<JobData, object>({
				from: ["CLUSTERING"],
				to: "SKIPPED",
				role: "server",
				input: NO_INPUT,
				guard: ({ record }) => (record.data.grouped.length < MIN_GROUP ? null : "a group qualifies"),
			}),
			requeue: action<JobData, object>({
				from: ["SKIPPED"],
				to: "QUEUED",
				role: "operator",
				input: NO_INPUT,
				guard: async (context) => {
					const { areaBank, memberEntryIds } = context.record.data;
					return (await newMembers(context, areaBank, memberEntryIds, context.record.updatedAt)).length > 0 ? null : "no new member arrived";
				},
				data: async (context) => {
					const { areaBank, memberEntryIds } = context.record.data;
					const ids = [...(await newMembers(context, areaBank, memberEntryIds, context.record.updatedAt)), ...memberEntryIds].slice(0, 50).sort();
					return { ...context.record.data, memberEntryIds: ids, membersHash: membersHash(ids), grouped: [] };
				},
				effect: async ({ record, features }) => {
					await features.act(JOB, record.key, "cluster");
				},
			}),
		},
		sweep: {
			everySeconds: 3600,
			run: async (context) => {
				for (const row of await allRecords<JobData>(context, JOB, { state: "CLUSTERING" })) await finish(context, row.key, row.data);
				for (const row of await allRecords(context, JOB, { state: ["QUEUED", "SKIPPED"] })) {
					await context.features.act(JOB, row.key, row.state === "QUEUED" ? "cluster" : "requeue");
				}
				const areas = new Map<string, MemoryEntry[]>();
				const view = await treeView(context);
				for (const held of await indexOf(context.deps).memoryEntriesRecent(500)) {
					const entry = view(held);
					if (entry === null) continue;
					const area = areaOf(plane, held);
					if (area === null) continue;
					const list = areas.get(area);
					if (list === undefined) areas.set(area, [entry]);
					else list.push(entry);
				}
				for (const [areaBank, entries] of areas) {
					const done = await summarisedIds(context, areaBank);
					const group = largestGroup(entries.filter((entry) => !done.has(entry.id)));
					if (group.length >= MIN_GROUP) await context.features.create(JOB, { areaBank, memberEntryIds: group.slice(0, 50).map((entry) => entry.id) });
				}
			},
		},
	});

	return [job, stalenessModule(plane)];
}

interface SummaryData extends ConsolidatedSummary {
	readonly areaBank: string;
	readonly documentId: string;
	readonly memberEntryIds: readonly string[];
}

function stalenessModule(plane: Plane): FeatureModule {
	const changed = async (deps: FeatureDeps, ids: readonly string[]): Promise<string[]> => {
		const rows = await readEntries(deps, ids);
		return ids.filter((_, at) => !inForce(rows[at] ?? null));
	};
	/** The members a summary in a tree bank may still be written from. */
	const live = async (context: ServerContext, ids: readonly string[]): Promise<MemoryEntry[]> => {
		const view = await treeView(context);
		return (await readEntries(context.deps, ids)).filter(inForce).flatMap((entry) => view(entry) ?? []);
	};

	const rebuild = async (context: ServerContext, key: string, data: SummaryData): Promise<void> => {
		const members = await live(context, data.memberEntryIds);
		if (members.length === 0) return;
		let item: Awaited<ReturnType<typeof summaryItem>>;
		try {
			item = await summaryItem(plane, data.summaryId, data.documentId, members);
		} catch (cause) {
			process.stderr.write(`[substrate] memory summary ${data.summaryId}: ${message(cause)}\n`);
			return;
		}
		if ((await putDocument(plane, data.areaBank, item)).ok) await context.features.act(SUMMARY, key, "refresh", { memberEntryIds: members.map((entry) => entry.id) });
	};

	const input = z.object({ summaryId: ID, areaBank: BANK, memberEntryIds: z.array(ID).min(1).max(50) });
	return feature<SummaryData>({
		id: SUMMARY,
		create: creation<SummaryData, z.infer<typeof input>>({
			role: "operator",
			input,
			key: (value) => `${value.summaryId}:${membersHash(value.memberEntryIds)}`,
			guard: async ({ input: value }) => {
				const read = await readDocument(plane, { bank: value.areaBank, documentId: `ct2_${value.summaryId}` });
				return read.ok && read.document !== null ? null : "no retained summary with that id";
			},
			data: ({ input: value }) => ({ ...value, documentId: `ct2_${value.summaryId}`, membersHash: membersHash(value.memberEntryIds), staleMemberIds: [] }),
		}),
		actions: {
			invalidate: action<SummaryData, object>({
				from: ["FRESH"],
				to: "STALE",
				role: "surface",
				input: NO_INPUT,
				guard: async ({ deps, record }) => ((await changed(deps, record.data.memberEntryIds)).length > 0 ? null : "no member changed"),
				data: async ({ deps, record }) => ({ ...record.data, staleMemberIds: await changed(deps, record.data.memberEntryIds) }),
				event: "memory.consolidation.stale",
			}),
			rebuild: action<SummaryData, object>({
				from: ["STALE"],
				to: "REBUILDING",
				role: "surface",
				input: NO_INPUT,
				guard: async (context) => ((await live(context, context.record.data.memberEntryIds)).length >= MIN_REMAINING ? null : "too few members remain"),
				effect: async (context) => rebuild(context, context.record.key, context.record.data),
			}),
			withdraw: action<SummaryData, object>({
				from: ["STALE"],
				to: "WITHDRAWN",
				role: "surface",
				input: NO_INPUT,
				guard: async (context) => ((await live(context, context.record.data.memberEntryIds)).length < MIN_REMAINING ? null : "enough members remain"),
				effect: async ({ record }) => {
					await removeDocument(plane, { bank: record.data.areaBank, documentId: record.data.documentId });
				},
				event: "memory.consolidation.withdrawn",
			}),
			refresh: action<SummaryData, { memberEntryIds: string[] }>({
				from: ["REBUILDING"],
				to: "FRESH",
				role: "server",
				input: z.object({ memberEntryIds: z.array(ID).min(1).max(50) }),
				guard: async ({ record, input: value }) => {
					const read = await readDocument(plane, { bank: record.data.areaBank, documentId: record.data.documentId });
					return read.ok && read.document?.metadata["members_hash"] === membersHash(value.memberEntryIds) ? null : "the new summary is not retained";
				},
				data: ({ record, input: value }) => ({ ...record.data, memberEntryIds: value.memberEntryIds, membersHash: membersHash(value.memberEntryIds), staleMemberIds: [] }),
				// A member that changed while the summary was rebuilt makes it stale again.
				effect: async ({ record, features }) => {
					await features.act(SUMMARY, record.key, "invalidate");
				},
			}),
		},
		observe: {
			wants: (event) => event.payload["action"] === "memory.forget",
			handle: async (_event, context) => {
				for (const row of await allRecords(context, SUMMARY, { state: "FRESH" })) await context.features.act(SUMMARY, row.key, "invalidate");
			},
		},
		sweep: {
			everySeconds: 60,
			run: async (context) => {
				for (const row of await allRecords<SummaryData>(context, SUMMARY, { state: "REBUILDING" })) await rebuild(context, row.key, row.data);
				for (const row of await allRecords(context, SUMMARY, { state: "STALE" })) {
					const withdrawn = await context.features.act(SUMMARY, row.key, "withdraw");
					if (!withdrawn.ok) await context.features.act(SUMMARY, row.key, "rebuild");
				}
				for (const row of await allRecords(context, SUMMARY, { state: "FRESH" })) await context.features.act(SUMMARY, row.key, "invalidate");
			},
		},
	});
}
