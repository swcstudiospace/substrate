/** CF-SKILLS-10 withdrawal from agent roots, 11 rollout convergence. The projector's reports are its own ledger events. */
import { z } from "zod";
import type { SkillRollout, SkillRootObservation, SkillWithdrawal, SkillWithdrawalReceipt } from "../../catalogue/skills.ts";
import { action, type ActionContext, creation, feature, type FeatureDeps, type FeatureModule, query, type ServerContext, walkRecords } from "../../engine/types.ts";
import { latestApproved } from "./review.ts";
import { DAY_MS, HOUR_MS, Library, type LibraryPort, NONE, type None, Note, registryRows, Sha, SkillName, Slug, text, wrongLibrary, written } from "./shared.ts";

export const WITHDRAWAL = "CF-SKILLS-10";
export const ROLLOUT = "CF-SKILLS-11";

/** The projector's events. It holds the `substrate` surface token, so only that writer is believed. */
export const OBSERVED_ACTION = "skills.root.observed";
export const RECEIPT_ACTION = "skills.root.receipt";

export const ROLLOUT_DEADLINE_MS = HOUR_MS;

const rootId = (entry: { host: string; root: string }): string => `${entry.host}:${entry.root}`;

const Observed = z.object({
	host: z.string().min(1).max(100),
	library_sha: Sha,
	roots: z.array(
		z.object({
			root: z.string().min(1).max(100),
			linked: z.array(z.string()).default([]),
			diverged: z.array(z.string()).default([]),
			foreign: z.array(z.string()).default([]),
		}),
	),
});

/** The newest thing each root said about `name`, oldest report first. */
async function observations(deps: FeatureDeps, name: string, since: string): Promise<SkillRootObservation[]> {
	const latest = new Map<string, SkillRootObservation>();
	for (const event of await written(deps, OBSERVED_ACTION, "substrate", since)) {
		const report = Observed.safeParse(event.payload);
		if (!report.success) continue;
		const { host, library_sha, roots } = report.data;
		for (const entry of roots) {
			const id = rootId({ host, root: entry.root });
			// Events are newest first, so the first one seen for a root stands.
			if (latest.has(id)) continue;
			const state = entry.linked.includes(name) ? "linked" : entry.diverged.includes(name) ? "diverged_copy" : entry.foreign.includes(name) ? "foreign_link" : "absent";
			latest.set(id, { host, root: entry.root, state, librarySha: library_sha, observedAt: event.ts });
		}
	}
	return [...latest.values()].reverse();
}

// ── CF-SKILLS-10 ────────────────────────────────────────────────────────────

export interface WithdrawalData extends SkillWithdrawal {
	/** The retiring decision this withdrawal answers. */
	readonly decidedAt: string;
	readonly receipts: readonly SkillWithdrawalReceipt[];
}

const Receipt = z.object({ key: z.string(), host: z.string().min(1).max(100), receipts: z.array(z.object({ root: z.string().min(1).max(100), action: z.enum(["unlinked", "absent", "kept_foreign"]), at: z.string() })) });

async function receiptsOf(deps: FeatureDeps, key: string, since: string): Promise<SkillWithdrawalReceipt[]> {
	const latest = new Map<string, SkillWithdrawalReceipt>();
	for (const event of await written(deps, RECEIPT_ACTION, "substrate", since)) {
		if (text(event, "key") !== key) continue;
		const report = Receipt.safeParse(event.payload);
		if (!report.success) continue;
		for (const entry of report.data.receipts) {
			const id = rootId({ host: report.data.host, root: entry.root });
			if (!latest.has(id)) latest.set(id, { host: report.data.host, ...entry });
		}
	}
	return [...latest.values()];
}

const retiringTime = async (deps: FeatureDeps, name: string): Promise<{ decidedAt: string | null; approved: boolean }> => {
	const rows = (await registryRows(deps)).filter((row) => row.name === name);
	const decided = rows.flatMap((row) => (row.state === "retired" && row.decided_at ? [row.decided_at] : [])).sort();
	return { decidedAt: decided.at(-1) ?? null, approved: rows.some((row) => row.state === "approved") };
};

