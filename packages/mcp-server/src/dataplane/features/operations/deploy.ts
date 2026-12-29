/** CF-OPERATIONS-01 deploy attempts, 02 commit-bound gate receipts and 03 rollback safety verdicts. */
import { z } from "zod";
import type { DeployAttempt, GateReceiptRecord, RollbackAssessment } from "../../catalogue/operations.ts";
import { action, creation, feature, query, walkRecords, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { Commit, Empty, F, hostJob, Iso, iso, Name, Reason } from "./shared.ts";

const PRE_SWAP = ["resolve", "disk", "build", "preflight", "gate", "freeze"] as const;
const POST_SWAP = ["restart", "health", "stores"] as const;
export const GATE_VALID_SECONDS = 86_400;

/** The commit of the release directory this server is running from; null when it does not run from a release. */
export function runningRelease(directory: string = import.meta.dir): string | null {
	return /\/releases\/([0-9a-f]{40}(?:[0-9a-f]{24})?)(?:\/|$)/.exec(directory)?.[1] ?? null;
}

const AttemptInput = z.strictObject({ host: Name, commit: Commit, attemptId: Name, tag: Name, previousCommit: Commit.nullable(), startedAt: Iso.optional() });
type AttemptInput = z.infer<typeof AttemptInput>;
const Exits = { preflightExit: z.number().int().min(0).max(255).optional(), gateExit: z.number().int().min(0).max(255).optional() };
const PublishInput = z.strictObject({ ...Exits });
const RefuseInput = z.strictObject({ ...Exits, failedStage: z.enum(PRE_SWAP) });
const RevertInput = z.strictObject({ ...Exits, failedStage: z.enum(POST_SWAP) });

type Attempt = FeatureRecord<DeployAttempt>;

/** The published attempts of a host that satisfy `wanted`. */
export async function publishedAttempts(context: ServerContext, host: string, wanted: (record: Attempt) => boolean): Promise<Attempt[]> {
	const found: Attempt[] = [];
	for await (const record of walkRecords<DeployAttempt>(context, F.deploy, { keyPrefix: `${host}|`, state: "published" })) if (wanted(record)) found.push(record);
	return found;
}

const openBake = (context: ServerContext, data: DeployAttempt) => context.features.create(F.bake, { attemptId: data.attemptId, host: data.host, commit: data.commit, startedAt: data.startedAt });

function deployModule(releaseCommit: () => string | null): FeatureModule {
	const finished = (data: DeployAttempt, input: { preflightExit?: number | undefined; gateExit?: number | undefined }, context: ServerContext): DeployAttempt => ({
		...data,
		preflightExit: input.preflightExit ?? data.preflightExit,
		gateExit: input.gateExit ?? data.gateExit,
		finishedAt: iso(context),
	});
	return feature<DeployAttempt>({
		id: F.deploy,
		read: "surface",
		create: creation<DeployAttempt, AttemptInput>({
			role: "surface",
			input: AttemptInput,
			key: (input) => `${input.host}|${input.commit}|${input.attemptId}`,
			guard: ({ actor }) => (hostJob(actor) ? null : "only the substrate surface on the deploying host opens an attempt"),
			data: (context) => {
				const { startedAt, ...input } = context.input;
				return { ...input, startedAt: startedAt ?? iso(context), preflightExit: null, gateExit: null, failedStage: null, finishedAt: null };
			},
			event: "operations.deploy.started",
		}),
		actions: {
			publish: action<DeployAttempt, z.infer<typeof PublishInput>>({
				from: ["started"],
				to: "published",
				role: "owner",
				input: PublishInput,
				event: "operations.deploy.published",
				guard: ({ record }) => (releaseCommit() === record.data.commit ? null : "the answering server is not running the release of this commit"),
				data: (context) => finished(context.record.data, context.input, context),
				async effect(context) {
					const { data } = context.moved;
					await openBake(context, data);
					if (data.tag === "rollback") {
						for (const left of await publishedAttempts(context, data.host, (other) => other.data.commit === data.previousCommit)) await context.features.act(F.deploy, left.key, "supersede", {});
						if (data.previousCommit !== null) await context.features.act(F.rollback, `${data.host}|${data.previousCommit}|${data.commit}`, "execute", {});
					}
					for await (const freeze of walkRecords<{ exemptTag: string | null }>(context, F.freeze, { state: "exempted" })) {
						if (freeze.data.exemptTag === data.tag) await context.features.act(F.freeze, freeze.key, "reactivate", {});
					}
				},
			}),
			refuse: action<DeployAttempt, z.infer<typeof RefuseInput>>({
				from: ["started"],
				to: "refused",
				role: "owner",
				input: RefuseInput,
				event: "operations.deploy.refused",
				data: (context) => ({ ...finished(context.record.data, context.input, context), failedStage: context.input.failedStage }),
			}),
			revert: action<DeployAttempt, z.infer<typeof RevertInput>>({
				from: ["started"],
				to: "reverted",
				role: "owner",
				input: RevertInput,
				event: "operations.deploy.reverted",
				guard: ({ record }) => (record.data.previousCommit !== null && releaseCommit() === record.data.previousCommit ? null : "the answering server is not running the previous release"),
				data: (context) => ({ ...finished(context.record.data, context.input, context), failedStage: context.input.failedStage }),
			}),
			supersede: action<DeployAttempt, Empty>({
				from: ["published"],
				to: "reverted",
				role: "server",
				input: Empty,
				event: "operations.deploy.reverted",
				async guard(context) {
					const { data } = context.record;
					const rollbacks = await publishedAttempts(context, data.host, ({ data: other }) => other.tag === "rollback" && other.previousCommit === data.commit && other.commit !== data.commit && other.startedAt >= data.startedAt);
					return rollbacks.length > 0 ? null : "no later rollback attempt on this host left this release";
				},
			}),
		},
		queries: {
			current: query<{ host: string }>({
				role: "surface",
				input: z.strictObject({ host: Name }),
				async run(context) {
					const published = await publishedAttempts(context, context.input.host, () => true);
					const newest = published.sort((a, b) => b.data.startedAt.localeCompare(a.data.startedAt))[0];
					return { commit: newest?.data.commit ?? null, attempt: newest?.key ?? null };
				},
			}),
		},
		/** Reopens a watch whose creation failed; creating an existing one replays. */
		sweep: {
			everySeconds: 300,
			async run(context) {
				for await (const record of walkRecords<DeployAttempt>(context, F.deploy, { state: "published" })) {
					if (record.data.finishedAt !== null && Date.parse(record.data.finishedAt) > context.deps.now().getTime() - 1_800_000) await openBake(context, record.data);
				}
			},
		},
	});
}

// --- 02 gate receipts ---

export interface GateData extends GateReceiptRecord {
	/** Recorded by the deploy host's credential or an operator: only such a receipt can satisfy the gate. */
	readonly authoritative: boolean;
}

const GateInput = z.strictObject({
	commit: Commit,
	runName: Name,
	checks: z.array(z.strictObject({ id: Name, status: z.enum(["pass", "fail", "skip"]), ms: z.number().int().min(0) })).min(1).max(200),
	unavailable: z.string().max(400).nullable().default(null),
	kept: z.boolean().default(false),
});
type GateInput = z.infer<typeof GateInput>;

const failedIds = (data: GateData): string[] => data.checks.filter((check) => check.status === "fail").map((check) => check.id);
const passes = (data: GateData): boolean => data.unavailable === null && failedIds(data).length === 0 && data.checks.some((check) => check.status === "pass");

/** Receipts of the same commit recorded after `record` that may change its verdict: an advisory one never moves an authoritative one. */
async function laterReceipts(context: ServerContext, record: FeatureRecord<GateData>): Promise<FeatureRecord<GateData>[]> {
	const found: FeatureRecord<GateData>[] = [];
	for await (const other of walkRecords<GateData>(context, F.gate, { keyPrefix: `${record.data.commit}|` })) {
		if (other.key !== record.key && other.createdAt >= record.createdAt && (other.data.authoritative || !record.data.authoritative)) found.push(other);
	}
	return found;
}

/** Judges a recorded receipt from its rows, and lets a later receipt move an earlier undecided or failed one. */
async function judge(context: ServerContext, commit: string): Promise<void> {
	const receipts: FeatureRecord<GateData>[] = [];
	for await (const record of walkRecords<GateData>(context, F.gate, { keyPrefix: `${commit}|` })) receipts.push(record);
	for (const record of receipts) {
		if (record.state !== "recorded") continue;
		await context.features.act(F.gate, record.key, failedIds(record.data).length > 0 ? "fail" : record.data.unavailable !== null ? "unavailable" : "pass", {});
	}
	for (const record of receipts) {
		const current = await context.features.get<GateData>(F.gate, record.key);
		if (current?.state === "unavailable") {
			if (!(await context.features.act(F.gate, record.key, "supersede_pass", {})).ok) await context.features.act(F.gate, record.key, "supersede_fail", {});
		} else if (current?.state === "failed") await context.features.act(F.gate, record.key, "recover", {});
	}
}

const gateMove = (from: string, to: string, event: string | null, guard: (context: ServerContext & { record: FeatureRecord<GateData> }) => Promise<string | null> | string | null) =>
	action<GateData, Empty>({ from: [from], to, role: "server", input: Empty, guard, ...(event === null ? {} : { event }) });

const gate = feature<GateData>({
	id: F.gate,
	read: "surface",
	create: creation<GateData, GateInput>({
		role: "surface",
		input: GateInput,
		key: (input) => `${input.commit}|${input.runName}`,
		data: (context) => ({ ...context.input, authoritative: context.actor.isOperator || hostJob(context.actor), ranAt: iso(context), expiresAt: iso(context, GATE_VALID_SECONDS) }),
		effect: (context) => judge(context, context.record.data.commit),
		event: "operations.gate.recorded",
	}),
	actions: {
		pass: gateMove("recorded", "passed", null, ({ record }) => (passes(record.data) ? null : "not every required check passed")),
		fail: gateMove("recorded", "failed", null, ({ record }) => (failedIds(record.data).length > 0 ? null : "no check failed")),
		unavailable: gateMove("recorded", "unavailable", null, ({ record }) => (failedIds(record.data).length === 0 && record.data.unavailable !== null ? null : "the gate was not unavailable")),
		expire: gateMove("passed", "expired", "operations.gate.expired", (context) => (Date.parse(context.record.data.expiresAt) < context.deps.now().getTime() ? null : "the receipt is still valid")),
		supersede_pass: gateMove("unavailable", "passed", "operations.gate.superseded", async (context) =>
			(await laterReceipts(context, context.record)).some((other) => passes(other.data)) ? null : "no later receipt of this commit passed",
		),
		supersede_fail: gateMove("unavailable", "failed", "operations.gate.superseded", async (context) =>
			(await laterReceipts(context, context.record)).some((other) => failedIds(other.data).length > 0) ? null : "no later receipt of this commit failed",
		),
		recover: gateMove("failed", "passed", "operations.gate.superseded", async (context) => {
			const failed = failedIds(context.record.data);
			const fixed = (await laterReceipts(context, context.record)).some((other) => passes(other.data) && failed.every((id) => other.data.checks.some((check) => check.id === id && check.status === "pass")));
			return fixed ? null : "no other run of this commit passed every check this one failed";
		}),
	},
	queries: {
		verdict: query<{ commit: string }>({
			role: "surface",
			input: z.strictObject({ commit: Commit }),
			async run(context) {
				const now = context.deps.now().getTime();
				let passed: string | null = null;
				let failed = false;
				for await (const record of walkRecords<GateData>(context, F.gate, { keyPrefix: `${context.input.commit}|` })) {
					if (!record.data.authoritative) continue;
					if (record.state === "failed" || (record.state === "recorded" && failedIds(record.data).length > 0)) failed = true;
					else if (record.state === "passed" && Date.parse(record.data.expiresAt) > now) passed = record.key;
				}
				return { satisfied: passed !== null && !failed, receipt: passed };
			},
		}),
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			const commits = new Set<string>();
			for await (const record of walkRecords<GateData>(context, F.gate, { state: ["recorded", "unavailable", "failed", "passed"] })) {
				if (record.state === "passed") await context.features.act(F.gate, record.key, "expire", {});
				else commits.add(record.data.commit);
			}
			for (const commit of commits) await judge(context, commit);
		},
	},
});

