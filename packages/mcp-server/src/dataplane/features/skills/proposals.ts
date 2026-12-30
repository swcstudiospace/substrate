/** CF-SKILLS-01 competing proposals, 02 near-duplicates, 03 reference integrity. */
import { posix } from "node:path";
import { z } from "zod";
import { createTeiClient, type TeiClient } from "../../../planes/tei.ts";
import type { SkillRegistryRow } from "../../../skills/registry.ts";
import type { SkillBrokenReference, SkillContest, SkillContestRuling, SkillReferenceCheck, SkillSimilarity, SkillSimilarityVerdict } from "../../catalogue/skills.ts";
import { action, type ActionContext, creation, feature, type FeatureDeps, type FeatureModule, type ServerContext, walkRecords } from "../../engine/types.ts";
import { isSurfaceActor, Library, type LibraryPort, messageOf, NONE, type None, Note, PrNumber, registryRows, sha256, SkillName, text, type Tree, wrongLibrary, written } from "./shared.ts";

export const CONTEST = "CF-SKILLS-01";
export const SIMILARITY = "CF-SKILLS-02";
export const REFERENCE = "CF-SKILLS-03";

export type Embedder = (deps: FeatureDeps) => Pick<TeiClient, "embed">;

const clients = new WeakMap<object, TeiClient>();
export const liveEmbedder: Embedder = (deps) => {
	const known = clients.get(deps.config);
	if (known) return known;
	const client = createTeiClient(deps.config.tei);
	clients.set(deps.config, client);
	return client;
};

// ── CF-SKILLS-01 ────────────────────────────────────────────────────────────

export interface ContestData extends SkillContest {
	/** `ledger`: the registry could not be read, so contenders come from events only. */
	readonly source: "registry" | "ledger";
	readonly ruling: SkillContestRuling | null;
}

interface Contender {
	prNumber: number;
	surface: string;
	contentSha256: string;
	declined: boolean;
}

/** Every proposal of `name` the registry or a server-written `skill.propose` event knows. */
async function known(deps: FeatureDeps, name: string): Promise<{ all: Contender[]; source: ContestData["source"] }> {
	const all = new Map<number, Contender>();
	let source: ContestData["source"] = "registry";
	let rows: SkillRegistryRow[] = [];
	try {
		rows = await registryRows(deps);
	} catch {
		source = "ledger";
	}
	for (const event of await written(deps, "skill.propose", "server")) {
		const number = Number(/\/pull\/(\d+)$/.exec(text(event, "pr_url") ?? "")?.[1]);
		if (text(event, "name") !== name || !Number.isInteger(number) || all.has(number)) continue;
		all.set(number, { prNumber: number, surface: event.surface, contentSha256: text(event, "content_sha256") ?? "", declined: false });
	}
	for (const row of rows) {
		if (row.name !== name) continue;
		all.set(row.pr_number, { prNumber: row.pr_number, surface: row.proposed_by ?? all.get(row.pr_number)?.surface ?? "unknown", contentSha256: row.content_sha256, declined: row.state !== "proposed" });
	}
	return { all: [...all.values()].sort((a, b) => a.prNumber - b.prNumber), source };
}

interface Contest {
	proposals: SkillContest["proposals"];
	overlapping: string[];
	source: ContestData["source"];
}

async function openContest(library: LibraryPort, deps: FeatureDeps, name: string): Promise<Contest> {
	const { all, source } = await known(deps, name);
	const proposals: { prNumber: number; surface: string; contentSha256: string; paths: readonly string[] }[] = [];
	for (const contender of all) {
		if (contender.declined) continue;
		const pr = await library(deps).pr(contender.prNumber);
		if (pr.state === "OPEN") proposals.push({ prNumber: contender.prNumber, surface: contender.surface, contentSha256: contender.contentSha256, paths: pr.files });
	}
	const counts = new Map<string, number>();
	for (const proposal of proposals) for (const path of new Set(proposal.paths)) counts.set(path, (counts.get(path) ?? 0) + 1);
	return { proposals, overlapping: [...counts].filter(([, count]) => count > 1).map(([path]) => path).sort(), source };
}