function withdrawalModule(): FeatureModule {
	const collected = new WeakMap<object, SkillWithdrawalReceipt[]>();
	const reporting = (from: readonly string[], to: "partial" | "complete", event?: string) =>
		action<WithdrawalData, None>({
			from,
			to,
			role: "surface",
			input: NONE,
			guard: async (context) => {
				const { deps, record } = context;
				const receipts = await receiptsOf(deps, record.key, record.createdAt);
				if (receipts.length === 0) return "no projector has reported";
				collected.set(context, receipts);
				const done = new Set(receipts.filter((r) => r.action !== "kept_foreign").map(rootId));
				const expected = record.data.roots.length > 0 ? record.data.roots : receipts.map(rootId);
				const all = expected.every((root) => done.has(root));
				return all === (to === "complete") ? null : all ? "every root has reported" : "expected roots have not all reported";
			},
			data: (context) => ({ ...context.record.data, receipts: collected.get(context) ?? [] }),
			...(event === undefined ? {} : { event }),
		});
	const advance = async (context: ServerContext) => {
		// Complete records only ever cancel, and accumulate: the registry is asked once for all of them.
		const rows = await registryRows(context.deps).catch(() => []);
		const approved = latestApproved(rows);
		for await (const record of walkRecords<WithdrawalData>(context, WITHDRAWAL, { state: ["requested", "ordered", "partial", "complete"] })) {
			if (record.state === "complete" && !approved.has(record.data.name)) continue;
			if ((await context.features.act(WITHDRAWAL, record.key, "cancel")).ok || record.state === "requested" || record.state === "complete") continue;
			if (!(await context.features.act(WITHDRAWAL, record.key, "complete")).ok && record.state === "ordered") await context.features.act(WITHDRAWAL, record.key, "partial");
		}
	};
	return feature<WithdrawalData>({
		id: WITHDRAWAL,
		read: "surface",
		create: creation<WithdrawalData, { library: string; name: string; decidedAt: string; reason: string }>({
			role: "surface",
			input: z.strictObject({ library: Library, name: SkillName, decidedAt: z.string().max(40), reason: Note }),
			key: (input) => `${input.library}|${input.name}|${input.decidedAt}`,
			guard: async ({ deps, input, actor }) => {
				if (!actor.isServer && !actor.isOperator) return "only an operator requests a withdrawal";
				const refusal = wrongLibrary(deps, input.library);
				if (refusal) return refusal;
				const { decidedAt, approved } = await retiringTime(deps, input.name);
				if (approved) return "the skill has an approved registry row";
				return decidedAt === input.decidedAt ? null : "that is not the time the skill was retired";
			},
			data: ({ input, actor }) => ({ name: input.name, reason: input.reason, requestedBy: actor.surface, roots: [], decidedAt: input.decidedAt, receipts: [] }),
		}),
		actions: {
			order: action<WithdrawalData, { roots: { host: string; root: string }[] }>({
				from: ["requested"],
				to: "ordered",
				role: "operator",
				input: z.strictObject({ roots: z.array(z.strictObject({ host: Slug, root: Slug })).max(200).default([]) }),
				guard: async ({ deps, record, actor }) => {
					if (actor.isServer) return "an operator confirms a withdrawal";
					return (await retiringTime(deps, record.data.name)).approved ? "the skill has an approved registry row" : null;
				},
				data: async ({ deps, record, input }) => {
					const seen = await observations(deps, record.data.name, new Date(deps.now().getTime() - 7 * DAY_MS).toISOString());
					const roots = new Set([...seen.filter((o) => o.state !== "absent").map(rootId), ...input.roots.map(rootId)]);
					return { ...record.data, roots: [...roots].sort() };
				},
				event: "skills.withdrawal.ordered",
			}),
			cancel: action<WithdrawalData, None>({
				from: ["requested", "ordered", "partial", "complete"],
				to: "cancelled",
				role: "surface",
				input: NONE,
				guard: async ({ deps, record, actor }) => {
					if ((await retiringTime(deps, record.data.name)).approved) return null;
					return record.state === "requested" && actor.isOperator ? null : "the name has not been approved again";
				},
			}),
			partial: reporting(["ordered"], "partial"),
			complete: reporting(["ordered", "partial"], "complete", "skills.withdrawal.completed"),
		},
		queries: {
			/** Every standing order: the names a projector must unlink and must not link again. */
			orders: query<None>({
				role: "surface",
				input: NONE,
				run: async (context) => {
					const orders = [];
					for await (const record of walkRecords<WithdrawalData>(context, WITHDRAWAL, { state: ["ordered", "partial", "complete"] })) orders.push({ key: record.key, name: record.data.name, state: record.state });
					return orders;
				},
			}),
		},
		observe: { wants: (event) => event.payload["action"] === RECEIPT_ACTION, handle: (_event, context) => advance(context) },
		sweep: {
			everySeconds: 120,
			run: async (context) => {
				const rows = await registryRows(context.deps).catch(() => []);
				const approved = latestApproved(rows);
				const library = context.deps.config.skills.repo;
				for (const row of rows) {
					if (row.state !== "retired" || !row.decided_at || approved.has(row.name)) continue;
					const key = `${library}|${row.name}|${row.decided_at}`;
					if ((await context.features.get(WITHDRAWAL, key)) === null)
						await context.features.create(WITHDRAWAL, { library, name: row.name, decidedAt: row.decided_at, reason: row.reason || "retired from the registry" });
				}
				await advance(context);
			},
		},
	});
}

// ── CF-SKILLS-11 ────────────────────────────────────────────────────────────

export interface RolloutData extends SkillRollout {
	readonly observations: readonly SkillRootObservation[];
	/** `host:root` of the roots not linked when the rollout was last judged. */
	readonly missing: readonly string[];
}

