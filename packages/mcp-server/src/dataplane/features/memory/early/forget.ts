/** CF-MEMORY-10 and 11: forgetting every copy of an entry, then probing recall until none surfaces. */
import { z } from "zod";
import { formationKey } from "../../../../anda/formation.ts";
import { SHARED_SPACE, spaceForSurface } from "../../../../anda/port.ts";
import { entryState, planDigest, planEntry, type PlanEntry } from "../../../../governed-forget.ts";
import { isForgetMarker } from "../../../../memory-forget.ts";
import { recallBank } from "../../../../planes/hindsight.ts";
import type { MemoryEntry, Surface } from "../../../../types.ts";
import { BANK_TREE, treeBankName } from "../../../bank-tree.ts";
import type { ForgetCoverage, ForgetProbe } from "../../../catalogue/memory.ts";
import { action, creation, feature, query, type FeatureDeps, type FeatureModule, type ServerContext } from "../../../engine/types.ts";
import { allRecords } from "../common.ts";
import { BANK, DOCUMENT_ID, entryCopies, ID, indexOf, inForce, message, NO_INPUT, readDocument, readEntries, readEntry, removeDocument, sharedWithLiveEntry, type Plane } from "./shared.ts";

const FORGET = "CF-MEMORY-10";
const PROBE = "CF-MEMORY-11";
/** A commit whose process died is re-run after this long. */
const STUCK_MS = 120_000;

interface Copy {
	readonly entryId: string;
	readonly layer: "surface" | "leaf" | "area" | "top" | "summary";
	readonly bank: string;
	readonly documentId: string;
}

interface Assertion {
	readonly space: string;
	readonly assertionId: string;
}

export interface LayerReceipt {
	readonly entryId: string;
	readonly layer: "index" | "anda" | "anda-brain" | "warehouse" | Copy["layer"];
	readonly bank?: string | undefined;
	readonly reached: boolean;
	readonly detail?: string | undefined;
}

interface JobData {
	readonly entryIds: readonly string[];
	readonly planDigest: string;
	readonly andaAssertions: readonly Assertion[];
	readonly copies: readonly Copy[];
	readonly layers: ReadonlyArray<LayerReceipt | (ForgetCoverage & { readonly bank?: string })>;
	/** Stores the substrate holds no client for; their copies are not claimed forgotten. */
	readonly notReached: readonly string[];
}

/** Letters and numbers of any script, lowercased and single-spaced; "" for text that holds neither. */
const words = (text: string): string => text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
/** Whether `needle` occurs in `haystack` as whole words; an entry with no words is held by nothing. */
const holds = (haystack: string, needle: string): boolean => needle !== "" && ` ${haystack} `.includes(` ${needle} `);
/** The documents the job itself wrote off: its copies, but for a subject document a live entry may now own. */
const ownCopies = (data: JobData): Set<string> => new Set(data.copies.filter((copy) => !copy.documentId.includes("subj_")).map((copy) => `${copy.bank}/${copy.documentId}`));

const IDS = z.array(ID).min(1).max(50);
const ASSERTIONS = z.array(z.object({ space: ID, assertionId: ID })).max(50).default([]);
const JOB_INPUT = z.object({ entryIds: IDS, planDigest: z.string().regex(/^[0-9a-f]{64}$/), andaAssertions: ASSERTIONS });
const LAYER = z.object({
	entryId: ID,
	layer: z.enum(["index", "surface", "leaf", "area", "top", "summary", "anda", "anda-brain", "warehouse"]),
	bank: z.string().max(63).optional(),
	reached: z.boolean(),
	detail: z.string().max(300).optional(),
});
const LAYERS = z.object({ layers: z.array(LAYER).max(1000) });
type Layers = z.infer<typeof LAYERS>;

async function plan(deps: FeatureDeps, ids: readonly string[]): Promise<{ digest: string; entries: PlanEntry[] }> {
	const sorted = [...new Set(ids)].sort();
	const rows = await readEntries(deps, sorted);
	const entries = sorted.map((id, at) => planEntry(id, rows[at] ?? null, isForgetMarker));
	return { digest: planDigest(entries), entries };
}