function contestModule(library: LibraryPort): FeatureModule {
	const found = new WeakMap<object, Contest>();
	/** A move whose guard reads who is still open and records it. */
	const move = (from: readonly string[], to: string, role: "surface" | "server", accept: (contest: Contest, data: ContestData) => string | null, event?: string) =>
		action<ContestData, None>({
			from,
			to,
			role,
			input: NONE,
			guard: async (context) => {
				const contest = await openContest(library, context.deps, context.record.data.name);
				found.set(context, contest);
				return accept(contest, context.record.data);
			},
			data: (context) => ({ ...context.record.data, ...found.get(context), ...(to === "contested" ? { winnerPr: null, ruling: null } : {}) }),
			...(event === undefined ? {} : { event }),
		});
	return feature<ContestData>({
		id: CONTEST,
		read: "surface",
		create: creation<ContestData, { library: string; name: string }>({
			role: "surface",
			input: z.strictObject({ library: Library, name: SkillName }),
			key: (input) => `${input.library}|${input.name}`,
			guard: async ({ deps, input }) => wrongLibrary(deps, input.library) ?? ((await openContest(library, deps, input.name)).proposals.length === 0 ? "no proposal of that skill is open" : null),
			data: async ({ deps, input }) => ({ name: input.name, winnerPr: null, ruling: null, ...(await openContest(library, deps, input.name)) }),
			effect: async ({ features, record }) => {
				if (record.data.proposals.length > 1) await features.act(CONTEST, record.key, "contest");
			},
		}),
		actions: {
			contest: move(["open", "resolved"], "contested", "surface", (contest, data) => {
				if (contest.proposals.length < 2) return "only one proposal of this skill is open";
				const ruled = data.ruling;
				return ruled && contest.proposals.every((p) => p.prNumber === ruled.winnerPr || ruled.loserPrs.includes(p.prNumber)) ? "no further proposal has appeared" : null;
			}, "skills.contest.opened"),
			resolve: action<ContestData, { winnerPr: number; reason: string }>({
				from: ["contested"],
				to: "resolved",
				role: "operator",
				input: z.strictObject({ winnerPr: PrNumber, reason: Note }),
				guard: async (context) => {
					const { record, input, deps } = context;
					if (!record.data.proposals.some((p) => p.prNumber === input.winnerPr)) return "the winner is not a contender";
					const { all } = await known(deps, record.data.name);
					for (const other of record.data.proposals) {
						if (other.prNumber === input.winnerPr || all.find((c) => c.prNumber === other.prNumber)?.declined) continue;
						if ((await library(deps).pr(other.prNumber)).state !== "CLOSED") return `pull request ${other.prNumber} is still open on the library; close or decline it first`;
					}
					return null;
				},
				data: ({ record, input, actor }) => ({
					...record.data,
					winnerPr: input.winnerPr,
					ruling: { name: record.data.name, winnerPr: input.winnerPr, loserPrs: record.data.proposals.map((p) => p.prNumber).filter((n) => n !== input.winnerPr), decidedBy: actor.surface, reason: input.reason },
				}),
				event: "skills.contest.resolved",
			}),
			reopen: move(["contested"], "open", "surface", (contest) => (contest.proposals.length === 1 ? null : "not exactly one contender is left")),
			lapse: move(["open", "contested"], "lapsed", "surface", (contest) => (contest.proposals.length === 0 ? null : "a proposal is still open")),
		},
		sweep: {
			everySeconds: 120,
			run: async (context) => {
				const { deps, features } = context;
				const seen = new Set<string>();
				for await (const record of walkRecords<ContestData>(context, CONTEST, { state: ["open", "contested", "resolved"] })) {
					seen.add(record.data.name);
					if (record.state === "resolved") await features.act(CONTEST, record.key, "contest");
					else if (!(await features.act(CONTEST, record.key, "lapse")).ok) await features.act(CONTEST, record.key, record.state === "open" ? "contest" : "reopen");
				}
				const rows = await registryRows(deps).catch(() => []);
				const events = await written(deps, "skill.propose", "server");
				const proposals = new Map<string, Set<string>>();
				const note = (name: string | null, pr: string) => {
					if (name && !seen.has(name)) proposals.set(name, (proposals.get(name) ?? new Set()).add(pr));
				};
				for (const row of rows) if (row.state === "proposed") note(row.name, String(row.pr_number));
				for (const event of events) {
					const pr = /\/pull\/(\d+)$/.exec(text(event, "pr_url") ?? "")?.[1];
					if (pr) note(text(event, "name"), pr);
				}
				for (const [name, prs] of proposals) if (prs.size > 1) await features.create(CONTEST, { library: deps.config.skills.repo, name });
			},
		},
	});
}

