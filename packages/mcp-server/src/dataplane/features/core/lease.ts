/** CF-CORE-02 run ownership lease and takeover; CF-CORE-16 acknowledged phase handoff, whose claim fence is such a lease. */
import { z } from "zod";
import type { Surface } from "../../../types.ts";
import type { Handoff, RunId, RunLease, Sha256, IsoTime } from "../../catalogue/core.ts";
import { action, creation, feature, query, walkLedger, writerOf, type Actor, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { addSeconds, ageSeconds, allRecords, Empty, GitSha, Id, isoAt, LEDGER_DOWN, LIST_LIMIT, past, RepoName, sessionActive, Sha256Hex, Short, SurfaceName } from "./shared.ts";
import { drivesRun, leasesOf } from "./run.ts";
import { gitRepoSource, type RepoSourceFactory } from "./repo.ts";

const LEASE = "CF-CORE-02";
const HANDOFF = "CF-CORE-16";
const HANDOFF_RUN = "handoff:";

export interface Holder {
	readonly surface: Surface;
	readonly sessionId: string;
}

export interface LeaseData extends Pick<RunLease, "runId" | "fence" | "heartbeatAt"> {
	readonly holder: Holder;
	readonly graceSeconds: number;
	readonly answerSeconds: number;
	readonly reapSeconds: number;
	readonly suspectSince?: IsoTime;
	readonly challenger?: Holder;
	readonly contestedAt?: IsoTime;
	readonly deadline?: IsoTime;
}

const RunKey = z.string().min(1).max(220).regex(/^[A-Za-z0-9._:/@-]+$/);
const LeaseInput = z.strictObject({
	runId: RunKey,
	sessionId: Id,
	fence: z.number().int().min(1).max(1_000_000).default(1),
	repo: RepoName.optional(),
	graceSeconds: z.number().int().min(10).max(3600).default(120),
	answerSeconds: z.number().int().min(10).max(3600).default(120),
	reapSeconds: z.number().int().min(60).max(86_400).default(3600),
	/** Server only: the surface the lease is held for. */
	holderSurface: SurfaceName.optional(),
});
type LeaseInput = z.infer<typeof LeaseInput>;

async function currentLease(context: ServerContext, runId: string): Promise<FeatureRecord<LeaseData> | null> {
	return (await leasesOf(context, runId))[0] ?? null;
}

const isHolder = (actor: Actor, sessionId: string, holder: Holder): boolean => actor.surface === holder.surface && sessionId === holder.sessionId;

/** When the holder was last heard from: its newest ledger event, or the recorded heartbeat. Null when the ledger is down. */
async function lastHeard(context: ServerContext, data: LeaseData): Promise<string | null> {
	try {
		for await (const event of walkLedger(context.deps, { session_id: data.holder.sessionId, since: data.heartbeatAt })) {
			if (writerOf(event) === data.holder.surface) return Date.parse(event.ts) > Date.parse(data.heartbeatAt) ? event.ts : data.heartbeatAt;
		}
		return data.heartbeatAt;
	} catch {
		return null;
	}
}

/** Creates the next fence for the challenger of a transferred lease; replays when it exists. */
async function grantSuccessor(context: ServerContext, record: FeatureRecord<LeaseData>): Promise<void> {
	const { data, repo } = record;
	if (data.challenger === undefined) return;
	await context.features.create(LEASE, {
		runId: data.runId,
		sessionId: data.challenger.sessionId,
		holderSurface: data.challenger.surface,
		fence: data.fence + 1,
		graceSeconds: data.graceSeconds,
		answerSeconds: data.answerSeconds,
		reapSeconds: data.reapSeconds,
		...(repo === null ? {} : { repo }),
	});
}

function held(data: LeaseData, heartbeatAt: IsoTime): LeaseData {
	const { suspectSince: _s, challenger: _c, contestedAt: _a, deadline: _d, ...rest } = data;
	return { ...rest, heartbeatAt };
}

const HolderProof = z.strictObject({ sessionId: Id, fence: z.number().int().min(1) });

function holderProof(context: { record: FeatureRecord<LeaseData>; actor: Actor; input: z.infer<typeof HolderProof> }): string | null {
	const { record, actor, input } = context;
	if (input.fence !== record.data.fence) return `fence ${input.fence} is stale; the lease is at fence ${record.data.fence}`;
	if (!actor.isServer && !isHolder(actor, input.sessionId, record.data.holder)) return "only the holder may answer for this lease";
	return null;
}

const lease = feature<LeaseData>({
	id: LEASE,
	// A claim of a fence: its parties read it, and a create of a fence another session holds is refused, not replayed.
	read: (actor, record) => actor.isOperator || actor.surface === record.owner || actor.surface === record.data.holder.surface || actor.surface === record.data.challenger?.surface,
	create: creation<LeaseData, LeaseInput>({
		role: "surface",
		input: LeaseInput,
		key: (input) => `${input.runId}|${input.fence}`,
		repo: (input) => input.repo,
		async guard(context) {
			const { input, actor } = context;
			if (input.holderSurface !== undefined && !actor.isServer) return "only the server grants a lease for another surface";
			if (!actor.isServer && !actor.isOperator) {
				if (input.runId.startsWith(HANDOFF_RUN)) return "a handoff lease is granted by claiming the handoff";
				const drives = await drivesRun(context, input.runId, actor.surface, input.sessionId);
				if (drives === null) return "the run's owner cannot be read, so no lease is granted";
				if (!drives) return "only the run's registrant or a node claim holder may lease it";
			}
			const latest = await currentLease(context, input.runId);
			const next = (latest?.data.fence ?? 0) + 1;
			if (input.fence !== next) return `the next fence of this run is ${next}`;
			if (!actor.isServer && latest !== null && latest.state !== "reaped") return `the run is already leased at fence ${latest.data.fence}; request a takeover`;
			return null;
		},
		data: ({ input, actor, deps }) => ({
			runId: input.runId as RunId,
			fence: input.fence,
			holder: { surface: input.holderSurface ?? actor.surface, sessionId: input.sessionId },
			heartbeatAt: isoAt(deps.now()),
			graceSeconds: input.graceSeconds,
			answerSeconds: input.answerSeconds,
			reapSeconds: input.reapSeconds,
		}),
	}),
	actions: {
		suspect: action<LeaseData, Record<string, never>>({
			from: ["held"],
			to: "suspect",
			role: "server",
			input: Empty,
			async guard(context) {
				const heard = await lastHeard(context, context.record.data);
				if (heard === null) return LEDGER_DOWN;
				return ageSeconds(context, heard) > context.record.data.graceSeconds ? null : "the holder is within its grace period";
			},
			data: (context) => ({ ...context.record.data, suspectSince: isoAt(context.deps.now()) }),
		}),
		heartbeat: action<LeaseData, z.infer<typeof HolderProof>>({
			from: ["suspect"],
			to: "held",
			role: "surface",
			input: HolderProof,
			guard: holderProof,
			data: (context) => held(context.record.data, isoAt(context.deps.now())),
		}),
		"request-takeover": action<LeaseData, { sessionId: string }>({
			from: ["suspect"],
			to: "contested",
			role: "surface",
			input: z.strictObject({ sessionId: Id }),
			async guard(context) {
				const { record, actor, input } = context;
				if (input.sessionId === record.data.holder.sessionId) return "the holder cannot take over its own lease";
				const runId = record.data.runId;
				if (runId.startsWith(HANDOFF_RUN)) {
					const offer = await context.features.get<HandoffData>(HANDOFF, runId.slice(HANDOFF_RUN.length).replace(/:(?=[0-9a-f]{64}$)/, "|"));
					if (offer !== null && !offer.data.members.includes(actor.surface)) return "only a member of the target role may claim this handoff";
					return null;
				}
				const inRun = await sessionActive(context, input.sessionId, actor.surface, record.repo === null ? { graph_id: runId } : { repo: record.repo });
				if (inRun === null) return LEDGER_DOWN;
				return inRun ? null : "a challenger must already be driving this project";
			},
			data: (context) => ({
				...context.record.data,
				challenger: { surface: context.actor.surface, sessionId: context.input.sessionId },
				contestedAt: isoAt(context.deps.now()),
				deadline: addSeconds(context.deps.now(), context.record.data.answerSeconds),
			}),
		}),
		answer: action<LeaseData, z.infer<typeof HolderProof>>({
			from: ["contested"],
			to: "held",
			role: "surface",
			input: HolderProof,
			guard: holderProof,
			data: (context) => held(context.record.data, isoAt(context.deps.now())),
		}),
		transfer: action<LeaseData, Record<string, never>>({
			from: ["contested"],
			to: "transferred",
			role: "server",
			input: Empty,
			event: "core.run.takeover",
			async guard(context) {
				const { data } = context.record;
				if (data.deadline === undefined || !past(context, data.deadline)) return "the holder still has time to answer";
				const answered = await sessionActive(context, data.holder.sessionId, data.holder.surface, data.contestedAt === undefined ? {} : { since: data.contestedAt });
				if (answered === null) return LEDGER_DOWN;
				return answered ? "the holder has been active since the challenge" : null;
			},
			effect: (context) => grantSuccessor(context, context.moved),
		}),
		reap: action<LeaseData, Record<string, never>>({
			from: ["suspect"],
			to: "reaped",
			role: "server",
			input: Empty,
			event: "core.run.reaped",
			guard(context) {
				if (context.record.data.runId.startsWith(HANDOFF_RUN)) return "a handoff claim lapses to a challenger, never to nobody";
				const since = context.record.data.suspectSince;
				return since !== undefined && ageSeconds(context, since) >= context.record.data.reapSeconds ? null : "the reap TTL has not passed";
			},
		}),
	},
	queries: {
		"authorize-write": query<{ runId: string; fence: number }>({
			role: "surface",
			input: z.strictObject({ runId: RunKey, fence: z.number().int().min(1) }),
			async run(context) {
				const latest = await currentLease(context, context.input.runId);
				if (latest === null) return { allowed: false, reason: "the run has no lease" };
				if (context.input.fence !== latest.data.fence) return { allowed: false, reason: `fence ${context.input.fence} is stale; the lease is at fence ${latest.data.fence}` };
				if (latest.state === "reaped" || latest.state === "transferred") return { allowed: false, reason: `the lease was ${latest.state}` };
				return { allowed: true, holder: latest.data.holder };
			},
		}),
	},
	sweep: {
		everySeconds: 30,
		async run(context) {
			for (const record of await allRecords<LeaseData>(context, LEASE, { state: ["held", "suspect", "contested"] })) {
				if (record.state === "held") await context.features.act(LEASE, record.key, "suspect", {});
				else if (record.state === "contested") await context.features.act(LEASE, record.key, "transfer", {});
				else {
					const { holder, suspectSince } = record.data;
					const spoke = await sessionActive(context, holder.sessionId, holder.surface, suspectSince === undefined ? {} : { since: suspectSince });
					if (spoke === true) await context.features.act(LEASE, record.key, "heartbeat", { sessionId: holder.sessionId, fence: record.data.fence });
					else await context.features.act(LEASE, record.key, "reap", {});
				}
			}
			// A process that stopped between a transfer and its successor left the run unleasable. Newest first: older ones were repaired by earlier runs.
			for (const record of await context.features.list<LeaseData>(LEASE, { state: "transferred", limit: LIST_LIMIT })) {
				if ((await context.features.get(LEASE, `${record.data.runId}|${record.data.fence + 1}`)) === null) await grantSuccessor(context, record);
			}
		},
	},
});

export interface Artefact {
	readonly path: string;
	readonly commit: string;
}

export interface HandoffData extends Pick<Handoff, "runId" | "fromActor" | "toRole" | "packetDigest"> {
	readonly members: readonly Surface[];
	readonly artefacts: readonly Artefact[];
	readonly claimedBy?: Holder;
	readonly question?: string;
	readonly answer?: string;
	readonly bounced?: readonly string[];
}

const ArtefactList = z.array(z.strictObject({ path: Short, commit: GitSha })).min(1).max(32);
const HandoffInput = z.strictObject({
	runId: z.string().min(1).max(128).regex(/^[A-Za-z0-9._:/@-]+$/),
	packetDigest: Sha256Hex,
	repo: RepoName,
	toRole: Id,
	members: z.array(SurfaceName).min(1).max(32),
	artefacts: ArtefactList,
});
type HandoffInput = z.infer<typeof HandoffInput>;

const leaseRun = (key: string): string => `${HANDOFF_RUN}${key.replace("|", ":")}`;

/** The session holding the handoff now: the holder of the highest fence, which a takeover moves. */
async function fenceHolder(context: ServerContext, key: string): Promise<{ holder: Holder; fence: number } | null> {
	const latest = await currentLease(context, leaseRun(key));
	return latest === null || latest.state === "reaped" || latest.state === "transferred" ? null : { holder: latest.data.holder, fence: latest.data.fence };
}

async function holderOnly(context: ServerContext & { record: FeatureRecord<HandoffData>; actor: Actor }, sessionId: string): Promise<string | null> {
	const current = await fenceHolder(context, context.record.key);
	if (current === null) return "no session holds the fence of this handoff";
	return isHolder(context.actor, sessionId, current.holder) ? null : `session ${current.holder.sessionId} holds fence ${current.fence}`;
}

async function missingArtefacts(source: RepoSourceFactory, deps: FeatureDeps, record: FeatureRecord<HandoffData>): Promise<{ missing: string[]; unreadable: boolean }> {
	const repo = source(deps);
	const missing: string[] = [];
	for (const artefact of record.data.artefacts) {
		const found = record.repo === null ? null : await repo.exists(record.repo, artefact.commit, artefact.path);
		if (found === null) return { missing, unreadable: true };
		if (!found) missing.push(artefact.path);
	}
	return { missing, unreadable: false };
}

const UNREADABLE = "the cited artefacts cannot be read, so the handoff stays unacknowledged";

function handoffModule(source: RepoSourceFactory): FeatureModule {
	return feature<HandoffData>({
		id: HANDOFF,
		read: (actor, record) => actor.isOperator || actor.surface === record.owner || record.data.members.includes(actor.surface) || actor.surface === record.data.claimedBy?.surface,
		create: creation<HandoffData, HandoffInput>({
			role: "surface",
			input: HandoffInput,
			key: (input) => `${input.runId}|${input.packetDigest}`,
			repo: (input) => input.repo,
			data: ({ input, actor }) => ({
				runId: input.runId as RunId,
				fromActor: actor.surface as Handoff["fromActor"],
				toRole: input.toRole,
				packetDigest: input.packetDigest as Sha256,
				members: input.members,
				artefacts: input.artefacts,
			}),
			event: "core.handoff.offered",
		}),
		actions: {
			claim: action<HandoffData, { sessionId: string; role: string }>({
				from: ["offered"],
				to: "claimed",
				role: "surface",
				input: z.strictObject({ sessionId: Id, role: Id }),
				guard({ record, actor, input }) {
					if (input.role !== record.data.toRole) return `this handoff is offered to the role ${record.data.toRole}`;
					return record.data.members.includes(actor.surface) ? null : "only a member of the target role may claim";
				},
				data: ({ record, actor, input }) => ({ ...record.data, claimedBy: { surface: actor.surface, sessionId: input.sessionId } }),
				async effect(context) {
					const runId = leaseRun(context.moved.key);
					const latest = await currentLease(context, runId);
					await context.features.create(LEASE, {
						runId,
						sessionId: context.input.sessionId,
						holderSurface: context.actor.surface,
						fence: (latest?.data.fence ?? 0) + 1,
						...(context.moved.repo === null ? {} : { repo: context.moved.repo }),
					});
				},
			}),
			question: action<HandoffData, { sessionId: string; question: string }>({
				from: ["claimed"],
				to: "questioned",
				role: "surface",
				input: z.strictObject({ sessionId: Id, question: Short }),
				guard: (context) => holderOnly(context, context.input.sessionId),
				data: ({ record, input }) => ({ ...record.data, question: input.question }),
			}),
			"answer-question": action<HandoffData, { answer: string }>({
				from: ["questioned"],
				to: "claimed",
				role: "owner",
				input: z.strictObject({ answer: Short }),
				data: ({ record, input }) => ({ ...record.data, answer: input.answer }),
			}),
			accept: action<HandoffData, { sessionId: string }>({
				from: ["claimed"],
				to: "accepted",
				role: "surface",
				input: z.strictObject({ sessionId: Id }),
				event: "core.handoff.accepted",
				async guard(context) {
					const held = await holderOnly(context, context.input.sessionId);
					if (held !== null) return held;
					const checked = await missingArtefacts(source, context.deps, context.record);
					if (checked.unreadable) return UNREADABLE;
					return checked.missing.length === 0 ? null : `cited artefacts are missing: ${checked.missing.join(", ")}`;
				},
			}),
			bounce: action<HandoffData, { sessionId: string }>({
				from: ["claimed"],
				to: "bounced",
				role: "surface",
				input: z.strictObject({ sessionId: Id }),
				async guard(context) {
					const held = await holderOnly(context, context.input.sessionId);
					if (held !== null) return held;
					const checked = await missingArtefacts(source, context.deps, context.record);
					if (checked.unreadable) return UNREADABLE;
					return checked.missing.length > 0 ? null : "every cited artefact is present";
				},
				async data(context) {
					const checked = await missingArtefacts(source, context.deps, context.record);
					return { ...context.record.data, bounced: checked.missing };
				},
			}),
			republish: action<HandoffData, { artefacts: Artefact[] }>({
				from: ["bounced"],
				to: "offered",
				role: "owner",
				input: z.strictObject({ artefacts: ArtefactList }),
				event: "core.handoff.offered",
				data({ record, input }) {
					const { claimedBy: _c, bounced: _b, question: _q, answer: _a, ...rest } = record.data;
					return { ...rest, artefacts: input.artefacts };
				},
			}),
		},
		queries: {
			fence: query<{ runId: string; packetDigest: string }>({
				role: "surface",
				input: z.strictObject({ runId: Id, packetDigest: Sha256Hex }),
				run: async (context) => fenceHolder(context, `${context.input.runId}|${context.input.packetDigest}`),
			}),
			unacknowledged: query<Record<string, never>>({
				role: "surface",
				input: Empty,
				async run(context) {
					const open = await context.features.list<HandoffData>(HANDOFF, { state: ["offered", "claimed", "questioned", "bounced"], limit: LIST_LIMIT });
					return open.map((record) => ({ key: record.key, state: record.state, toRole: record.data.toRole }));
				},
			}),
		},
	});
}

export function leaseModules(source: RepoSourceFactory = gitRepoSource()): readonly FeatureModule[] {
	return [lease, handoffModule(source)];
}
