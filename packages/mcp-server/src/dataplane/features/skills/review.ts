/** CF-SKILLS-07 review deadline, 08 registry backfill, 09 merged tree attestation. */
import { z } from "zod";
import { canonicalJson } from "../../../event.ts";
import { HtilBusError, htilEventInput } from "../../../loop-htil-bus.ts";
import { SkillApprovalRefused, type SkillRegistryRow } from "../../../skills/registry.ts";
import type { Surface } from "../../../types.ts";
import type { SkillBackfillItem, SkillBackfillRun, SkillReview, SkillReviewAssignment, SkillTreeAttestation, SkillTreeDivergence } from "../../catalogue/skills.ts";
import { action, type ActionContext, type Actor, creation, feature, type FeatureDeps, type FeatureModule, query, type ServerContext, walkRecords } from "../../engine/types.ts";
import { digests, divergence, HOUR_MS, Library, type LibraryPort, messageOf, NONE, type None, PrNumber, registryRows, Sha, sha256, SkillName, wrongLibrary } from "./shared.ts";

export const REVIEW = "CF-SKILLS-07";
export const BACKFILL = "CF-SKILLS-08";
export const ATTESTATION = "CF-SKILLS-09";

// ── CF-SKILLS-07 ────────────────────────────────────────────────────────────

export const REVIEW_DEADLINE_MS = 72 * HOUR_MS;

export interface ReviewData extends SkillReview {
	readonly reviewer: SkillReviewAssignment["reviewer"] | null;
	readonly takenAt: string | null;
	readonly misses: number;
}

/** One operator question per pull request, however often the review escalates. */
async function ask(deps: FeatureDeps, data: ReviewData): Promise<void> {
	const index = deps.substrate.index;
	if (!index) throw new Error("the operator queue needs the index");
	const bus = index.htilBus({
		emit: async (record) => {
			await deps.substrate.emit(htilEventInput("substrate", record), { writer: "server" });
		},
		now: () => deps.now(),
	});
	try {
		await bus.ask({
			question_id: `skill-review-${sha256(`${data.repo}|${data.prNumber}`).slice(0, 24)}`,
			project: data.repo,
			graph_id: "skills-review",
			header: `Skill proposal ${data.name} is waiting for review`,
			question: `Pull request ${data.prNumber} of ${data.repo} proposing skill ${data.name} has passed its review deadline. Who reviews it?`,
		});
	} catch (cause) {
		// An answered or expired question under this id means the operator was already asked.
		if (!(cause instanceof HtilBusError && cause.rule === "not_open")) throw cause;
	}
}