// ── shared by 02 and 03: a record per skill, following its newest proposal ──

interface Proposal {
	name: string;
	prNumber: number;
	contentSha256: string;
}
const ProposalInput = z.strictObject({ name: SkillName, prNumber: PrNumber, contentSha256: z.string().regex(/^[0-9a-f]{64}$/) });

const proposalRow = async (deps: FeatureDeps, input: Proposal): Promise<SkillRegistryRow | undefined> =>
	(await registryRows(deps)).find((row) => row.name === input.name && row.pr_number === input.prNumber && row.content_sha256 === input.contentSha256);

/** The newest open (proposed) row of every skill name. */
async function newestProposals(deps: FeatureDeps): Promise<Map<string, SkillRegistryRow>> {
	const newest = new Map<string, SkillRegistryRow>();
	for (const row of await registryRows(deps)) {
		if (row.state !== "proposed" || !row.content_sha256) continue;
		const held = newest.get(row.name);
		if (!held || row.pr_number > held.pr_number) newest.set(row.name, row);
	}
	return newest;
}

async function follow<D extends Proposal>(context: ServerContext, id: typeof SIMILARITY | typeof REFERENCE, settle: (key: string) => Promise<unknown>): Promise<void> {
	const rows = await newestProposals(context.deps).catch(() => null);
	if (rows === null) return;
	for (const [name, row] of rows) {
		const input = { name, prNumber: row.pr_number, contentSha256: row.content_sha256 };
		const held = await context.features.get<D>(id, name);
		if (held === null) await context.features.create(id, input);
		// A record still waiting on an older proposal is settled first and follows on the next sweep.
		else if (held.data.contentSha256 === row.content_sha256 || !(await context.features.act(id, name, "requeue", input)).ok) await settle(name);
	}
}

// ── CF-SKILLS-02 ────────────────────────────────────────────────────────────

export const SIMILARITY_THRESHOLD = 0.85;

export interface SimilarityData extends Proposal {
	readonly proposedBy: string | null;
	readonly neighbours: readonly SkillSimilarity[];
	readonly verdict: (SkillSimilarityVerdict & { readonly neighbour: string }) | null;
}

function cosine(a: Float32Array, b: Float32Array): number {
	let dot = 0;
	let left = 0;
	let right = 0;
	for (let i = 0; i < a.length; i += 1) {
		const x = a[i] ?? 0;
		const y = b[i] ?? 0;
		dot += x * y;
		left += x * x;
		right += y * y;
	}
	return dot / (Math.sqrt(left * right) || 1);
}

/** The text a skill is compared by: its SKILL.md without the name, so a rename alone changes nothing. */
const comparable = (skillMd: string | null): string | null => skillMd?.replace(/^name:.*$/m, "") ?? null;

