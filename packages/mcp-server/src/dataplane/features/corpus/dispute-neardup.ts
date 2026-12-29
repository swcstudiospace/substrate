/** CF-CORPUS-08 version-bound stale and wrong report disputes and CF-CORPUS-10 near-duplicate adjudication. */
import { CORPUS_PROTOCOL, DEFAULT_NEARDUP_THRESHOLD, MAX_NEARDUP_TEXT_CHARS, type FeedbackCounts } from "@substrate/corpus";
import { z } from "zod";
import type { Surface } from "../../../types.ts";
import type { CorpusDisputeRuling, CorpusDocDispute, CorpusNearDuplicate } from "../../catalogue/corpus.ts";
import { action, creation, feature, walkRecords, type Actor, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { Empty, RepoName, Sha256Hex, SurfaceName } from "../core/shared.ts";
import { activeRow, docKey, grantedTo, hostOf, NO_CORPUS, Note, operatorOnly, Path, short, type CorpusHost } from "./host.ts";

export const DISPUTE = "CF-CORPUS-08";
export const NEARDUP = "CF-CORPUS-10";

export interface DisputeData extends CorpusDocDispute {
	readonly ruling?: Pick<CorpusDisputeRuling, "ruling" | "decidedBy" | "note">;
}

const DisputeInput = z.strictObject({ repo: RepoName, path: Path, verdict: z.enum(["stale", "wrong"]), reporter: SurfaceName });
type DisputeInput = z.infer<typeof DisputeInput>;

export const disputePrefix = (repo: string, path: string): string => `${short(repo, path)}|`;
export const disputeKey = (repo: string, path: string, sha256: string, verdict: string): string => `${disputePrefix(repo, path)}${sha256}|${verdict}`;

const Ruling = z.strictObject({ note: Note.default("") });
type Ruling = z.infer<typeof Ruling>;

/** No ruling on a report the actor made, whether the record lists it or only the feedback rows do. */
async function selfRuling(context: ServerContext, record: FeatureRecord<DisputeData>, actor: Actor): Promise<string | null> {
	if (actor.isServer) return null;
	if (record.data.reporters.includes(actor.surface)) return "a reporter does not rule on its own report";
	const host = hostOf(context);
	if (host === null) return NO_CORPUS;
	const { repo, path, verdict } = record.data;
	const since = (await activeRow(host, repo, path))?.ingestedAt ?? record.createdAt;
	return (await host.reporters(docKey(repo, path), verdict, since)).includes(actor.surface) ? "a reporter does not rule on its own report" : null;
}

const rule = (to: "upheld" | "rejected") =>
	action<DisputeData, Ruling>({
		from: ["open"],
		to,
		role: "surface",
		input: Ruling,
		guard: (context) => selfRuling(context, context.record, context.actor),
		data: ({ record, input, actor }) => ({ ...record.data, ruling: { ruling: to, decidedBy: actor.surface, note: input.note } }),
		event: "corpus.dispute.ruled",
	});

const dispute = feature<DisputeData>({
	id: DISPUTE,
	read: "surface",
	create: creation<DisputeData, DisputeInput & { sha256: string }>({
		role: "server",
		input: DisputeInput.extend({ sha256: Sha256Hex }),
		key: (input) => disputeKey(input.repo, input.path, input.sha256, input.verdict),
		repo: (input) => input.repo,
		data: ({ input }) => ({ repo: input.repo, path: input.path, contentSha256: input.sha256, verdict: input.verdict, reporters: [input.reporter] }),
		event: "corpus.dispute.opened",
	}),
	actions: {
		uphold: rule("upheld"),
		reject: rule("rejected"),
		supersede: action<DisputeData, Record<string, never>>({
			from: ["open", "upheld"],
			to: "superseded",
			role: "server",
			input: Empty,
			async guard(context) {
				const host = hostOf(context);
				if (host === null) return NO_CORPUS;
				const { repo, path, contentSha256 } = context.record.data;
				return (await activeRow(host, repo, path))?.sha256 === contentSha256 ? "the reported content is still served" : null;
			},
			event: "corpus.dispute.superseded",
		}),
		reopen: action<DisputeData, { reporter: Surface }>({
			from: ["rejected"],
			to: "open",
			role: "server",
			input: z.strictObject({ reporter: SurfaceName }),
			guard: ({ record, input }) => (record.data.reporters.includes(input.reporter) ? "this surface already reported the content" : null),
			data: ({ record, input }) => {
				const { ruling: _ruling, ...rest } = record.data;
				return { ...rest, reporters: [...record.data.reporters, input.reporter] };
			},
			event: "corpus.dispute.opened",
		}),
	},
	sweep: {
		everySeconds: 120,
		async run(context) {
			for await (const record of walkRecords<DisputeData>(context, DISPUTE, { state: ["open", "upheld"] })) await context.features.act(DISPUTE, record.key, "supersede", {});
		},
	},
});

/** Files one stale or wrong verdict the server stored against the content the manifest serves. */
export async function recordReport(context: ServerContext, report: DisputeInput): Promise<void> {
	const host = hostOf(context);
	const row = host === null ? null : await activeRow(host, report.repo, report.path);
	if (row === null) return;
	const key = disputeKey(report.repo, report.path, row.sha256, report.verdict);
	const known = await context.features.get<DisputeData>(DISPUTE, key);
	if (known === null) await context.features.create(DISPUTE, { ...report, sha256: row.sha256 });
	else if (known.state === "rejected") await context.features.act(DISPUTE, key, "reopen", { reporter: report.reporter });
}

/**
 * The feedback counts ranking should use: verdicts given before a dispute was rejected or superseded no longer count.
 * A dispute state that cannot be read leaves the counts as they are.
 */
export async function adjustFeedback(context: ServerContext, counts: ReadonlyMap<string, FeedbackCounts>): Promise<ReadonlyMap<string, FeedbackCounts>> {
	const host = hostOf(context);
	if (host === null) return counts;
	try {
		const since = new Map<string, { key: string; verdict: "stale" | "wrong"; at: string }>();
		for await (const record of walkRecords<DisputeData>(context, DISPUTE, { state: ["rejected", "superseded"] })) {
			const key = docKey(record.data.repo, record.data.path);
			if (!counts.has(key)) continue;
			const slot = `${key}\n${record.data.verdict}`;
			const known = since.get(slot);
			if (known === undefined || known.at < record.updatedAt) since.set(slot, { key, verdict: record.data.verdict, at: record.updatedAt });
		}
		if (since.size === 0) return counts;
		const adjusted = new Map(counts);
		for (const { key, verdict, at } of since.values()) {
			const current = adjusted.get(key);
			if (current !== undefined) adjusted.set(key, { ...current, [verdict]: (await host.reporters(key, verdict, at)).length });
		}
		return adjusted;
	} catch {
		return counts;
	}
}

export interface NeardupData extends CorpusNearDuplicate {
	readonly aRepo: string;
	readonly aPath: string;
	readonly bRepo: string;
	readonly bPath: string;
	readonly canonical?: "a" | "b";
	readonly decidedBy?: string;
}

const Member = z.strictObject({ repo: RepoName, path: Path, sha256: Sha256Hex });
type Member = z.infer<typeof Member>;
const PairInput = z.strictObject({ first: Member, second: Member });
type PairInput = z.infer<typeof PairInput>;

const memberKey = (member: Member): string => `${docKey(member.repo, member.path)}@${member.sha256}`;
const ordered = (input: PairInput): [Member, Member] => (memberKey(input.first) < memberKey(input.second) ? [input.first, input.second] : [input.second, input.first]);
export const pairKey = (input: PairInput): string => short(...ordered(input).map(memberKey));

/** Whether both rows are active at the recorded hashes. */
async function bothCurrent(host: CorpusHost, data: NeardupData): Promise<boolean> {
	const a = await activeRow(host, data.aRepo, data.aPath);
	const b = await activeRow(host, data.bRepo, data.bPath);
	return a?.sha256 === data.aSha256 && b?.sha256 === data.bSha256;
}

/** The similarity of the two stored texts, or a reason there is none. */
async function compare(context: ServerContext, members: readonly [Member, Member], surface: Surface): Promise<{ similarity: number; model: string } | string> {
	const host = hostOf(context);
	if (host === null) return NO_CORPUS;
	const items: { repo: string; path: string; text: string }[] = [];
	for (const member of members) {
		const row = await activeRow(host, member.repo, member.path);
		if (row === null || row.sha256 !== member.sha256) return "a document is not active at the named hash";
		const text = row.documentId === null ? null : await host.storedText(row);
		if (text === null) return "the stored text of a document cannot be read";
		items.push({ repo: member.repo, path: member.path, text: text.slice(0, MAX_NEARDUP_TEXT_CHARS) });
	}
	const reply = await context.deps.substrate.corpusNeardup({ protocol: CORPUS_PROTOCOL, items, threshold: DEFAULT_NEARDUP_THRESHOLD, maxPairs: 1 }, surface);
	if (!reply.ok) return "the embedding service did not answer";
	const [pair] = reply.body.pairs;
	return pair === undefined || reply.body.model === null ? "the documents are not near duplicates" : { similarity: pair.similarity, model: reply.body.model };
}

/** What the create guard measured, handed to its data. */
const measured = new Map<string, { similarity: number; model: string }>();

const Canonical = z.strictObject({ canonical: z.enum(["a", "b"]) });

const current = async (context: ServerContext, data: NeardupData): Promise<string | null> => {
	const host = hostOf(context);
	if (host === null) return NO_CORPUS;
	return (await bothCurrent(host, data)) ? null : "a row changed hash or was removed";
};

const neardup = feature<NeardupData>({
	id: NEARDUP,
	read: (actor, record) => record.data.aRepo === record.data.bRepo || actor.isOperator || actor.surface === record.owner,
	create: creation<NeardupData, PairInput>({
		role: "surface",
		input: PairInput,
		key: (input) => pairKey(input),
		repo: (input) => ordered(input)[0].repo,
		async guard(context) {
			const members = ordered(context.input);
			const { actor } = context;
			if (!actor.isServer && !members.every((member) => grantedTo(context, actor.surface, member.repo))) return "both repositories must be granted to you";
			const result = await compare(context, members, actor.surface);
			if (typeof result === "string") return result;
			measured.set(pairKey(context.input), result);
			return null;
		},
		data: ({ input }) => {
			const [a, b] = ordered(input);
			const result = measured.get(pairKey(input));
			measured.delete(pairKey(input));
			if (result === undefined) throw new Error("the pair was not measured");
			return { a: docKey(a.repo, a.path), aSha256: a.sha256, aRepo: a.repo, aPath: a.path, b: docKey(b.repo, b.path), bSha256: b.sha256, bRepo: b.repo, bPath: b.path, ...result };
		},
		event: "corpus.neardup.proposed",
	}),
	actions: {
		markDuplicate: action<NeardupData, z.infer<typeof Canonical>>({
			from: ["proposed"],
			to: "duplicate",
			role: "operator",
			input: Canonical,
			guard: (context) => operatorOnly(context.actor) ?? current(context, context.record.data),
			data: ({ record, input, actor }) => ({ ...record.data, canonical: input.canonical, decidedBy: actor.surface }),
			event: "corpus.neardup.ruled",
		}),
		markDistinct: action<NeardupData, Record<string, never>>({
			from: ["proposed"],
			to: "distinct",
			role: "operator",
			input: Empty,
			guard: ({ actor }) => operatorOnly(actor),
			data: ({ record, actor }) => ({ ...record.data, decidedBy: actor.surface }),
			event: "corpus.neardup.ruled",
		}),
		lapse: action<NeardupData, Record<string, never>>({
			from: ["proposed", "duplicate", "distinct"],
			to: "lapsed",
			role: "server",
			input: Empty,
			async guard(context) {
				const reason = await current(context, context.record.data);
				if (reason === NO_CORPUS) return reason;
				return reason === null ? "both rows still hold the recorded hashes" : null;
			},
			event: "corpus.neardup.lapsed",
		}),
		repropose: action<NeardupData, Record<string, never>>({
			from: ["lapsed"],
			to: "proposed",
			role: "server",
			input: Empty,
			guard: (context) => current(context, context.record.data),
			data: ({ record }) => {
				const { canonical: _canonical, decidedBy: _decidedBy, ...rest } = record.data;
				return rest;
			},
			event: "corpus.neardup.proposed",
		}),
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for await (const record of walkRecords<NeardupData>(context, NEARDUP)) {
				await context.features.act(NEARDUP, record.key, record.state === "lapsed" ? "repropose" : "lapse", {});
			}
		},
	},
});

/** Document keys ranking treats as superseded: the non-canonical member of a confirmed pair, while both rows are unchanged. */
export async function demotedCopies(context: ServerContext): Promise<ReadonlySet<string>> {
	const host = hostOf(context);
	const demoted = new Set<string>();
	if (host === null) return demoted;
	for await (const record of walkRecords<NeardupData>(context, NEARDUP, { state: "duplicate" })) {
		if (await bothCurrent(host, record.data)) demoted.add(record.data.canonical === "a" ? record.data.b : record.data.a);
	}
	return demoted;
}

export const disputeNeardupModules: readonly FeatureModule[] = [dispute, neardup];