function reviewModule(library: LibraryPort): FeatureModule {
	const proposedRow = async (deps: FeatureDeps, prNumber: number) => (await registryRows(deps)).find((row) => row.pr_number === prNumber && row.state === "proposed");
	const past = (deps: FeatureDeps, from: string | null): boolean => from !== null && deps.now().getTime() >= Date.parse(from) + REVIEW_DEADLINE_MS;
	const escalation = (from: "waiting" | "assigned", accept: (context: ActionContext<ReviewData, None>) => string | null) =>
		action<ReviewData, None>({
			from: [from],
			to: "escalated",
			role: "server",
			input: NONE,
			guard: async (context) => {
				const refusal = accept(context);
				if (refusal) return refusal;
				await ask(context.deps, context.record.data);
				return null;
			},
			data: ({ record }) => ({ ...record.data, reviewer: null, takenAt: null, misses: record.data.misses + (from === "assigned" ? 1 : 0) }),
			event: "skills.review.escalated",
		});
	return feature<ReviewData>({
		id: REVIEW,
		read: "surface",
		create: creation<ReviewData, { library: string; prNumber: number }>({
			role: "surface",
			input: z.strictObject({ library: Library, prNumber: PrNumber }),
			key: (input) => `${input.library}|${input.prNumber}`,
			guard: async ({ deps, input }) => wrongLibrary(deps, input.library) ?? ((await proposedRow(deps, input.prNumber)) ? null : "the registry holds no open proposal for that pull request"),
			data: async ({ deps, input }) => {
				const row = await proposedRow(deps, input.prNumber);
				if (!row) throw new Error("the proposal is no longer open");
				return {
					repo: input.library,
					prNumber: input.prNumber,
					name: row.name,
					proposedBy: row.proposed_by,
					proposedAt: row.created,
					dueAt: new Date(Date.parse(row.created) + REVIEW_DEADLINE_MS).toISOString(),
					reviewer: null,
					takenAt: null,
					misses: 0,
				};
			},
		}),
		actions: {
			take: action<ReviewData, None>({
				from: ["waiting", "escalated"],
				to: "assigned",
				role: "surface",
				input: NONE,
				guard: ({ record, actor }) => {
					if (actor.isServer || actor.surface === "substrate") return "a peer or an operator takes the review";
					return actor.surface === record.data.proposedBy ? "a proposer never reviews its own proposal" : null;
				},
				data: ({ record, actor, deps }) => ({ ...record.data, reviewer: actor.surface, takenAt: deps.now().toISOString() }),
				event: "skills.review.assigned",
			}),
			release: action<ReviewData, None>({
				from: ["assigned"],
				to: "waiting",
				role: "surface",
				input: NONE,
				guard: ({ record, actor }) => (actor.isOperator || actor.surface === record.data.reviewer ? null : "only the reviewer or an operator releases it"),
				data: ({ record }) => ({ ...record.data, reviewer: null, takenAt: null }),
			}),
			miss: action<ReviewData, None>({
				from: ["assigned"],
				to: "waiting",
				role: "server",
				input: NONE,
				guard: ({ record, deps }) => (past(deps, record.data.takenAt) && record.data.misses === 0 ? null : "the reviewer has not missed a first deadline"),
				// The next reviewer gets a full deadline before the sweep judges the waiting row again.
				data: ({ record, deps }) => ({ ...record.data, reviewer: null, takenAt: null, misses: 1, dueAt: new Date(deps.now().getTime() + REVIEW_DEADLINE_MS).toISOString() }),
			}),
			escalate_missed: escalation("assigned", ({ record, deps }) => (past(deps, record.data.takenAt) && record.data.misses >= 1 ? null : "the reviewer has not missed the deadline twice")),
			escalate: escalation("waiting", ({ record, deps }) => (deps.now().getTime() >= Date.parse(record.data.dueAt) ? null : "the review deadline has not passed")),
			settle: action<ReviewData, None>({
				from: ["waiting", "assigned", "escalated"],
				to: "settled",
				role: "surface",
				input: NONE,
				guard: async ({ record, deps }) => {
					if (!(await proposedRow(deps, record.data.prNumber))) return null;
					return (await library(deps).pr(record.data.prNumber)).state === "OPEN" ? "the pull request is still open" : null;
				},
				event: "skills.review.settled",
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				const { deps, features } = context;
				const rows = await registryRows(deps).catch(() => null);
				if (rows === null) return;
				for (const row of rows) {
					if (row.state !== "proposed") continue;
					const key = `${deps.config.skills.repo}|${row.pr_number}`;
					if ((await features.get(REVIEW, key)) === null) await features.create(REVIEW, { library: deps.config.skills.repo, prNumber: row.pr_number });
				}
				for await (const record of walkRecords<ReviewData>(context, REVIEW, { state: ["waiting", "assigned", "escalated"] })) {
					const settled = await features.act(REVIEW, record.key, "settle");
					// Settlement that cannot be judged must not be followed by an escalation.
					if (settled.ok || settled.code === "dataplane.unavailable") continue;
					if (record.state === "waiting") await features.act(REVIEW, record.key, "escalate");
					else if (record.state === "assigned" && !(await features.act(REVIEW, record.key, "miss")).ok) await features.act(REVIEW, record.key, "escalate_missed");
				}
			},
		},
	});
}

// ── CF-SKILLS-08 ────────────────────────────────────────────────────────────

export interface BackfillData extends SkillBackfillRun {
	readonly items: readonly SkillBackfillItem[];
	/** Names an operator marked for approval. */
	readonly chosen: readonly string[];
	readonly error: string | null;
}

const Names = z.array(SkillName).max(1_000);

function backfillModule(library: LibraryPort): FeatureModule {
	const scanned = new WeakMap<object, { libraryNames: string[]; items: SkillBackfillItem[] }>();
	const approved = async (deps: FeatureDeps) => new Set((await registryRows(deps)).filter((row) => row.state === "approved").map((row) => row.name));
	const human = (actor: Actor): string | null => (actor.isServer ? "a campaign needs an operator" : null);
	/** The create and retry effects scan; a failed scan is recorded by the action itself. */
	const scan = async (context: Pick<ServerContext, "features">, key: string): Promise<void> => {
		await context.features.act(BACKFILL, key, "scan");
	};
	return feature<BackfillData>({
		id: BACKFILL,
		create: creation<BackfillData, { library: string; commit: string }>({
			role: "operator",
			input: z.strictObject({ library: Library, commit: Sha }),
			key: (input) => `${input.library}|${input.commit}`,
			guard: async ({ deps, input, actor }) => wrongLibrary(deps, input.library) ?? human(actor) ?? ((await library(deps).mainSha()) === input.commit ? null : "that is not the library's current main commit"),
			data: ({ input }) => ({ repo: input.library, commit: input.commit, libraryNames: [], items: [], chosen: [], error: null }),
			effect: (context) => scan(context, context.record.key),
		}),
		actions: {
			scan: action<BackfillData, None>({
				from: ["scanning"],
				to: "reviewing",
				role: "operator",
				input: NONE,
				guard: async (context) => {
					const { deps, record, features } = context;
					try {
						const port = library(deps);
						const names = await port.names(record.data.commit);
						const done = await approved(deps);
						const items: SkillBackfillItem[] = [];
						for (const name of names) {
							if (done.has(name)) {
								// A name this run already approved stays listed, so a retry can see it answers `exists`.
								const earlier = record.data.items.find((item) => item.name === name);
								if (earlier && record.data.chosen.includes(name)) items.push({ ...earlier, outcome: "approved" });
								continue;
							}
							const merge = await port.introduced(name);
							items.push({ name, mergeSha: merge?.mergeSha ?? null, prNumber: merge?.prNumber ?? null, outcome: merge?.prNumber ? "matched" : "no_pull_request" });
						}
						scanned.set(context, { libraryNames: names, items });
						return null;
					} catch (cause) {
						const error = messageOf(cause);
						await features.act(BACKFILL, record.key, "scan_failed", { error });
						return `the library mirror or GitHub cannot be read: ${error}`;
					}
				},
				data: (context) => ({ ...context.record.data, ...scanned.get(context), error: null }),
				event: "skills.backfill.scanned",
			}),
			scan_failed: action<BackfillData, { error: string }>({
				from: ["scanning"],
				to: "failed",
				role: "server",
				input: z.strictObject({ error: z.string().max(500) }),
				data: ({ record, input }) => ({ ...record.data, error: input.error }),
			}),
			mark: action<BackfillData, { approve: string[]; exclude: string[] }>({
				from: ["reviewing"],
				to: "applying",
				role: "operator",
				input: z.strictObject({ approve: Names, exclude: Names }),
				guard: ({ record, input, actor }) => {
					const refusal = human(actor);
					if (refusal) return refusal;
					const marks = [...input.approve, ...input.exclude];
					const open = record.data.items.filter((item) => item.outcome !== "approved");
					if (new Set(marks).size !== marks.length || marks.length !== open.length || !open.every((item) => marks.includes(item.name))) return "mark every listed skill exactly once, to approve or exclude";
					const bare = open.find((item) => input.approve.includes(item.name) && item.prNumber === null);
					return bare ? `${bare.name} has no pull request and can only be excluded` : null;
				},
				data: ({ record, input }) => ({
					...record.data,
					chosen: [...record.data.items.filter((item) => item.outcome === "approved").map((item) => item.name), ...input.approve],
					items: record.data.items.map((item) => (input.exclude.includes(item.name) ? { ...item, outcome: "excluded" as const } : item)),
				}),
			}),
			apply: action<BackfillData, None>({
				from: ["applying"],
				to: "complete",
				role: "operator",
				input: NONE,
				guard: async ({ record, deps, actor, features }) => {
					const refusal = human(actor);
					if (refusal) return refusal;
					for (const item of record.data.items) {
						if (!record.data.chosen.includes(item.name) || item.prNumber === null) continue;
						try {
							// Already approved rows answer `exists`, so applying again approves nothing twice.
							await deps.substrate.approveSkill({ name: item.name, pr_number: item.prNumber, decision: "approve", reason: "registry backfill" }, { surface: actor.surface, isOperator: true });
						} catch (cause) {
							if (!(cause instanceof SkillApprovalRefused)) throw cause;
							await features.act(BACKFILL, record.key, "fail", { error: `${item.name}: ${messageOf(cause)}` });
							return `approval of ${item.name} was refused: ${messageOf(cause)}`;
						}
					}
					const done = await approved(deps);
					return record.data.chosen.every((name) => done.has(name)) ? null : "a chosen skill still has no approved registry row";
				},
				data: ({ record }) => ({ ...record.data, error: null, items: record.data.items.map((item) => (record.data.chosen.includes(item.name) ? { ...item, outcome: "approved" as const } : item)) }),
				event: "skills.backfill.applied",
			}),
			fail: action<BackfillData, { error: string }>({
				from: ["applying"],
				to: "failed",
				role: "server",
				input: z.strictObject({ error: z.string().max(500) }),
				data: ({ record, input }) => ({ ...record.data, error: input.error }),
			}),
			retry: action<BackfillData, None>({
				from: ["failed"],
				to: "scanning",
				role: "operator",
				input: NONE,
				guard: ({ actor }) => human(actor),
				effect: (context) => scan(context, context.record.key),
			}),
		},
		queries: {
			head: query<None>({ role: "operator", input: NONE, run: async ({ deps }) => ({ library: deps.config.skills.repo, commit: await library(deps).mainSha() }) }),
		},
	});
}

// ── CF-SKILLS-09 ────────────────────────────────────────────────────────────

export interface AttestationData extends SkillTreeAttestation {
	/** Path to content sha256 of the tree the record holds main to. */
	readonly approved: Readonly<Record<string, string>>;
	readonly divergence: readonly SkillTreeDivergence[];
}

interface Merge {
	library: string;
	name: string;
	prNumber: number;
	mergeSha: string;
}

const treeSha = (tree: Readonly<Record<string, string>>): string => sha256(canonicalJson(tree));

/** The newest approved row of each name. */
export function latestApproved(rows: readonly SkillRegistryRow[]): Map<string, SkillRegistryRow> {
	const latest = new Map<string, SkillRegistryRow>();
	for (const row of rows) {
		if (row.state !== "approved") continue;
		const held = latest.get(row.name);
		const newer = !held || (row.decided_at ?? "") > (held.decided_at ?? "") || (row.decided_at === held.decided_at && row.pr_number > held.pr_number);
		if (newer) latest.set(row.name, row);
	}
	return latest;
}

function attestationModule(library: LibraryPort): FeatureModule {
	const compared = new WeakMap<object, Pick<AttestationData, "proposedSha256" | "mergedTreeSha256" | "approved" | "divergence">>();
	/** Pending compares the merge with what was proposed; later states compare main with what was approved. */
	const compare = async (context: ActionContext<AttestationData, None>) => {
		const { deps, record } = context;
		const { name, prNumber, mergeSha, approved } = record.data;
		const port = library(deps);
		if (record.state === "pending") {
			const proposed = digests(await port.tree((await port.pr(prNumber)).firstSha, name));
			const merged = digests(await port.tree(mergeSha, name));
			return { proposedSha256: treeSha(proposed), mergedTreeSha256: treeSha(merged), approved: merged, divergence: divergence(proposed, merged) };
		}
		const latest = latestApproved(await registryRows(deps)).get(name);
		const current = latest && latest.pr_number !== prNumber ? approved : digests(await port.tree(await port.mainSha(), name));
		return { proposedSha256: record.data.proposedSha256, mergedTreeSha256: treeSha(current), approved, divergence: divergence(approved, current) };
	};
	const settle = async (context: Pick<ServerContext, "features">, key: string): Promise<void> => {
		if (!(await context.features.act(ATTESTATION, key, "diverge")).ok) await context.features.act(ATTESTATION, key, "match");
	};
	const judged = (to: "matching" | "diverged", from: readonly string[], event: string) =>
		action<AttestationData, None>({
			from,
			to,
			role: "server",
			input: NONE,
			guard: async (context) => {
				const result = await compare(context);
				compared.set(context, result);
				return (result.divergence.length > 0) === (to === "diverged") ? null : "the trees say otherwise";
			},
			data: (context) => ({ ...context.record.data, ...compared.get(context) }),
			event,
		});
	return feature<AttestationData>({
		id: ATTESTATION,
		read: "surface",
		create: creation<AttestationData, Merge>({
			role: "surface",
			input: z.strictObject({ library: Library, name: SkillName, prNumber: PrNumber, mergeSha: Sha }),
			key: (input) => `${input.library}|${input.prNumber}|${input.mergeSha}`,
			guard: async ({ deps, input }) => {
				const refusal = wrongLibrary(deps, input.library);
				if (refusal) return refusal;
				if (!(await registryRows(deps)).some((row) => row.name === input.name && row.pr_number === input.prNumber)) return "the registry holds no row for that pull request";
				return (await library(deps).pr(input.prNumber)).mergeSha === input.mergeSha ? null : "that is not the pull request's merge commit";
			},
			data: ({ input }) => ({ name: input.name, prNumber: input.prNumber, mergeSha: input.mergeSha, proposedSha256: "", mergedTreeSha256: "", approved: {}, divergence: [] }),
			effect: (context) => settle(context, context.record.key),
		}),
		actions: {
			match: judged("matching", ["pending"], "skills.tree.matched"),
			diverge: judged("diverged", ["pending", "matching", "accepted"], "skills.tree.diverged"),
			accept: action<AttestationData, None>({
				from: ["diverged"],
				to: "accepted",
				role: "operator",
				input: NONE,
				guard: async (context) => {
					if (context.actor.isServer) return "only an operator accepts a merged tree";
					const port = library(context.deps);
					const tree = digests(await port.tree(await port.mainSha(), context.record.data.name));
					compared.set(context, { proposedSha256: context.record.data.proposedSha256, mergedTreeSha256: treeSha(tree), approved: tree, divergence: context.record.data.divergence });
					return null;
				},
				data: (context) => ({ ...context.record.data, ...compared.get(context) }),
				event: "skills.tree.ruled",
			}),
			reject: action<AttestationData, None>({
				from: ["diverged"],
				to: "rejected",
				role: "operator",
				input: NONE,
				guard: async ({ record, deps, actor }) => {
					if (actor.isServer) return "only an operator rejects a merged tree";
					const { name, prNumber } = record.data;
					const row = (await registryRows(deps)).find((entry) => entry.name === name && entry.pr_number === prNumber);
					if (row?.state === "approved") await deps.substrate.approveSkill({ name, pr_number: prNumber, decision: "retire", reason: "merged tree rejected" }, { surface: actor.surface as Surface, isOperator: true });
					return null;
				},
				event: "skills.tree.ruled",
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				const rows = await registryRows(context.deps).catch(() => null);
				if (rows === null) return;
				const repo = context.deps.config.skills.repo;
				for (const row of rows) {
					if (row.state !== "approved" || row.merge_sha === null) continue;
					if ((await context.features.get(ATTESTATION, `${repo}|${row.pr_number}|${row.merge_sha}`)) === null)
						await context.features.create(ATTESTATION, { library: repo, name: row.name, prNumber: row.pr_number, mergeSha: row.merge_sha });
				}
				for await (const record of walkRecords(context, ATTESTATION, { state: ["pending", "matching", "accepted"] })) await settle(context, record.key);
			},
		},
	});
}

export function reviewModules(library: LibraryPort): readonly FeatureModule[] {
	return [reviewModule(library), backfillModule(library), attestationModule(library)];
}
