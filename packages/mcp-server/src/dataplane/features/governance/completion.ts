/** CF-GOVERNANCE-11 forced completion ratification, 12 deferred completion approval retry, 13 claim mirror repair queue. */
import { z } from "zod";
import type { GovernanceApprovalAttempt, GovernanceForceRatification, GovernanceForcedCompletion, GovernanceMirrorAttempt, GovernanceMirrorRepair, GovernancePendingApproval } from "../../catalogue/governance.ts";
import type { Surface } from "../../../types.ts";
import { action, creation, feature, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { after, attempt, holds, Id, nodeOf, parties, past, Reason, records, service, sha256, stash, SurfaceName, type GatedRetry } from "./common.ts";

const FORCED = "CF-GOVERNANCE-11";
const APPROVAL = "CF-GOVERNANCE-12";
const MIRROR = "CF-GOVERNANCE-13";
const REVIEW_SECONDS = 86_400;
const MAX_ATTEMPTS = 6;
const backoff = (attempts: number): number => Math.min(30 * 2 ** attempts, 1800);
const none = z.strictObject({});

export interface ForcedData extends GovernanceForcedCompletion {
	readonly reviewBy: string;
	readonly ratification?: GovernanceForceRatification;
}
export interface ApprovalData extends GovernancePendingApproval {
	readonly leaseEpoch: number;
	readonly dod: { readonly summary: string; readonly tests_pass: boolean; readonly review_pass?: boolean | undefined };
	readonly attempts: readonly GovernanceApprovalAttempt[];
	readonly notBefore: string;
}
export interface MirrorData extends GovernanceMirrorRepair {
	readonly holder: Surface;
	readonly sessionId: string;
	readonly linearRef: string | null;
	readonly notionPage: string | null;
	readonly attempts: readonly GovernanceMirrorAttempt[];
	/** Attempts since the item was last queued or requeued. */
	readonly spent: number;
	readonly notBefore: string;
}

const ForcedInput = z.strictObject({
	graphId: Id,
	nodeId: Id,
	leaseEpoch: z.number().int().nonnegative(),
	releaseEventId: z.string().max(128),
	forcedBy: SurfaceName.nullable(),
	evictedHolder: SurfaceName.nullable(),
	linearRef: z.string().max(128).nullable(),
});
type ForcedInput = z.infer<typeof ForcedInput>;
const Ratify = z.strictObject({ reason: Reason });
type Ratify = z.infer<typeof Ratify>;
const trackerSeen = stash<string | null>();

const forced = feature<ForcedData>({
	id: FORCED,
	read: "surface",
	create: creation<ForcedData, ForcedInput>({
		// Only the server, inside graph_complete: a release note a client writes opens nothing.
		role: "server",
		input: ForcedInput,
		key: (input) => `${input.graphId}|${input.nodeId}|${input.leaseEpoch}`,
		data: (context) => {
			const { leaseEpoch: _epoch, ...input } = context.input;
			return { ...input, reviewBy: after(context, REVIEW_SECONDS) };
		},
		event: "governance.forced_completion.recorded",
	}),
	actions: {
		ratify: action<ForcedData, Ratify>({
			from: ["unratified", "overdue"],
			to: "ratified",
			role: "surface",
			input: Ratify,
			guard({ record, actor }) {
				if (actor.surface === record.data.forcedBy) return "the forcing surface does not ratify its own completion";
				if (!actor.isOperator && record.data.forcedBy === null) return "an anonymous force is ratified by an operator";
				return !actor.isOperator && record.state === "overdue" ? "an overdue completion is ratified by an operator" : null;
			},
			data: ({ record, actor, input }) => ({ ...record.data, ratification: { releaseEventId: record.data.releaseEventId, ratifiedBy: actor.surface, reason: input.reason, trackerState: null } }),
			event: "governance.forced_completion.ratified",
		}),
		revert: action<ForcedData, Record<string, never>>({
			from: ["unratified", "overdue"],
			to: "reverted",
			role: "server",
			input: none,
			async guard(context) {
				const node = await nodeOf(context, context.record.data.graphId, context.record.data.nodeId);
				return node !== null && node.state !== "completed" ? null : "the node is still completed";
			},
		}),
		overdue: action<ForcedData, Record<string, never>>({
			from: ["unratified"],
			to: "overdue",
			role: "server",
			input: none,
			guard: (context) => (past(context, context.record.data.reviewBy) ? null : "the review window is open"),
			event: "governance.forced_completion.overdue",
		}),
		reconcile: action<ForcedData, Record<string, never>>({
			from: ["ratified"],
			to: "reconciled",
			role: "server",
			input: none,
			async guard(context) {
				const { linearRef } = context.record.data;
				if (linearRef === null) return trackerSeen.put(context, null);
				const state = await service(context).trackerIssueState?.(linearRef);
				if (state === undefined || state === null) return "the tracker cannot be read";
				return state.type === "completed" || state.type === "canceled" ? trackerSeen.put(context, state.type) : `the tracker reads ${state.type}`;
			},
			data(context) {
				const { data } = context.record;
				return data.ratification === undefined ? data : { ...data, ratification: { ...data.ratification, trackerState: trackerSeen.take(context) ?? null } };
			},
			event: "governance.forced_completion.reconciled",
		}),
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for (const record of await records<ForcedData>(context, FORCED, ["unratified", "overdue", "ratified"])) {
				await attempt(context, FORCED, record.key, record.state === "ratified" ? ["reconcile"] : record.state === "overdue" ? ["revert"] : ["revert", "overdue"]);
			}
		},
	},
});