function similarityModule(library: LibraryPort, embedder: Embedder): FeatureModule {
	const scored = new WeakMap<object, SkillSimilarity[]>();
	/** Vectors by sha256 of the compared text: rebuildable, bounded. */
	const vectors = new Map<string, Float32Array>();
	const embed = async (deps: FeatureDeps, texts: readonly string[]): Promise<Float32Array[] | string> => {
		const keys = texts.map(sha256);
		const missing = texts.filter((_, i) => !vectors.has(keys[i] ?? ""));
		if (missing.length > 0) {
			const reply = await embedder(deps).embed(missing);
			if (!reply.ok) return reply.reason;
			if (vectors.size > 2_000) vectors.clear();
			for (let i = 0; i < missing.length; i += 1) {
				const vector = reply.vectors[i];
				if (vector) vectors.set(sha256(missing[i] ?? ""), vector);
			}
		}
		return keys.map((key) => vectors.get(key) ?? new Float32Array());
	};
	/** The last scoring: `suspect` and `clear` judge the same numbers, read once. */
	let last: { key: string; result: SkillSimilarity[] } | undefined;
	const score = async (context: ActionContext<SimilarityData, None>): Promise<SkillSimilarity[] | string> => {
		const { deps, record } = context;
		const port = library(deps);
		const { name, contentSha256, prNumber } = record.data;
		const own = comparable(await port.file((await port.pr(prNumber)).headSha, name, "SKILL.md"));
		if (own === null) return "the proposal has no SKILL.md";
		const main = await port.mainSha();
		const key = `${name}|${contentSha256}|${main}`;
		if (last?.key === key) return last.result;
		const others = new Map<string, string>();
		for (const other of await port.names(main)) {
			if (other === name) continue;
			const body = comparable(await port.file(main, other, "SKILL.md"));
			if (body !== null) others.set(other, body);
		}
		for (const [other, row] of await newestProposals(deps)) {
			if (other === name) continue;
			const body = comparable(await port.file((await port.pr(row.pr_number)).headSha, other, "SKILL.md"));
			if (body !== null) others.set(other, body);
		}
		const embedded = await embed(deps, [own, ...others.values()]);
		if (typeof embedded === "string") return `TEI did not answer (${embedded}); scored on a later sweep`;
		const [mine = new Float32Array(), ...theirs] = embedded;
		const result = [...others.keys()]
			.map((neighbour, i) => ({ name, contentSha256, neighbour, score: cosine(mine, theirs[i] ?? new Float32Array()), model: "tei" }))
			.filter((entry) => entry.score >= SIMILARITY_THRESHOLD)
			.sort((a, b) => b.score - a.score)
			.slice(0, 10);
		last = { key, result };
		return result;
	};
	const scoring = (to: "unique" | "suspected", event?: string) =>
		action<SimilarityData, None>({
			from: ["pending"],
			to,
			role: "server",
			input: NONE,
			guard: async (context) => {
				const result = await score(context);
				if (typeof result === "string") return result;
				scored.set(context, result);
				return (result.length > 0) === (to === "suspected") ? null : "the scores say otherwise";
			},
			data: (context) => ({ ...context.record.data, neighbours: scored.get(context) ?? [] }),
			...(event === undefined ? {} : { event }),
		});
	const settle = async (context: Pick<ServerContext, "features">, key: string): Promise<void> => {
		const record = await context.features.get(SIMILARITY, key);
		if (record?.state !== "pending") return;
		if (!(await context.features.act(SIMILARITY, key, "suspect")).ok) await context.features.act(SIMILARITY, key, "clear");
	};
	return feature<SimilarityData>({
		id: SIMILARITY,
		read: "surface",
		create: creation<SimilarityData, Proposal>({
			role: "surface",
			input: ProposalInput,
			key: (input) => input.name,
			guard: async ({ deps, input }) => ((await proposalRow(deps, input)) ? null : "the registry holds no such proposal"),
			data: async ({ deps, input }) => ({ ...input, proposedBy: (await proposalRow(deps, input))?.proposed_by ?? null, neighbours: [], verdict: null }),
			effect: (context) => settle(context, context.record.key),
		}),
		actions: {
			clear: scoring("unique"),
			suspect: scoring("suspected", "skills.similarity.suspected"),
			rule: action<SimilarityData, { neighbour: string; verdict: SkillSimilarityVerdict["verdict"] }>({
				from: ["suspected"],
				to: "ruled",
				role: "surface",
				input: z.strictObject({ neighbour: SkillName, verdict: z.enum(["distinct", "merge_into", "duplicate"]) }),
				guard: ({ record, input, actor }) => {
					if (actor.isServer) return "a peer or an operator rules";
					if (!actor.isOperator && actor.surface === record.data.proposedBy) return "a proposer does not rule on its own proposal";
					return record.data.neighbours.some((n) => n.neighbour === input.neighbour) ? null : "that skill is not one of the suspected neighbours";
				},
				data: ({ record, input, actor }) => ({ ...record.data, verdict: { verdict: input.verdict, neighbour: input.neighbour, target: input.verdict === "distinct" ? null : input.neighbour, decidedBy: actor.surface } }),
				event: "skills.similarity.ruled",
			}),
			requeue: action<SimilarityData, Proposal>({
				from: ["unique", "ruled", "suspected"],
				to: "pending",
				role: "surface",
				input: ProposalInput,
				guard: async ({ deps, record, input }) => {
					if (input.name !== record.key || input.contentSha256 === record.data.contentSha256) return "the content hash has not changed";
					return (await proposalRow(deps, input)) ? null : "the registry holds no such proposal";
				},
				data: async ({ deps, input }) => ({ ...input, proposedBy: (await proposalRow(deps, input))?.proposed_by ?? null, neighbours: [], verdict: null }),
				effect: (context) => settle(context, context.record.key),
			}),
		},
		sweep: { everySeconds: 120, run: (context) => follow<SimilarityData>(context, SIMILARITY, (key) => settle(context, key)) },
	});
}