// --- 03 rollback safety ---

export interface RollbackData extends RollbackAssessment {
	readonly overriddenBy?: string;
}

const RollbackInput = z.strictObject({
	host: Name,
	fromCommit: Commit,
	toCommit: Commit,
	stepsOnlyInFrom: z.array(z.strictObject({ step: z.number().int().min(1), name: Name, kind: z.enum(["expand", "contract"]) })).max(200),
	installedUnitsNotInTarget: z.array(Name).max(100),
});
type RollbackInput = z.infer<typeof RollbackInput>;

/** What stands in the way of the target release; empty when rollback is safe. The deploy script runs this when substrate is down. */
export function rollbackBlockers(facts: Pick<RollbackAssessment, "stepsOnlyInFrom" | "installedUnitsNotInTarget">): string[] {
	return [
		...facts.stepsOnlyInFrom.filter((step) => step.kind === "contract").map((step) => `contract step ${step.step} ${step.name}`),
		...facts.installedUnitsNotInTarget.map((unit) => `unit ${unit} has no entry file in the target`),
	];
}

const rollback = feature<RollbackData>({
	id: F.rollback,
	read: "surface",
	create: creation<RollbackData, RollbackInput>({
		role: "surface",
		input: RollbackInput,
		key: (input) => `${input.host}|${input.fromCommit}|${input.toCommit}`,
		guard: ({ actor }) => (hostJob(actor) ? null : "only the substrate surface on the host opens an assessment"),
		data: ({ input }) => ({ ...input, overrideReason: null }),
		async effect(context) {
			await context.features.act(F.rollback, context.record.key, rollbackBlockers(context.record.data).length === 0 ? "safe" : "unsafe", {});
		},
	}),
	actions: {
		safe: action<RollbackData, Empty>({
			from: ["assessing"],
			to: "safe",
			role: "server",
			input: Empty,
			event: "operations.rollback.assessed",
			guard: ({ record }) => rollbackBlockers(record.data).join("; ") || null,
		}),
		unsafe: action<RollbackData, Empty>({
			from: ["assessing"],
			to: "unsafe",
			role: "server",
			input: Empty,
			event: "operations.rollback.assessed",
			guard: ({ record }) => (rollbackBlockers(record.data).length > 0 ? null : "nothing blocks this rollback"),
		}),
		override: action<RollbackData, { reason: string }>({
			from: ["unsafe"],
			to: "overridden",
			role: "peer",
			input: z.strictObject({ reason: Reason }),
			event: "operations.rollback.overridden",
			guard: ({ actor, record }) => (actor.isOperator && !actor.isServer && actor.surface !== record.owner ? null : "only an operator other than the requester overrides an unsafe rollback"),
			data: ({ record, input, actor }) => ({ ...record.data, overrideReason: input.reason, overriddenBy: actor.surface }),
		}),
		execute: action<RollbackData, Empty>({
			from: ["safe", "overridden"],
			to: "executed",
			role: "server",
			input: Empty,
			event: "operations.rollback.executed",
			async guard(context) {
				const { data, createdAt } = context.record;
				const shown = await publishedAttempts(context, data.host, ({ data: attempt }) => attempt.commit === data.toCommit && attempt.finishedAt !== null && attempt.finishedAt >= createdAt);
				if (shown.length === 0) return "no deploy attempt shows the target commit current";
				const health = await context.deps.substrate.health();
				return health.index && health.eventsWritable ? null : "the index or the ledger is not writable";
			},
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for await (const record of walkRecords<RollbackData>(context, F.rollback, { state: ["assessing", "safe", "overridden"] })) {
				if (record.state !== "assessing") await context.features.act(F.rollback, record.key, "execute", {});
				else await context.features.act(F.rollback, record.key, rollbackBlockers(record.data).length === 0 ? "safe" : "unsafe", {});
			}
		},
	},
});

export function deployModules(releaseCommit: () => string | null = runningRelease): readonly FeatureModule[] {
	return [deployModule(releaseCommit), gate, rollback];
}