const Dod = z.strictObject({ summary: z.string().min(1).max(4000), tests_pass: z.boolean(), review_pass: z.boolean().optional() });
const ApprovalInput = z.strictObject({ graphId: Id, nodeId: Id, leaseEpoch: z.number().int().nonnegative(), linearRef: z.string().max(128), holder: SurfaceName, refusalReason: z.enum(["dod-unavailable", "dod-refused"]), dod: Dod });
type ApprovalInput = z.infer<typeof ApprovalInput>;
const Settled = z.strictObject({ trackerState: z.string().max(64).nullable(), result: z.string().max(400) });
type Settled = z.infer<typeof Settled>;
const Amend = z.strictObject({ dod: Dod });
type Amend = z.infer<typeof Amend>;

async function stillHolds(context: ServerContext, data: ApprovalData): Promise<boolean> {
	const node = await nodeOf(context, data.graphId, data.nodeId);
	return node?.lease_epoch === data.leaseEpoch && holds(context, node, data.holder as Surface);
}

const settled = (to: "approved" | "waiting" | "rejected") =>
	action<ApprovalData, Settled>({
		from: ["retrying"],
		to,
		role: "server",
		input: Settled,
		async guard(context) {
			if (to !== "approved") return null;
			const node = await nodeOf(context, context.record.data.graphId, context.record.data.nodeId);
			return node?.state === "completed" ? null : "the node is not completed";
		},
		data(context) {
			const { data } = context.record;
			const entry = { attempt: data.attempts.length + 1, at: context.deps.now().toISOString(), trackerState: context.input.trackerState, result: context.input.result };
			return { ...data, attempts: [...data.attempts, entry], notBefore: after(context, backoff(data.attempts.length + 1)) };
		},
		...(to === "approved" ? { event: "governance.completion_approval.approved" } : to === "rejected" ? { event: "governance.completion_approval.rejected" } : {}),
	});

/** Runs the retry and records what it answered; an unanswered one goes back to waiting. */
async function retryNow(context: ServerContext, key: string, data: ApprovalData): Promise<void> {
	let result: GatedRetry;
	try {
		const run = service(context).retryGatedCompletion?.bind(service(context));
		result = run === undefined ? { outcome: "unreachable", trackerState: null, detail: "the gated retry is not wired" } : await run({ graphId: data.graphId, nodeId: data.nodeId, leaseEpoch: data.leaseEpoch, holder: data.holder as Surface, dod: data.dod });
	} catch (cause) {
		result = { outcome: "unreachable", trackerState: null, detail: String(cause) };
	}
	const input = { trackerState: result.trackerState, result: `${result.outcome}: ${result.detail}`.slice(0, 400) };
	await context.features.act(APPROVAL, key, result.outcome === "completed" ? "approve" : result.outcome === "refused" ? "reject" : "defer", input);
}