// ── CF-SKILLS-03 ────────────────────────────────────────────────────────────

export interface ReferenceData extends SkillReferenceCheck {
	readonly proposedBy: string | null;
	readonly broken: readonly SkillBrokenReference[];
	readonly waivedReason: string | null;
}

const LINK = /\]\(\s*<?([^)\s>]+)/g;
const PATH = /(?<![\w/.-])((?:\.{1,2}\/)*(?:references|templates|scripts|assets)\/[\w./-]*\w)/g;

/** Every relative path a skill's markdown names that the proposed tree does not hold. */
export function brokenReferences(tree: Tree, name: string, library: ReadonlySet<string>): { broken: SkillBrokenReference[]; checked: number } {
	const broken: SkillBrokenReference[] = [];
	let checked = 0;
	const held = (path: string): boolean => tree.has(path) || [...tree.keys()].some((file) => file.startsWith(`${path}/`));
	for (const [file, content] of tree) {
		if (!file.endsWith(".md")) continue;
		for (const [index, line] of content.split("\n").entries()) {
			const targets = new Map<string, boolean>();
			for (const match of line.matchAll(LINK)) targets.set(match[1] ?? "", true);
			for (const match of line.matchAll(PATH)) if (!targets.has(match[1] ?? "")) targets.set(match[1] ?? "", false);
			for (const [raw, linked] of targets) {
				const target = raw.split("#")[0] ?? "";
				if (!target || /^[a-z][a-z0-9+.-]*:|^[/~]|[<>$*{}]/i.test(target)) continue;
				checked += 1;
				// A link is relative to its file; a bare path is relative to the file or the skill root.
				const fromFile = posix.normalize(posix.join(posix.dirname(file), target));
				const candidates = linked ? [fromFile] : [fromFile, posix.normalize(target)];
				if (candidates.some((path) => !path.startsWith("../") && held(path.replace(/\/$/, "")))) continue;
				const outside = fromFile.startsWith("../");
				const other = outside ? /^\.\.\/([^/]+)/.exec(fromFile)?.[1] : undefined;
				const kind = !outside ? "missing_file" : other && other !== ".." && other !== name && !library.has(other) ? "unknown_skill" : "outside_skill";
				broken.push({ file, line: index + 1, target, kind });
			}
		}
	}
	return { broken: broken.slice(0, 100), checked };
}