function rolloutModule(library: LibraryPort): FeatureModule {
	const judged = new WeakMap<object, { observations: SkillRootObservation[]; missing: string[] }>();
	const judge = async (context: ActionContext<RolloutData, None>) => {
		const { deps, record } = context;
		const port = library(deps);
		const at: SkillRootObservation[] = [];
		const contained = new Map<string, boolean>();
		const reported = await observations(deps, record.data.name, new Date(Date.parse(record.createdAt) - DAY_MS).toISOString());
		// Brings the mirror up to what the hosts have synced before ancestry is asked.
		if (reported.length > 0) await port.mainSha();
		for (const entry of reported) {
			let past = contained.get(entry.librarySha);
			if (past === undefined) {
				past = await port.contains(entry.librarySha, record.data.mergeSha);
				contained.set(entry.librarySha, past);
			}
			if (past) at.push(entry);
		}
		const linked = new Set(at.filter((o) => o.state === "linked").map(rootId));
		const missing = [...new Set([...record.data.expectedRoots, ...at.map(rootId)])].filter((root) => !linked.has(root));
		const result = { observations: at, missing };
		judged.set(context, result);
		return result;
	};
	const move = (from: readonly string[], to: string, accept: (result: { observations: SkillRootObservation[]; missing: string[] }, context: ActionContext<RolloutData, None>) => string | null, event?: string) =>
		action<RolloutData, None>({
			from,
			to,
			role: "surface",
			input: NONE,
			guard: async (context) => accept(await judge(context), context),
			data: (context) => ({ ...context.record.data, ...judged.get(context) }),
			...(event === undefined ? {} : { event }),
		});
	const advance = async (context: ServerContext) => {
		for await (const record of walkRecords(context, ROLLOUT, { state: ["announced", "converging", "lagging"] })) {
			const { features } = context;
			if ((await features.act(ROLLOUT, record.key, "supersede")).ok) continue;
			if (record.state === "announced") await features.act(ROLLOUT, record.key, "report");
			if (!(await features.act(ROLLOUT, record.key, "converge")).ok) await features.act(ROLLOUT, record.key, "lag");
		}
	};
	return feature<RolloutData>({
		id: ROLLOUT,
		read: "surface",
		create: creation<RolloutData, { library: string; name: string; mergeSha: string }>({
			role: "surface",
			input: z.strictObject({ library: Library, name: SkillName, mergeSha: Sha }),
			key: (input) => `${input.library}|${input.name}|${input.mergeSha}`,
			guard: async ({ deps, input }) =>
				wrongLibrary(deps, input.library) ??
				((await registryRows(deps)).some((row) => row.name === input.name && row.merge_sha === input.mergeSha && row.state === "approved") ? null : "the registry holds no approved row for that merge"),
			data: async ({ deps, input }) => {
				const now = deps.now().getTime();
				const active = await observations(deps, input.name, new Date(now - DAY_MS).toISOString());
				return { name: input.name, mergeSha: input.mergeSha, expectedRoots: active.map(rootId), deadline: new Date(now + ROLLOUT_DEADLINE_MS).toISOString(), observations: [], missing: [] };
			},
		}),
		actions: {
			report: move(["announced"], "converging", (result) => (result.observations.length > 0 ? null : "no root has reported at or past the merge")),
			converge: move(["converging", "lagging"], "converged", (result) => (result.observations.length > 0 && result.missing.length === 0 ? null : "not every expected root links the skill"), "skills.rollout.converged"),
			lag: move(
				["announced", "converging"],
				"lagging",
				(result, { record, deps }) => {
					if (deps.now().getTime() < Date.parse(record.data.deadline)) return "the deadline has not passed";
					if (record.state === "announced") return result.observations.length === 0 ? null : "a root has reported";
					return result.missing.length > 0 ? null : "no root is missing";
				},
				"skills.rollout.lagging",
			),
			supersede: action<RolloutData, None>({
				from: ["announced", "converging", "lagging"],
				to: "superseded",
				role: "surface",
				input: NONE,
				guard: async ({ deps, record }) => {
					const latest = latestApproved(await registryRows(deps)).get(record.data.name);
					return latest?.merge_sha && latest.merge_sha !== record.data.mergeSha ? null : "no later merge changes the skill";
				},
			}),
		},
		observe: { wants: (event) => event.payload["action"] === OBSERVED_ACTION, handle: (_event, context) => advance(context) },
		sweep: {
			everySeconds: 120,
			run: async (context) => {
				const rows = await registryRows(context.deps).catch(() => null);
				if (rows === null) return;
				const repo = context.deps.config.skills.repo;
				for (const row of latestApproved(rows).values()) {
					if (row.merge_sha && (await context.features.get(ROLLOUT, `${repo}|${row.name}|${row.merge_sha}`)) === null)
						await context.features.create(ROLLOUT, { library: repo, name: row.name, mergeSha: row.merge_sha });
				}
				await advance(context);
			},
		},
	});
}

export function fleetModules(library: LibraryPort): readonly FeatureModule[] {
	return [withdrawalModule(), rolloutModule(library)];
}