const approval = feature<ApprovalData>({
	id: APPROVAL,
	read: parties<ApprovalData>((data) => [data.holder]),
	create: creation<ApprovalData, ApprovalInput>({
		role: "server",
		input: ApprovalInput,
		key: (input) => `${input.graphId}|${input.nodeId}|${input.leaseEpoch}`,
		state: ({ input }) => (input.refusalReason === "dod-refused" ? "rejected" : "waiting"),
		data: (context) => ({ ...context.input, dodDigest: sha256(JSON.stringify(context.input.dod)), attempts: [], notBefore: after(context, backoff(0)) }),
		event: "governance.completion_approval.queued",
	}),
	actions: {
		retry: action<ApprovalData, Record<string, never>>({
			from: ["waiting"],
			to: "retrying",
			role: "server",
			input: none,
			async guard(context) {
				const { data } = context.record;
				if (!past(context, data.notBefore)) return "the backoff has not elapsed";
				if (data.attempts.length >= MAX_ATTEMPTS) return "the attempt budget is spent";
				return (await stillHolds(context, data)) ? null : "the holder lost the lease";
			},
			effect: (context) => retryNow(context, context.record.key, context.moved.data),
		}),
		approve: settled("approved"),
		defer: settled("waiting"),
		reject: settled("rejected"),
		amend: action<ApprovalData, Amend>({
			from: ["rejected"],
			to: "waiting",
			role: "surface",
			input: Amend,
			async guard(context) {
				const { record, actor, input } = context;
				if (actor.surface !== record.data.holder || !(await stillHolds(context, record.data))) return "only the lease holder amends evidence";
				return sha256(JSON.stringify(input.dod)) === record.data.dodDigest ? "the evidence is unchanged" : null;
			},
			data: (context) => ({ ...context.record.data, dod: context.input.dod, dodDigest: sha256(JSON.stringify(context.input.dod)), notBefore: context.deps.now().toISOString() }),
		}),
		abandon: action<ApprovalData, Record<string, never>>({
			from: ["waiting"],
			to: "abandoned",
			role: "operator",
			input: none,
			async guard(context) {
				const { record, actor } = context;
				if (!actor.isServer) return null;
				if (record.data.attempts.length >= MAX_ATTEMPTS) return null;
				return (await stillHolds(context, record.data)) ? "the holder still holds the node" : null;
			},
			event: "governance.completion_approval.abandoned",
		}),
	},
	sweep: {
		everySeconds: 30,
		async run(context) {
			for (const record of await records<ApprovalData>(context, APPROVAL, ["waiting", "retrying"])) {
				// A retry whose outcome was never recorded (a restart) runs again: the gate reads the tracker first.
				if (record.state === "retrying") {
					if (past(context, new Date(Date.parse(record.updatedAt) + 600_000).toISOString())) await retryNow(context, record.key, record.data);
				} else await attempt(context, APPROVAL, record.key, ["abandon", "retry"]);
			}
		},
	},
});

const MirrorInput = z.strictObject({
	graphId: Id,
	nodeId: Id,
	target: z.enum(["linear", "notion"]),
	op: z.enum(["claim", "steal", "release", "expire", "force", "review", "done", "close"]),
	leaseEpoch: z.number().int().nonnegative(),
	holder: SurfaceName,
	sessionId: z.string().max(200),
	linearRef: z.string().max(128).nullable(),
	notionPage: z.string().max(400).nullable(),
	reason: z.string().max(400),
});
type MirrorInput = z.infer<typeof MirrorInput>;
const Result = z.strictObject({ reason: z.string().max(400).nullable() });
type Result = z.infer<typeof Result>;

/**
 * Whether the node no longer stands where `op` left it, so writing the step again would undo what happened since. The
 * epoch alone is not enough: a release and a completion keep it.
 */
async function overtaken(context: ServerContext, data: MirrorData): Promise<boolean> {
	const node = await nodeOf(context, data.graphId, data.nodeId);
	if (node === null) return false;
	if (node.lease_epoch > data.leaseEpoch) return true;
	switch (data.op) {
		case "claim":
		case "steal":
			return !holds(context, node, data.holder);
		case "review":
			return node.state === "completed" || !holds(context, node, data.holder);
		case "done":
			return node.state !== "completed";
		default:
			return node.claimed_by !== null && holds(context, node, node.claimed_by);
	}
}