function referenceModule(library: LibraryPort): FeatureModule {
	const results = new WeakMap<object, ReturnType<typeof brokenReferences>>();
	const check = (to: "sound" | "broken", event?: string) =>
		action<ReferenceData, None>({
			from: ["queued"],
			to,
			role: "surface",
			input: NONE,
			guard: async (context) => {
				const { deps, record } = context;
				let result: ReturnType<typeof brokenReferences>;
				try {
					const port = library(deps);
					const tree = await port.tree((await port.pr(record.data.prNumber)).headSha, record.data.name);
					if (!tree.has("SKILL.md")) return "the proposed tree could not be read; the check stays queued";
					result = brokenReferences(tree, record.data.name, new Set(await port.names(await port.mainSha())));
				} catch (cause) {
					return `the library mirror could not be read; the check stays queued: ${messageOf(cause)}`;
				}
				results.set(context, result);
				return (result.broken.length > 0) === (to === "broken") ? null : "the references say otherwise";
			},
			data: (context) => ({ ...context.record.data, broken: results.get(context)?.broken ?? [], checkedPaths: results.get(context)?.checked ?? 0 }),
			...(event === undefined ? {} : { event }),
		});
	const settle = async (context: Pick<ServerContext, "features">, key: string): Promise<void> => {
		const record = await context.features.get(REFERENCE, key);
		if (record?.state !== "queued") return;
		if (!(await context.features.act(REFERENCE, key, "fail")).ok) await context.features.act(REFERENCE, key, "pass");
	};
	const fresh = async (deps: FeatureDeps, input: Proposal): Promise<ReferenceData> => ({ ...input, proposedBy: (await proposalRow(deps, input))?.proposed_by ?? null, checkedPaths: 0, broken: [], waivedReason: null });
	return feature<ReferenceData>({
		id: REFERENCE,
		read: "surface",
		create: creation<ReferenceData, Proposal>({
			role: "surface",
			input: ProposalInput,
			key: (input) => input.name,
			guard: async ({ deps, input, actor }) => {
				const row = await proposalRow(deps, input);
				if (!row) return "the registry holds no such proposal";
				return isSurfaceActor(actor, row.proposed_by) ? null : "a surface requests checks of its own proposals only";
			},
			data: ({ deps, input }) => fresh(deps, input),
			effect: (context) => settle(context, context.record.key),
		}),
		actions: {
			pass: check("sound"),
			fail: check("broken", "skills.reference.broken"),
			waive: action<ReferenceData, { reason: string }>({
				from: ["broken"],
				to: "waived",
				role: "operator",
				input: z.strictObject({ reason: Note }),
				data: ({ record, input }) => ({ ...record.data, waivedReason: input.reason }),
				event: "skills.reference.waived",
			}),
			requeue: action<ReferenceData, Proposal>({
				from: ["broken", "sound", "waived"],
				to: "queued",
				role: "surface",
				input: ProposalInput,
				guard: async ({ deps, record, input, actor }) => {
					if (input.name !== record.key || input.contentSha256 === record.data.contentSha256) return "the content hash has not changed";
					const row = await proposalRow(deps, input);
					if (!row) return "the registry holds no such proposal";
					return isSurfaceActor(actor, row.proposed_by) ? null : "a surface requests checks of its own proposals only";
				},
				data: ({ deps, input }) => fresh(deps, input),
				effect: (context) => settle(context, context.record.key),
			}),
		},
		sweep: { everySeconds: 60, run: (context) => follow<ReferenceData>(context, REFERENCE, (key) => settle(context, key)) },
	});
}

export function proposalModules(library: LibraryPort, embedder: Embedder): readonly FeatureModule[] {
	return [contestModule(library), similarityModule(library, embedder), referenceModule(library)];
}