async function copiesOf(plane: Plane, context: ServerContext, ids: readonly string[]): Promise<Copy[]> {
	const found = new Map<string, Copy>();
	const add = (copy: Copy): void => {
		const key = `${copy.bank}/${copy.documentId}`;
		if (!found.has(key)) found.set(key, copy);
	};
	const summaries = await allRecords<{ areaBank: string; documentId: string; memberEntryIds: string[] }>(context, "CF-MEMORY-14", { state: ["FRESH", "STALE", "REBUILDING"] });
	for (const id of ids) {
		const entry = await readEntry(context.deps, id);
		if (entry === null) continue;
		for (const copy of entryCopies(plane, entry)) add({ entryId: id, ...copy });
		const promoted = await context.features.list<{ toBank: string; documentId: string }>("CF-MEMORY-02", { keyPrefix: `${id}:`, limit: 10 });
		for (const row of promoted) add({ entryId: id, layer: "area", bank: row.data.toBank, documentId: row.data.documentId });
		const delivered = [
			...(await allRecords<{ bank: string; documentId: string }>(context, "CF-MEMORY-08", { keyPrefix: `${id}:` })),
			...(await allRecords<{ bank: string; documentId: string }>(context, "CF-MEMORY-09", { keyPrefix: `${id}:` })),
		];
		for (const row of delivered) add({ entryId: id, layer: "leaf", bank: row.data.bank, documentId: row.data.documentId });
		for (const row of summaries) {
			if (row.data.memberEntryIds.includes(id)) add({ entryId: id, layer: "summary", bank: row.data.areaBank, documentId: row.data.documentId });
		}
	}
	return [...found.values()];
}

/** A document another live entry also writes to is left in place. */
async function shared(deps: FeatureDeps, copy: Copy, entry: MemoryEntry): Promise<boolean> {
	if (copy.layer === "summary" || !copy.documentId.includes("subj_")) return false;
	return copy.layer === "surface" ? indexOf(deps).memoryDocumentShared(entry) : sharedWithLiveEntry(deps, entry);
}

async function andaReceipt(deps: FeatureDeps, entry: MemoryEntry): Promise<LayerReceipt> {
	const text = words(entry.text);
	const base = { entryId: entry.id, layer: "anda" as const };
	const own = spaceForSurface(String(entry.writer));
	for (const space of own === null ? [SHARED_SPACE] : [SHARED_SPACE, own]) {
		const recalled = await deps.substrate.andaPort().recall({ space, query: entry.text.slice(0, 500) });
		if (!recalled.ok) {
			if (recalled.reason === "not-configured") return { ...base, reached: true, detail: "Anda is not configured" };
			return { ...base, reached: false, detail: `Anda ${recalled.reason}` };
		}
		// Brain hits are `<type>: <name>` lines no assertion id reaches; `brainReceipt` covers the Brain.
		if (recalled.value.hits.some((hit) => !hit.provenance?.startsWith("anda-brain:") && holds(words(hit.text), text))) {
			return { ...base, reached: false, detail: `Anda still holds it in ${space}: retry with its assertion id` };
		}
	}
	return { ...base, reached: true };
}

/** Erase the entry's mirrored observation from the Anda Brain; undefined when no Brain is configured. */
async function brainReceipt(deps: FeatureDeps, entry: MemoryEntry, prior: JobData["layers"]): Promise<LayerReceipt | undefined> {
	const port = deps.substrate.andaPort();
	if (port.forgetObservation === undefined) return undefined;
	const base = { entryId: entry.id, layer: "anda-brain" as const };
	const space = spaceForSurface(String(entry.writer));
	// A writer with no space was never observed.
	if (space === null) return { ...base, reached: true };
	const forgotten = await port.forgetObservation({ space, text: entry.text, actor: String(entry.writer), idempotencyKey: formationKey(entry.id) });
	// Text past the plane's bounds was never mirrored.
	if (!forgotten.ok) return forgotten.reason === "input-refused" ? { ...base, reached: true } : { ...base, reached: false, detail: `Anda Brain ${forgotten.reason}` };
	switch (forgotten.value.state) {
		case "erased":
			return { ...base, reached: true };
		case "busy":
			return { ...base, reached: false, detail: "the Anda Brain is still forming: retry when it is idle" };
		case "unverified":
			return { ...base, reached: false, detail: "the Anda Brain erased the source but may still hold what it formed from it" };
		case "excluded": {
			// Its outcome cannot be read back, so an earlier run's answer for this entry stands.
			const earlier = prior.find((layer): layer is LayerReceipt => layer.entryId === entry.id && layer.layer === "anda-brain");
			return earlier ?? { ...base, reached: true, detail: "an earlier forget excluded it; not checked again" };
		}
	}
}