const mirrored = (to: "repaired" | "pending" | "dead") =>
	action<MirrorData, Result>({
		from: ["retrying"],
		to,
		role: "server",
		input: Result,
		guard: ({ record }) => (to === "dead" && record.data.spent + 1 < MAX_ATTEMPTS ? "the attempt budget is not spent" : to === "pending" && record.data.spent + 1 >= MAX_ATTEMPTS ? "the attempt budget is spent" : null),
		data(context) {
			const { data } = context.record;
			const entry = { attempt: data.attempts.length + 1, at: context.deps.now().toISOString(), reason: context.input.reason };
			return { ...data, attempts: [...data.attempts, entry].slice(-20), spent: data.spent + 1, notBefore: after(context, backoff(data.spent + 1)) };
		},
		...(to === "repaired" ? { event: "governance.mirror_repair.repaired" } : to === "dead" ? { event: "governance.mirror_repair.dead" } : {}),
	});

/** Writes the failed step again, unless the node has moved past it. */
async function repairNow(context: ServerContext, key: string, data: MirrorData): Promise<void> {
	await context.lock(`mirror|${data.graphId}|${data.nodeId}`, async () => {
		if ((await context.features.act(MIRROR, key, "supersede", {})).ok) return;
		let reason: string | null;
		try {
			const result = await service(context).repairMirror?.(data);
			reason = result === undefined ? "the mirror repair is not wired" : result.ok ? null : result.reason.slice(0, 400);
		} catch (cause) {
			reason = String(cause).slice(0, 400);
		}
		await attempt(context, MIRROR, key, reason === null ? ["repaired"] : ["defer", "bury"], { reason });
	});
}

const mirror = feature<MirrorData>({
	id: MIRROR,
	create: creation<MirrorData, MirrorInput>({
		// Only the server's own mirror failure path: a `mirror` warning a client writes queues nothing.
		role: "server",
		input: MirrorInput,
		key: (input) => `${input.graphId}|${input.nodeId}|${input.target}|${input.op}|${input.leaseEpoch}`,
		data(context) {
			const { reason, ...input } = context.input;
			return { ...input, attempts: [{ attempt: 0, at: context.deps.now().toISOString(), reason }], spent: 0, notBefore: after(context, backoff(0)) };
		},
		event: "governance.mirror_repair.queued",
	}),
	actions: {
		retry: action<MirrorData, Record<string, never>>({
			from: ["pending"],
			to: "retrying",
			role: "server",
			input: none,
			guard: (context) => (past(context, context.record.data.notBefore) ? null : "the backoff has not elapsed"),
			effect: (context) => repairNow(context, context.record.key, context.moved.data),
		}),
		requeue: action<MirrorData, Record<string, never>>({
			from: ["dead"],
			to: "retrying",
			role: "operator",
			input: none,
			data: ({ record }) => ({ ...record.data, spent: 0 }),
			effect: (context) => repairNow(context, context.record.key, context.moved.data),
		}),
		repaired: mirrored("repaired"),
		defer: mirrored("pending"),
		bury: mirrored("dead"),
		supersede: action<MirrorData, Record<string, never>>({
			from: ["pending", "retrying"],
			to: "superseded",
			role: "server",
			input: none,
			async guard(context) {
				return (await overtaken(context, context.record.data)) ? null : "the node still stands where the operation left it";
			},
			event: "governance.mirror_repair.superseded",
		}),
	},
	sweep: {
		everySeconds: 30,
		async run(context) {
			for (const record of await records<MirrorData>(context, MIRROR, ["pending", "retrying"])) {
				if (record.state === "retrying") {
					if (past(context, new Date(Date.parse(record.updatedAt) + 600_000).toISOString())) await repairNow(context, record.key, record.data);
				} else await attempt(context, MIRROR, record.key, ["supersede", "retry"]);
			}
		},
	},
});

export const completionModules: readonly FeatureModule[] = [forced, approval, mirror];
