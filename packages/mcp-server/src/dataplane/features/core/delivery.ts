/**
 * CF-CORE-11 submodule pin bump train and CF-CORE-12 speculative merge train. A trusted CI runner reports on the ledger:
 * `{ action: "pin.combination", repo, combination, outcome: "checked_out" | "passed" | "failed" }` and
 * `{ action: "train.check", repo, head, stack, outcome: "passed" | "failed" }`.
 */
import { z } from "zod";
import type { MergeTrain, PinBump } from "../../catalogue/core.ts";
import { action, creation, feature, query, trustedRunner, writerOf, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { allRecords, Empty, field, GitSha, LEDGER_DOWN, ledgerHas, RepoName, sha256Sync, Short } from "./shared.ts";
import { gitRepoSource, type RepoSourceFactory } from "./repo.ts";

const PIN = "CF-CORE-11";
const TRAIN = "CF-CORE-12";
const PIN_ACTION = "pin.combination";
const CHECK_ACTION = "train.check";
const NO_REPO = "the repository cannot be read, so nothing moves";

/** The pins of a tree as one digest: what a composed suite ran against. */
export const combinationOf = (pins: ReadonlyMap<string, string>): string => sha256Sync(JSON.stringify([...pins].sort(([a], [b]) => a.localeCompare(b))));

// --- CF-CORE-11 ---

export interface PinData extends Pick<PinBump, "repo" | "submodule" | "fromSha" | "toSha"> {
	readonly generation: number;
	readonly combination?: string;
	readonly testedBase?: string;
	readonly commit?: string;
}

const PinInput = z.strictObject({ repo: RepoName, submodule: Short, fromSha: GitSha, toSha: GitSha, generation: z.number().int().min(1).max(1000).default(1) });
type PinInput = z.infer<typeof PinInput>;

/** Base head and the combination this bump would make on it. */
async function proposedCombination(source: RepoSourceFactory, context: ServerContext, data: PinData): Promise<{ base: string; combination: string; pinned: string | undefined } | null> {
	const repo = source(context.deps);
	const base = await repo.baseHead(data.repo);
	const pins = base === null ? null : await repo.gitlinks(data.repo, base);
	if (base === null || pins === null) return null;
	const pinned = pins.get(data.submodule);
	return { base, pinned, combination: combinationOf(new Map(pins).set(data.submodule, data.toSha)) };
}

function ciSaid(context: ServerContext, repo: string, combination: string, outcome: string): Promise<boolean | null> {
	const { config } = context.deps;
	return ledgerHas(context, { action: PIN_ACTION }, (event) => trustedRunner(config, writerOf(event)) && field(event, "repo") === repo && field(event, "combination") === combination && field(event, "outcome") === outcome);
}

function pinModule(source: RepoSourceFactory): FeatureModule {
	const bumps = (context: ServerContext, data: PinData) => allRecords<PinData>(context, PIN, { keyPrefix: `${data.repo}|${data.submodule}|` });
	const newer = async (context: ServerContext & { record: FeatureRecord<PinData> }): Promise<boolean> => {
		const { record } = context;
		return (await bumps(context, record.data)).some((other) => other.data.toSha !== record.data.toSha && other.createdAt > record.createdAt && other.state !== "red");
	};
	const reported = (outcome: string) => async (context: ServerContext & { record: FeatureRecord<PinData> }): Promise<string | null> => {
		const { data } = context.record;
		const said = data.combination === undefined ? false : await ciSaid(context, data.repo, data.combination, outcome);
		if (said === null) return LEDGER_DOWN;
		return said ? null : `CI has not reported ${outcome} for this combination`;
	};
	return feature<PinData>({
		id: PIN,
		read: "surface",
		create: creation<PinData, PinInput>({
			role: "surface",
			input: PinInput,
			key: (input) => `${input.repo}|${input.submodule}|${input.toSha}${input.generation === 1 ? "" : `#${input.generation}`}`,
			repo: (input) => input.repo,
			async guard(context) {
				const { input, actor } = context;
				if (input.generation !== 1 && !actor.isServer) return "only the server opens a retest";
				const repo = source(context.deps);
				const base = await repo.baseHead(input.repo);
				const pins = base === null ? null : await repo.gitlinks(input.repo, base);
				if (pins === null) return NO_REPO;
				return pins.get(input.submodule) === input.fromSha ? null : "the base branch does not pin the submodule at fromSha";
			},
			data: ({ input }) => input,
			async effect(context) {
				for (const other of await bumps(context, context.record.data)) {
					if (other.state === "proposed" && other.key !== context.record.key) await context.features.act(PIN, other.key, "supersede", {});
				}
			},
			event: "core.pin.proposed",
		}),
		actions: {
			test: action<PinData, Record<string, never>>({
				from: ["proposed"],
				to: "testing",
				role: "surface",
				input: Empty,
				async guard(context) {
					const next = await proposedCombination(source, context, context.record.data);
					if (next === null) return NO_REPO;
					const out = await ciSaid(context, context.record.data.repo, next.combination, "checked_out");
					if (out === null) return LEDGER_DOWN;
					return out ? null : "the combination has not been checked out in isolation";
				},
				async data(context) {
					const next = await proposedCombination(source, context, context.record.data);
					return { ...context.record.data, ...(next === null ? {} : { combination: next.combination, testedBase: next.base }) };
				},
			}),
			pass: action<PinData, Record<string, never>>({ from: ["testing"], to: "green", role: "surface", input: Empty, guard: reported("passed") }),
			fail: action<PinData, Record<string, never>>({ from: ["testing"], to: "red", role: "surface", input: Empty, guard: reported("failed") }),
			merge: action<PinData, { commit: string }>({
				from: ["green"],
				to: "merged",
				role: "operator",
				input: z.strictObject({ commit: GitSha }),
				event: "core.pin.merged",
				async guard(context) {
					const { data } = context.record;
					const { commit } = context.input;
					if (await newer(context)) return "upstream moved: a newer revision is proposed";
					const repo = source(context.deps);
					const head = await repo.baseHead(data.repo);
					const pins = await repo.gitlinks(data.repo, commit);
					if (head === null || pins === null) return NO_REPO;
					if ((await repo.isAncestor(data.repo, commit, head)) !== true) return "the commit is not on the base branch";
					if ((await repo.firstParent(data.repo, commit)) !== data.testedBase) return "the base branch moved after the combination passed; retest it";
					return combinationOf(pins) === data.combination ? null : "the merged pins are not the combination that passed";
				},
				data: ({ record, input }) => ({ ...record.data, commit: input.commit }),
			}),
			supersede: action<PinData, Record<string, never>>({
				from: ["proposed", "green"],
				to: "superseded",
				role: "surface",
				input: Empty,
				async guard(context) {
					const { record } = context;
					if (record.state === "proposed") return (await newer(context)) ? null : "no newer revision is proposed";
					const next = await proposedCombination(source, context, record.data);
					if (next === null) return NO_REPO;
					if (next.pinned === record.data.toSha) return "the base branch already pins this revision; record the merge";
					return next.base === record.data.testedBase ? "the base branch has not moved" : null;
				},
				async effect(context) {
					const { data } = context.moved;
					if (context.record.state !== "green" || (await newer(context))) return;
					const next = await proposedCombination(source, context, data);
					if (next?.pinned === undefined) return;
					await context.features.create(PIN, { repo: data.repo, submodule: data.submodule, fromSha: next.pinned, toSha: data.toSha, generation: data.generation + 1 });
				},
			}),
		},
		queries: {
			combination: query<{ repo: string; submodule: string; toSha: string }>({
				role: "surface",
				input: z.strictObject({ repo: RepoName, submodule: Short, toSha: GitSha }),
				async run(context) {
					const next = await proposedCombination(source, context, { ...context.input, fromSha: "", generation: 1 });
					return next === null ? { available: false, reason: NO_REPO } : { available: true, base: next.base, combination: next.combination };
				},
			}),
		},
		sweep: {
			everySeconds: 60,
			async run(context) {
				for (const record of await allRecords<PinData>(context, PIN, { state: ["proposed", "testing", "green"] })) {
					if (record.state === "proposed") await context.features.act(PIN, record.key, "test", {});
					else if (record.state === "green") await context.features.act(PIN, record.key, "supersede", {});
					else if (!(await context.features.act(PIN, record.key, "pass", {})).ok) await context.features.act(PIN, record.key, "fail", {});
				}
			},
		},
	});
}

// --- CF-CORE-12 ---

export interface TrainData extends Pick<MergeTrain, "repo" | "position" | "branch" | "head"> {
	/** Heads of the entries the speculative base holds, front first. */
	readonly baseStack: readonly string[];
	readonly why?: string;
}

const TrainInput = z.strictObject({ repo: RepoName, branch: Short, head: GitSha, position: z.number().int().min(1).max(1_000_000).optional() });
type TrainInput = z.infer<typeof TrainInput>;

const entries = (context: ServerContext, repo: string) => allRecords<TrainData>(context, TRAIN, { keyPrefix: `${repo}|` });
const order = (a: FeatureRecord<TrainData>, b: FeatureRecord<TrainData>): number => a.data.position - b.data.position || a.createdAt.localeCompare(b.createdAt) || a.key.localeCompare(b.key);

/** Entries still in front of `record`, front first. */
async function ahead(context: ServerContext, record: FeatureRecord<TrainData>): Promise<FeatureRecord<TrainData>[]> {
	return (await entries(context, record.data.repo)).filter((other) => other.key !== record.key && other.state !== "landed" && other.state !== "ejected" && order(other, record) < 0).sort(order);
}

/** The stack `record` must be checked on now: the base head, everything in front, then itself. */
async function stackOf(source: RepoSourceFactory, context: ServerContext, record: FeatureRecord<TrainData>): Promise<{ base: string; heads: string[]; digest: string } | null> {
	const base = await source(context.deps).baseHead(record.data.repo);
	if (base === null) return null;
	const heads = (await ahead(context, record)).map((entry) => entry.data.head);
	return { base, heads, digest: sha256Sync([base, ...heads, record.data.head].join("\n")) };
}

/** Whether CI reported `outcome` for this head on the current stack; a result for an older head or stack is discarded. */
async function checked(source: RepoSourceFactory, context: ServerContext, record: FeatureRecord<TrainData>, outcome: string): Promise<string | null> {
	const stack = await stackOf(source, context, record);
	if (stack === null) return NO_REPO;
	const { repo, head } = record.data;
	const { config } = context.deps;
	const found = await ledgerHas(
		context,
		{ action: CHECK_ACTION },
		(event) => trustedRunner(config, writerOf(event)) && field(event, "repo") === repo && field(event, "head") === head && field(event, "stack") === stack.digest && field(event, "outcome") === outcome,
	);
	if (found === null) return LEDGER_DOWN;
	return found ? null : `no ${outcome} result for this head on the current stack`;
}

/** Why the entry cannot stay in the train: a moved branch, a conflict with the base, or a failed check. */
async function failure(source: RepoSourceFactory, context: ServerContext, record: FeatureRecord<TrainData>): Promise<{ why: string } | { keep: string }> {
	const repo = source(context.deps);
	const [branchHead, base] = await Promise.all([repo.branchHead(record.data.repo, record.data.branch), repo.baseHead(record.data.repo)]);
	if (branchHead === null || base === null) return { keep: NO_REPO };
	if (branchHead !== record.data.head) return { why: "a new head was pushed" };
	if ((await repo.conflicts(record.data.repo, base, record.data.head)) === true) return { why: "the head conflicts with the base branch" };
	const failed = await checked(source, context, record, "failed");
	return failed === null ? { why: "checks failed on the stacked base" } : { keep: "no conflict or failure was found" };
}

function trainModule(source: RepoSourceFactory): FeatureModule {
	return feature<TrainData>({
		id: TRAIN,
		read: "surface",
		create: creation<TrainData, TrainInput>({
			role: "surface",
			input: TrainInput,
			key: (input) => `${input.repo}|${input.branch}|${input.head}`,
			repo: (input) => input.repo,
			async guard(context) {
				const { input, actor } = context;
				if (input.position !== undefined && !actor.isOperator) return "only a maintainer reorders the train";
				const head = await source(context.deps).branchHead(input.repo, input.branch);
				if (head === null) return NO_REPO;
				return head === input.head ? null : "that is not the head of the branch";
			},
			async data(context) {
				const { input } = context;
				const position = input.position ?? Math.max(0, ...(await entries(context, input.repo)).map((entry) => entry.data.position)) + 1;
				return { repo: input.repo, branch: input.branch, head: input.head, position, baseStack: [] };
			},
		}),
		actions: {
			speculate: action<TrainData, Record<string, never>>({
				from: ["queued"],
				to: "speculating",
				role: "surface",
				input: Empty,
				async guard(context) {
					const waiting = (await ahead(context, context.record)).find((entry) => entry.state === "queued");
					return waiting === undefined ? null : `${waiting.data.branch} is ahead and not yet in the speculative base`;
				},
				async data(context) {
					return { ...context.record.data, baseStack: (await ahead(context, context.record)).map((entry) => entry.data.head) };
				},
			}),
			pass: action<TrainData, Record<string, never>>({
				from: ["speculating"],
				to: "passed",
				role: "surface",
				input: Empty,
				async guard(context) {
					const head = await source(context.deps).branchHead(context.record.data.repo, context.record.data.branch);
					if (head === null) return NO_REPO;
					if (head !== context.record.data.head) return "a new head was pushed; results for the old head are discarded";
					return checked(source, context, context.record, "passed");
				},
				async data(context) {
					return { ...context.record.data, baseStack: (await ahead(context, context.record)).map((entry) => entry.data.head) };
				},
			}),
			eject: action<TrainData, Record<string, never>>({
				from: ["speculating"],
				to: "ejected",
				role: "surface",
				input: Empty,
				event: "core.merge.ejected",
				async guard(context) {
					const found = await failure(source, context, context.record);
					return "why" in found ? null : found.keep;
				},
				async data(context) {
					const found = await failure(source, context, context.record);
					return { ...context.record.data, ...("why" in found ? { why: found.why } : {}) };
				},
			}),
			land: action<TrainData, Record<string, never>>({
				from: ["passed"],
				to: "landed",
				role: "surface",
				input: Empty,
				event: "core.merge.landed",
				async guard(context) {
					const { record } = context;
					if ((await ahead(context, record)).length > 0) return "an entry ahead has not landed";
					const repo = source(context.deps);
					const base = await repo.baseHead(record.data.repo);
					if (base === null) return NO_REPO;
					return (await repo.isAncestor(record.data.repo, record.data.head, base)) === true ? null : "the base branch does not contain the head";
				},
			}),
			requeue: action<TrainData, Record<string, never>>({
				from: ["passed"],
				to: "queued",
				role: "surface",
				input: Empty,
				async guard(context) {
					const { record } = context;
					const ejected = (await entries(context, record.data.repo)).some((entry) => entry.state === "ejected" && record.data.baseStack.includes(entry.data.head));
					return ejected ? null : "no entry ahead was ejected";
				},
				data: ({ record }) => ({ ...record.data, baseStack: [] }),
			}),
			repush: action<TrainData, { head: string }>({
				from: ["ejected"],
				to: "queued",
				role: "owner",
				input: z.strictObject({ head: GitSha }),
				async guard(context) {
					const { data } = context.record;
					if (context.input.head === data.head) return "push a new head first";
					const head = await source(context.deps).branchHead(data.repo, data.branch);
					if (head === null) return NO_REPO;
					return head === context.input.head ? null : "that is not the head of the branch";
				},
				data({ record, input }) {
					const { why: _w, ...rest } = record.data;
					return { ...rest, head: input.head, baseStack: [] };
				},
			}),
		},
		queries: {
			stack: query<{ repo: string; branch: string; head: string }>({
				role: "surface",
				input: z.strictObject({ repo: RepoName, branch: Short, head: GitSha }),
				async run(context) {
					const key = `${context.input.repo}|${context.input.branch}|${context.input.head}`;
					const record = await context.features.get<TrainData>(TRAIN, key);
					return record === null ? null : stackOf(source, context, record);
				},
			}),
		},
		sweep: {
			everySeconds: 30,
			async run(context) {
				const open = await allRecords<TrainData>(context, TRAIN, { state: ["queued", "speculating", "passed"] });
				for (const record of open.sort(order)) {
					if (record.state === "queued") await context.features.act(TRAIN, record.key, "speculate", {});
					else if (record.state === "speculating") {
						if (!(await context.features.act(TRAIN, record.key, "eject", {})).ok) await context.features.act(TRAIN, record.key, "pass", {});
					} else if (!(await context.features.act(TRAIN, record.key, "requeue", {})).ok) await context.features.act(TRAIN, record.key, "land", {});
				}
			},
		},
	});
}

export function deliveryModules(source: RepoSourceFactory = gitRepoSource()): readonly FeatureModule[] {
	return [pinModule(source), trainModule(source)];
}