async function warehouseReceipt(deps: FeatureDeps, entry: MemoryEntry): Promise<LayerReceipt> {
	const base = { entryId: entry.id, layer: "warehouse" as const };
	const found = await deps.substrate.warehouseSearch({ query: entry.text.slice(0, 200) });
	if (found.state === "unconfigured") return { ...base, reached: true, detail: "no warehouse" };
	if (found.state !== "ok") return { ...base, reached: false, detail: "the warehouse is unreachable" };
	const text = words(entry.text);
	const held = found.hits.some((hit) => holds(words(JSON.stringify(hit)), text));
	return held ? { ...base, reached: false, detail: "warehouse rows still hold the text; the substrate has no warehouse delete" } : { ...base, reached: true };
}

const SPOKEN: Readonly<Record<string, string>> = { index: "the index", anda: "Anda", "anda-brain": "the Anda Brain", warehouse: "the warehouse" };

export function forgetModules(plane: Plane): FeatureModule[] {
	/** Index mark first so serving stops, then every copy, then a read back of each layer. */
	const apply = async (context: ServerContext, key: string, data: JobData, surface: Surface): Promise<void> => {
		const { deps } = context;
		try {
			await deps.substrate.memoryForget({ reason: "operator", entry_ids: [...data.entryIds], actor: "human" }, { surface });
		} catch (cause) {
			process.stderr.write(`[substrate] memory forget ${key}: ${message(cause)}\n`);
		}
		for (const assertion of data.andaAssertions) await deps.substrate.andaPort().forget({ ...assertion, dryRun: false });
		const entries = new Map((await readEntries(deps, data.entryIds)).flatMap((entry) => (entry === null ? [] : [[entry.id, entry] as const])));
		const layers: LayerReceipt[] = [];
		for (const id of data.entryIds) {
			const entry = entries.get(id);
			const state = entryState(entry ?? null, isForgetMarker);
			layers.push({ entryId: id, layer: "index", reached: state !== "in-force", ...(state === "in-force" ? { detail: "the index mark failed" } : {}) });
		}
		for (const copy of data.copies) {
			const entry = entries.get(copy.entryId);
			const base = { entryId: copy.entryId, layer: copy.layer, bank: copy.bank };
			if (entry !== undefined && (await shared(deps, copy, entry))) {
				layers.push({ ...base, reached: true, detail: "the document now holds a live entry" });
				continue;
			}
			await removeDocument(plane, copy);
			const read = await readDocument(plane, copy);
			if (read.ok && read.document === null) layers.push({ ...base, reached: true });
			else layers.push({ ...base, reached: false, detail: read.ok ? "the document is still there" : read.reason });
		}
		for (const entry of entries.values()) {
			layers.push(await andaReceipt(deps, entry), await warehouseReceipt(deps, entry));
			const brain = await brainReceipt(deps, entry, data.layers);
			if (brain !== undefined) layers.push(brain);
		}
		await context.features.act(FORGET, key, layers.every((layer) => layer.reached) ? "complete" : "incomplete", { layers });
	};

	const job = feature<JobData>({
		id: FORGET,
		create: creation<JobData, z.infer<typeof JOB_INPUT>>({
			role: "operator",
			input: JOB_INPUT,
			key: (input) => input.planDigest,
			guard: async ({ deps, input }) => ((await plan(deps, input.entryIds)).digest === input.planDigest ? null : "stale-plan: the selection does not match the digest"),
			data: async (context) => ({
				entryIds: [...new Set(context.input.entryIds)].sort(),
				planDigest: context.input.planDigest,
				andaAssertions: context.input.andaAssertions,
				copies: await copiesOf(plane, context, context.input.entryIds),
				layers: [],
				notReached: ["claude-mem", "context-window"],
			}),
		}),
		actions: {
			commit: action<JobData, { planDigest: string }>({
				from: ["PLANNED"],
				to: "APPLYING",
				role: "operator",
				input: z.object({ planDigest: z.string().max(64) }),
				guard: async ({ deps, record, input }) => {
					if (input.planDigest !== record.data.planDigest) return "stale-plan: that is not this job's plan digest";
					return (await plan(deps, record.data.entryIds)).digest === input.planDigest ? null : "stale-plan: the selection changed since the plan; nothing was forgotten";
				},
				// Copies made since the plan (a promotion, a delivery) are taken too.
				data: async (context) => ({ ...context.record.data, copies: await copiesOf(plane, context, context.record.data.entryIds) }),
				effect: async (context) => apply(context, context.record.key, context.moved.data, context.actor.surface),
				event: "memory.forget.layer",
			}),
			complete: action<JobData, Layers>({
				from: ["APPLYING"],
				to: "COMPLETE",
				role: "server",
				input: LAYERS,
				guard: ({ input }) => (input.layers.every((layer) => layer.reached) ? null : "a layer did not acknowledge"),
				data: ({ record, input }) => ({ ...record.data, layers: input.layers }),
				effect: async ({ record, features }) => {
					await features.create(PROBE, { jobKey: record.key, round: 1 });
				},
				event: "memory.forget.complete",
			}),
			incomplete: action<JobData, Layers>({
				from: ["APPLYING"],
				to: "INCOMPLETE",
				role: "server",
				input: LAYERS,
				guard: ({ input }) => (input.layers.some((layer) => !layer.reached) ? null : "every layer acknowledged"),
				data: ({ record, input }) => ({ ...record.data, layers: input.layers.map((layer) => (layer.reached ? layer : { ...layer, detail: layer.detail ?? `${SPOKEN[layer.layer] ?? layer.bank} was not reached` })) }),
				event: "memory.forget.layer",
			}),
			retry: action<JobData, { andaAssertions?: Assertion[] | undefined }>({
				from: ["INCOMPLETE"],
				to: "APPLYING",
				role: "operator",
				input: z.object({ andaAssertions: ASSERTIONS.optional() }).default({}),
				data: ({ record, input }) => (input.andaAssertions === undefined ? record.data : { ...record.data, andaAssertions: input.andaAssertions }),
				effect: async (context) => apply(context, context.record.key, context.moved.data, context.actor.surface),
			}),
		},
		queries: {
			plan: query<{ entryIds: string[] }>({
				role: "operator",
				input: z.object({ entryIds: IDS }),
				run: async (context) => {
					const planned = await plan(context.deps, context.input.entryIds);
					return { planDigest: planned.digest, entries: planned.entries, copies: await copiesOf(plane, context, context.input.entryIds) };
				},
			}),
		},
		sweep: {
			everySeconds: 120,
			run: async (context) => {
				for (const row of await allRecords<JobData>(context, FORGET, { state: "APPLYING" })) {
					if (context.deps.now().getTime() - Date.parse(row.updatedAt) >= STUCK_MS) await apply(context, row.key, row.data, row.owner);
				}
			},
		},
	});

	return [job, probeModule(plane)];
}

