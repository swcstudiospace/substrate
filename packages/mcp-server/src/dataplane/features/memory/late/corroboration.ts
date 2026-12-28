/** CF-MEMORY-16: how many independent surfaces assert one claim, from the governed entries each wrote. */
import { z } from "zod";
import type { CorroborationRecord } from "../../../catalogue/memory.ts";
import { action, creation, feature, query, type FeatureRecord, type ServerContext } from "../../../engine/types.ts";
import { MEMORY_KINDS } from "../../../../types.ts";
import { allRecords } from "../common.ts";
import { isRetired, NO_INDEX, requireIndex, shortHash, textHash } from "./shared.ts";

const ID = "CF-MEMORY-16";

interface AssertionData {
	readonly claimKey: string;
	readonly source: string;
	readonly entryId: string;
	readonly textSha256: string;
	/** What the entry says it was derived from. */
	readonly sourceEvent: string | null;
}

type Standing = CorroborationRecord & { readonly state: "SINGLE" | "CORROBORATED" | "CONTESTED"; readonly records: readonly FeatureRecord<AssertionData>[] };

/**
 * The words of the first assertion still in force are the claim; other words dissent. An assertion whose entry is
 * superseded or forgotten counts for neither side. A source adds itself only with a source event of its own: one that
 * cites another assertion's entry, in force or not and whatever the order they were asserted in, or an event already
 * counted, is a copy. Assertions made in the same millisecond are taken in entry-id order.
 */
async function standing(context: ServerContext, claimKey: string): Promise<Standing> {
	const index = requireIndex(context.deps);
	const records = (await allRecords<AssertionData>(context, ID, { keyPrefix: `${shortHash(claimKey)}|` })).sort(
		(a, b) => a.createdAt.localeCompare(b.createdAt) || a.data.entryId.localeCompare(b.data.entryId),
	);
	const entryIds = new Set(records.map((record) => record.data.entryId));
	const sources: string[] = [];
	const contradicting: string[] = [];
	const seen = new Set<string>();
	let established: string | undefined;
	for (const { data } of records) {
		const entry = await index.readEntry(data.entryId);
		if (entry === null || isRetired(entry)) continue;
		established ??= data.textSha256;
		if (data.textSha256 !== established) {
			if (!contradicting.includes(data.source)) contradicting.push(data.source);
			continue;
		}
		const copy = data.sourceEvent !== null && data.sourceEvent !== data.entryId && entryIds.has(data.sourceEvent);
		const independent = !copy && !sources.includes(data.source) && (sources.length === 0 || (data.sourceEvent !== null && !seen.has(data.sourceEvent)));
		if (independent) sources.push(data.source);
		if (data.sourceEvent !== null) seen.add(data.sourceEvent);
	}
	const state = contradicting.length > 0 ? "CONTESTED" : sources.length >= 2 ? "CORROBORATED" : "SINGLE";
	return { claimKey, independentSources: sources, contradictingSources: contradicting, state, records };
}

async function apply(context: ServerContext, claimKey: string): Promise<void> {
	const claim = await standing(context, claimKey);
	for (const record of claim.records) {
		if (claim.state === "CONTESTED" && record.state !== "CONTESTED") await context.features.act(ID, record.key, "contest");
		else if (claim.state === "CORROBORATED" && record.state === "SINGLE") await context.features.act(ID, record.key, "corroborate");
		else if (claim.state === "CORROBORATED" && record.state === "CONTESTED") await context.features.act(ID, record.key, "settle");
	}
}

const inState = (wanted: Standing["state"], reason: string) => async (context: ServerContext & { readonly record: FeatureRecord<AssertionData> }) =>
	(await standing(context, context.record.data.claimKey)).state === wanted ? null : reason;

const move = (from: readonly string[], to: Standing["state"], reason: string, event: string) =>
	action<AssertionData, unknown>({ from, to, role: "server", input: z.unknown(), guard: inState(to, reason), event });

export const corroborationModule = feature<AssertionData>({
	id: ID,
	create: creation({
		role: "surface",
		input: z.object({ scope: z.string().min(1).max(200), kind: z.enum(MEMORY_KINDS), subject: z.string().min(1).max(200), entryId: z.string().min(1).max(128) }),
		// One record per source and entry, so a source's later words are counted beside its earlier ones.
		key: (input, actor) => `${shortHash(`${input.scope}|${input.kind}|${input.subject}`)}|${actor.surface}|${shortHash(input.entryId)}`,
		guard: async ({ input, actor, deps }) => {
			if (deps.substrate.index === null) return NO_INDEX;
			const entry = await deps.substrate.index.readEntry(input.entryId);
			if (entry === null) return "no such memory entry";
			if (entry.writer !== actor.surface) return "a source is the authenticated writer of its own entry";
			return entry.scope === input.scope && entry.kind === input.kind && entry.subject === input.subject ? null : "the entry does not assert this claim";
		},
		data: async ({ input, actor, deps }) => {
			const entry = await requireIndex(deps).readEntry(input.entryId);
			if (entry === null) throw new Error("the entry vanished between guard and write");
			return { claimKey: `${input.scope}|${input.kind}|${input.subject}`, source: actor.surface, entryId: entry.id, textSha256: textHash(entry.text), sourceEvent: entry.source_event ?? null };
		},
		effect: (context) => apply(context, context.record.data.claimKey),
	}),
	actions: {
		corroborate: move(["SINGLE"], "CORROBORATED", "no second independent source asserts the claim", "memory.claim.corroborated"),
		contest: move(["SINGLE", "CORROBORATED"], "CONTESTED", "no source asserts otherwise", "memory.claim.contested"),
		settle: move(["CONTESTED"], "CORROBORATED", "the dissent is still in force", "memory.claim.corroborated"),
	},
	queries: {
		recall: query({
			role: "surface",
			input: z.object({ scope: z.string().min(1).max(200), kind: z.enum(MEMORY_KINDS), subject: z.string().min(1).max(200) }),
			run: async (context) => {
				const claim = await standing(context, `${context.input.scope}|${context.input.kind}|${context.input.subject}`).catch(() => null);
				// An uncounted claim is SINGLE.
				return claim === null ? { state: "SINGLE", sources: [], contradicting: [] } : { state: claim.state, sources: claim.independentSources, contradicting: claim.contradictingSources };
			},
		}),
	},
	sweep: {
		everySeconds: 600,
		run: async (context) => {
			const contested = await allRecords<AssertionData>(context, ID, { state: "CONTESTED" });
			for (const claimKey of new Set(contested.map((record) => record.data.claimKey))) await apply(context, claimKey);
		},
	},
});