interface ProbeData extends Pick<ForgetProbe, "leakedBanks"> {
	readonly jobKey: string;
	readonly round: number;
	readonly entryIds: readonly string[];
	readonly leaks: ReadonlyArray<{ readonly bank: string; readonly documentId: string }>;
	/** Banks that did not answer; while any remain the job is not clean. */
	readonly unprobed: readonly string[];
}

const PROBE_INPUT = z.object({ jobKey: ID, round: z.number().int().min(1).max(20) });
const PROBED = z.object({ leaks: z.array(z.object({ bank: BANK, documentId: DOCUMENT_ID })).max(200), unprobed: z.array(BANK).max(200) });
type Probed = z.infer<typeof PROBED>;

function probeModule(plane: Plane): FeatureModule {
	/** Every bank that could surface the content: the whole tree, the copies' banks and the writers' banks. */
	const probe = async (context: ServerContext, key: string, data: ProbeData): Promise<void> => {
		const config = plane.config();
		if (config === null) return;
		const job = await context.features.get<JobData>(FORGET, data.jobKey);
		if (job === null) return;
		const entries = (await readEntries(context.deps, data.entryIds)).flatMap((entry) => (entry === null ? [] : [entry]));
		const banks = new Set([...BANK_TREE.map((node) => treeBankName(plane.prefix(), node.key)), ...job.data.copies.map((copy) => copy.bank), ...entries.map((entry) => `${plane.prefix()}${entry.writer}`)]);
		const copies = ownCopies(job.data);
		const leaks: Probed["leaks"] = [];
		const unprobed: string[] = [];
		for (const bank of banks) {
			for (const entry of entries) {
				const text = words(entry.text);
				const got = await recallBank(config, bank, { query: entry.text.slice(0, 500), keep: (hit) => copies.has(`${bank}/${hit.document_id}`) || (text !== "" && words(hit.text) === text) }, plane.fetch);
				if (!got.ok) {
					// A bank that does not exist holds nothing.
					if (got.error.status !== 404) unprobed.push(bank);
					break;
				}
				for (const hit of got.value) {
					const documentId = hit.document_id ?? hit.id;
					// The same words written by a live entry outside the job are that entry's own memory.
					const owner = hit.metadata["entry_id"];
					if (!copies.has(`${bank}/${documentId}`) && typeof owner === "string" && !data.entryIds.includes(owner) && inForce(await readEntry(context.deps, owner))) continue;
					if (leaks.length < 200 && !leaks.some((leak) => leak.bank === bank && leak.documentId === documentId)) leaks.push({ bank, documentId });
				}
			}
		}
		if (leaks.length > 0) await context.features.act(PROBE, key, "leaked", { leaks, unprobed });
		else if (unprobed.length === 0) await context.features.act(PROBE, key, "clean", { leaks, unprobed });
	};

	return feature<ProbeData>({
		id: PROBE,
		create: creation<ProbeData, z.infer<typeof PROBE_INPUT>>({
			role: "operator",
			input: PROBE_INPUT,
			key: (input) => `${input.jobKey}:${input.round}`,
			guard: async ({ features, input }) => ((await features.get(FORGET, input.jobKey)) === null ? "no such forget job" : null),
			data: async ({ features, input }) => {
				const job = await features.get<JobData>(FORGET, input.jobKey);
				return { ...input, entryIds: job?.data.entryIds ?? [], leaks: [], unprobed: [], leakedBanks: [] };
			},
			effect: async ({ record, features }) => {
				await features.act(PROBE, record.key, "probe");
			},
		}),
		actions: {
			probe: action<ProbeData, object>({
				from: ["SCHEDULED"],
				to: "PROBING",
				role: "operator",
				input: NO_INPUT,
				guard: async ({ features, record }) => ((await features.get(FORGET, record.data.jobKey))?.state === "COMPLETE" ? null : "the forget job has not completed"),
				effect: async (context) => probe(context, context.record.key, context.record.data),
			}),
			clean: action<ProbeData, Probed>({
				from: ["PROBING"],
				to: "CLEAN",
				role: "server",
				input: PROBED,
				guard: ({ input }) => (input.leaks.length === 0 && input.unprobed.length === 0 ? null : "a query returned the content or a bank did not answer"),
				data: ({ record }) => ({ ...record.data, leaks: [], unprobed: [], leakedBanks: [] }),
				event: "memory.forget.verified",
			}),
			leaked: action<ProbeData, Probed>({
				from: ["PROBING"],
				to: "LEAKED",
				role: "server",
				input: PROBED,
				guard: ({ input }) => (input.leaks.length > 0 ? null : "no bank returned the content"),
				data: ({ record, input }) => ({ ...record.data, leaks: input.leaks, unprobed: input.unprobed, leakedBanks: [...new Set(input.leaks.map((leak) => leak.bank))] }),
				event: "memory.forget.leaked",
			}),
			reschedule: action<ProbeData, object>({
				from: ["LEAKED"],
				to: "SCHEDULED",
				role: "operator",
				input: NO_INPUT,
				guard: async ({ record }) => {
					for (const leak of record.data.leaks) {
						const read = await readDocument(plane, leak);
						if (!read.ok || read.document !== null) return `the leaked document in ${leak.bank} is not deleted`;
					}
					return null;
				},
			}),
		},
		queries: {
			results: query<{ jobKey: string }>({
				role: "operator",
				input: z.object({ jobKey: ID }),
				run: async ({ features, input }) => (await features.list<ProbeData>(PROBE, { keyPrefix: `${input.jobKey}:`, limit: 20 })).map((row) => ({ state: row.state, ...row.data })),
			}),
		},
		sweep: {
			everySeconds: 120,
			run: async (context) => {
				for (const row of await allRecords<ProbeData>(context, PROBE, { state: "PROBING" })) await probe(context, row.key, row.data);
				for (const row of await allRecords(context, PROBE, { state: "SCHEDULED" })) await context.features.act(PROBE, row.key, "probe");
				for (const row of await allRecords<ProbeData>(context, PROBE, { state: "LEAKED" })) {
					// Only the job's own copies are deleted here; any other leak stays LEAKED until an operator removes it.
					const job = await context.features.get<JobData>(FORGET, row.data.jobKey);
					const copies = job === null ? new Set<string>() : ownCopies(job.data);
					for (const leak of row.data.leaks) {
						if (copies.has(`${leak.bank}/${leak.documentId}`)) await removeDocument(plane, leak);
					}
					await context.features.act(PROBE, row.key, "reschedule");
				}
			},
		},
	});
}
