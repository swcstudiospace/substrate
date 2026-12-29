/** CF-LOOPS-14 to 16: staged re-certification of pinned tables, time-boxed waivers of the claim gate, and recorded transitions checked against the pinned table. */
import { z } from "zod";
import { DEFAULT_CONTRACT_ID, type FsmBinding } from "../../../fsm-contract-gate.ts";
import { type FsmTableTransition, parseFsmTable } from "../../../loop-conformance.ts";
import { canonicalContractJson, contractArtefactDigest } from "../../../loop-contract-registry.ts";
import type { LoopCertification, LoopConformanceWaiver, LoopTableDrift } from "../../catalogue/loops.ts";
import { action, creation, feature, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { actionOf, eachRecord, GraphId, graphOf, isoNow, later, type Move, moveOf, movesOf, None, Reason, recordsOf, Repo, RepoInput, sha } from "./shared.ts";

export const CERTIFICATION = "CF-LOOPS-14";
export const WAIVER = "CF-LOOPS-15";
export const DRIFT = "CF-LOOPS-16";
export const GRACE_S = 86_400;
export const WAIVER_REQUEST_S = 86_400;

interface Pinned {
	readonly contractId: string;
	readonly digest: string;
	readonly contractMajor: number;
	readonly tableVersion: string;
	readonly newestCorpus: number | null;
	/** The stored submission whose canonical artefact is the pin, or null. */
	readonly submission: { id: string; body: Record<string, unknown> } | null;
}

/** The pin of one table and the evidence behind it; null when nothing is pinned. Throws when the registry cannot be read. */
async function pinnedOf(context: ServerContext, project: string, tableName: string, contractId: string): Promise<Pinned | null> {
	const index = context.deps.substrate.index;
	if (index === null) throw new Error("the index is not configured");
	const registry = index.contractRegistry();
	const pin = await registry.getPin(project, tableName).catch((cause: unknown) => (cause instanceof Error && (cause as { rule?: string }).rule === "not_found" ? null : Promise.reject(cause)));
	if (pin === null) return null;
	const corpora = await registry.corpora(contractId);
	const found = (await index.conformance().submissions(project)).find((row) => {
		if (row.table_name !== tableName) return false;
		try {
			return contractArtefactDigest(canonicalContractJson(row.table_body)) === pin.digest;
		} catch {
			return false;
		}
	});
	return {
		contractId,
		digest: pin.digest,
		contractMajor: pin.contract_major,
		tableVersion: pin.table_version,
		newestCorpus: corpora.length === 0 ? null : Math.max(...corpora.map((row) => row.corpus_version)),
		submission: found === undefined ? null : { id: found.submission_id, body: found.table_body },
	};
}

async function verdictsOf(context: ServerContext, submissionId: string) {
	const index = context.deps.substrate.index;
	if (index === null) throw new Error("the index is not configured");
	return [...(await index.conformance().verdicts({ submission_id: submissionId }))].sort((a, b) => b.evaluated_at.localeCompare(a.evaluated_at) || b.verdict_id.localeCompare(a.verdict_id));
}

/* CF-LOOPS-14 */

export type CertificationData = LoopCertification & { readonly contractId: string };

const certKey = (input: { project: string; tableName: string; pinDigest: string; corpusVersion: number }): string => sha(input.project, input.tableName, input.pinDigest, input.corpusVersion);

/** The stored verdict on the record's pin and corpus. */
async function storedVerdict(context: ServerContext, data: CertificationData) {
	const pinned = await pinnedOf(context, data.project, data.tableName, data.contractId);
	if (pinned === null || pinned.submission === null || pinned.digest !== data.pinDigest) return { pinned, verdict: undefined };
	return { pinned, verdict: (await verdictsOf(context, pinned.submission.id)).find((entry) => entry.corpus_version === data.corpusVersion) };
}

/** Evaluates one due record: at most one verdict per pin and corpus, however many instances run. */
async function certify(context: ServerContext, record: FeatureRecord<CertificationData>): Promise<void> {
	await context.lock(`loops-cert:${record.key}`, async () => {
		const current = await context.features.get<CertificationData>(CERTIFICATION, record.key);
		if (current === null || (current.state !== "due" && current.state !== "evaluating" && current.state !== "failed")) return;
		if (current.state !== "evaluating") {
			const moved = await context.features.act(CERTIFICATION, record.key, "evaluate", {});
			if (!moved.ok) {
				await context.features.act(CERTIFICATION, record.key, "expire", {});
				return;
			}
		}
		const data = current.data;
		const { pinned, verdict } = await storedVerdict(context, data);
		const index = context.deps.substrate.index;
		if (verdict === undefined && index !== null && pinned?.submission && pinned.digest === data.pinDigest) await index.conformance().evaluate(pinned.submission.id, { contract_id: data.contractId, corpus_version: data.corpusVersion });
		const certified = await context.features.act(CERTIFICATION, record.key, "certify", {});
		if (!certified.ok) await context.features.act(CERTIFICATION, record.key, "fail", {});
	});
}

/** Opens the certification a bound table owes when a newer corpus is registered. */
async function openDue(context: ServerContext, binding: FsmBinding): Promise<{ record: FeatureRecord<CertificationData> | null; pinned: Pinned | null }> {
	const pinned = await pinnedOf(context, binding.project, binding.table_name, binding.contract_id);
	if (pinned === null || pinned.submission === null || pinned.newestCorpus === null) return { record: null, pinned };
	const identity = { project: binding.project, tableName: binding.table_name, pinDigest: pinned.digest, corpusVersion: pinned.newestCorpus };
	const existing = await context.features.get<CertificationData>(CERTIFICATION, certKey(identity));
	if (existing !== null) return { record: existing, pinned };
	if ((await verdictsOf(context, pinned.submission.id)).some((verdict) => verdict.corpus_version === pinned.newestCorpus)) return { record: null, pinned };
	const made = await context.features.create<CertificationData>(CERTIFICATION, { ...identity, contractId: binding.contract_id });
	return { record: made.ok ? made.record : null, pinned };
}

/**
 * What the claim gate asks for a `corpus-stale` table: whether its previous passing verdict is still honoured. True while the certification against the new
 * corpus is due or being evaluated and its grace period runs. Unreadable evidence answers false: the gate keeps refusing.
 */
export async function certificationGrace(context: ServerContext, binding: FsmBinding): Promise<boolean> {
	try {
		const { record, pinned } = await openDue(context, binding);
		if (record === null || pinned?.submission === null || pinned === null) return false;
		if ((record.state !== "due" && record.state !== "evaluating") || context.deps.now().getTime() >= Date.parse(record.data.graceUntil)) return false;
		const previous = (await verdictsOf(context, pinned.submission.id)).find((verdict) => verdict.corpus_version < record.data.corpusVersion);
		return previous?.outcome === "pass";
	} catch {
		return false;
	}
}

const dueInput = z.strictObject({ project: z.string().min(1).max(128), tableName: z.string().min(1).max(128), contractId: z.string().min(1).max(128), pinDigest: z.string().length(64), corpusVersion: z.number().int(), graceSeconds: z.number().int().min(60).max(30 * 86_400).default(GRACE_S) });

const verdictIs = (outcome: "pass" | "fail") => async (context: ServerContext & { record: FeatureRecord<CertificationData> }): Promise<string | null> =>
	(await storedVerdict(context, context.record.data)).verdict?.outcome === outcome ? null : `no stored ${outcome} verdict`;
const withVerdict = async (context: ServerContext & { record: FeatureRecord<CertificationData> }): Promise<CertificationData> => {
	const { verdict } = await storedVerdict(context, context.record.data);
	return { ...context.record.data, ...(verdict === undefined ? {} : { verdictId: verdict.verdict_id, failingWalkIds: verdict.failing_walks.slice(0, 100).map((walk) => walk.walk_id) }) };
};

export const certificationModule = feature<CertificationData>({
	id: CERTIFICATION,
	read: "surface",
	create: creation<CertificationData, z.output<typeof dueInput>>({
		role: "operator",
		input: dueInput,
		key: certKey,
		data: ({ input: { graceSeconds, ...data }, ...context }) => ({ ...data, failingWalkIds: [], graceUntil: later(isoNow(context), graceSeconds) }),
		event: "loops.certification.due",
	}),
	actions: {
		evaluate: action<CertificationData, z.output<typeof None>>({
			from: ["due", "failed"],
			to: "evaluating",
			role: "server",
			input: None,
			guard: async (context) => {
				const { data } = context.record;
				const pinned = await pinnedOf(context, data.project, data.tableName, data.contractId);
				if (pinned === null || pinned.submission === null) return "the pinned artefact is not stored";
				if (context.record.state === "failed") return pinned.digest === data.pinDigest ? "no new table version is pinned" : null;
				if (pinned.digest !== data.pinDigest) return "the pin moved on";
				return context.deps.now().getTime() < Date.parse(data.graceUntil) || (await storedVerdict(context, data)).verdict !== undefined ? null : "the grace period ended without a verdict";
			},
			data: async (context) => {
				const pinned = await pinnedOf(context, context.record.data.project, context.record.data.tableName, context.record.data.contractId);
				return { ...context.record.data, pinDigest: pinned?.digest ?? context.record.data.pinDigest };
			},
		}),
		certify: action<CertificationData, z.output<typeof None>>({ from: ["evaluating"], to: "certified", role: "server", input: None, guard: verdictIs("pass"), data: withVerdict, event: "loops.certification.certified" }),
		fail: action<CertificationData, z.output<typeof None>>({ from: ["evaluating"], to: "failed", role: "server", input: None, guard: verdictIs("fail"), data: withVerdict, event: "loops.certification.failed" }),
		expire: action<CertificationData, z.output<typeof None>>({
			from: ["due"],
			to: "expired",
			role: "server",
			input: None,
			guard: async (context) => {
				if (context.deps.now().getTime() < Date.parse(context.record.data.graceUntil)) return "the grace period runs";
				const stored = await storedVerdict(context, context.record.data).catch(() => null);
				return stored?.verdict === undefined ? null : "a verdict is stored";
			},
			event: "loops.certification.expired",
		}),
	},
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			for (const binding of context.deps.config.fsmContractBindings.values()) await openDue(context, binding);
			await eachRecord<CertificationData>(context, CERTIFICATION, { state: ["due", "evaluating", "failed"] }, async (record) => {
				try {
					await certify(context, record);
				} finally {
					await context.features.act(CERTIFICATION, record.key, "expire", {});
				}
			});
		},
	},
});

/* CF-LOOPS-15 */

export type WaiverData = LoopConformanceWaiver & { readonly requestExpiresAt: string; readonly contractId: string; readonly decidedReason?: string };

/** The status the claim gate sees for a bound repository. Throws when it cannot be read. */
async function gateStatus(context: ServerContext, repo: string): Promise<{ status: string; project: string; tableName: string; contractId: string; digest: string | null }> {
	const reply = await context.deps.substrate.fsmContractStatus({ repo });
	// The claim gate refuses unreadable evidence as its own status, so that status must be waivable.
	const binding = reply.body["error"] === "fsm-contract.unreadable" ? context.deps.config.fsmContractBindings.get(repo.toLowerCase()) : undefined;
	if (binding !== undefined) return { status: "unreadable", project: binding.project, tableName: binding.table_name, contractId: binding.contract_id, digest: null };
	if (reply.status !== 200) throw new Error(`the contract status of ${repo} cannot be read: ${String(reply.body["error"])}`);
	const body = reply.body as { status: string; project: string; table_name: string; contract_id?: string; pin: { digest: string } | null };
	return { status: body.status, project: body.project, tableName: body.table_name, contractId: body.contract_id ?? DEFAULT_CONTRACT_ID, digest: body.pin?.digest ?? null };
}

const waiverKey = (repo: string, refusedStatus: string, pinDigest: string | null): string => `${repo.toLowerCase()}|${refusedStatus}|${pinDigest ?? "unpinned"}`;

/** The waiver that admits a claim the gate would refuse, or null. An expired one admits nothing; an unreadable one neither. */
export async function waiverFor(context: ServerContext, repo: string, refusedStatus: string, pinDigest: string | null): Promise<string | null> {
	try {
		const record = await context.features.get<WaiverData>(WAIVER, waiverKey(repo, refusedStatus, pinDigest));
		return record !== null && record.state === "granted" && context.deps.now().getTime() < Date.parse(record.data.expiresAt) ? record.key : null;
	} catch {
		return null;
	}
}

const waiverRequest = z.strictObject({ repo: Repo, refusedStatus: z.enum(["unpublished", "contract-stale", "unverified-pin", "unevaluated", "corpus-stale", "non-conformant", "unreadable"]), pinDigest: z.string().length(64).nullable().default(null), reason: Reason });

/** An unreadable status says nothing about the pin. */
const pinMoved = async (context: ServerContext, data: WaiverData): Promise<boolean> => {
	const now = await gateStatus(context, data.repo);
	return now.status !== "unreadable" && now.digest !== data.pinDigest;
};

async function requestRefusal(context: ServerContext, repo: string, refusedStatus: string, pinDigest: string | null): Promise<string | null> {
	const now = await gateStatus(context, repo);
	return now.status === refusedStatus && now.digest === pinDigest && now.status !== "conformant" ? null : `the gate reports ${now.status} for this repository, not what the request names`;
}

async function requested(context: ServerContext, repo: string, refusedStatus: WaiverData["refusedStatus"], pinDigest: string | null, reason: string): Promise<WaiverData> {
	const now = await gateStatus(context, repo);
	const deadline = later(isoNow(context), WAIVER_REQUEST_S);
	return { repo, project: now.project, tableName: now.tableName, contractId: now.contractId, refusedStatus, pinDigest, expiresAt: deadline, requestExpiresAt: deadline, reason };
}

export const waiverModule = feature<WaiverData>({
	id: WAIVER,
	read: "surface",
	create: creation<WaiverData, z.output<typeof waiverRequest>>({
		role: "surface",
		input: waiverRequest,
		key: (input) => waiverKey(input.repo, input.refusedStatus, input.pinDigest),
		repo: (input) => input.repo,
		guard: ({ input, ...context }) => requestRefusal(context, input.repo, input.refusedStatus, input.pinDigest),
		data: ({ input, ...context }) => requested(context, input.repo, input.refusedStatus, input.pinDigest, input.reason),
		conflict: ({ record }) => (record.state === "denied" || record.state === "expired" || record.state === "revoked" ? `the waiver was ${record.state}: move ${record.key} with renew` : null),
		event: "loops.waiver.requested",
	}),
	actions: {
		renew: action<WaiverData, { reason: string }>({
			from: ["denied", "expired", "revoked"],
			to: "requested",
			role: "surface",
			input: z.strictObject({ reason: Reason }),
			guard: (context) => requestRefusal(context, context.record.data.repo, context.record.data.refusedStatus, context.record.data.pinDigest),
			data: (context) => requested(context, context.record.data.repo, context.record.data.refusedStatus, context.record.data.pinDigest, context.input.reason),
			event: "loops.waiver.requested",
		}),
		grant: action<WaiverData, { ttlSeconds: number }>({
			from: ["requested"],
			to: "granted",
			role: "operator",
			input: z.strictObject({ ttlSeconds: z.number().int().min(60).max(30 * 86_400) }),
			guard: async (context) => {
				if (context.deps.now().getTime() >= Date.parse(context.record.data.requestExpiresAt)) return "the request expired";
				return (await gateStatus(context, context.record.data.repo)).status === "conformant" ? "the table is conformant: there is nothing to waive" : null;
			},
			data: (context) => ({ ...context.record.data, expiresAt: later(isoNow(context), context.input.ttlSeconds) }),
			event: "loops.waiver.granted",
		}),
		deny: action<WaiverData, { reason: string }>({
			from: ["requested"],
			to: "denied",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			data: ({ record, input }) => ({ ...record.data, decidedReason: input.reason }),
			event: "loops.waiver.denied",
		}),
		expire: action<WaiverData, z.output<typeof None>>({
			from: ["requested", "granted"],
			to: "expired",
			role: "server",
			input: None,
			guard: ({ record, deps }) => (deps.now().getTime() >= Date.parse(record.data.expiresAt) ? null : "not yet expired"),
			event: "loops.waiver.expired",
		}),
		revoke: action<WaiverData, z.output<typeof None>>({
			from: ["granted"],
			to: "revoked",
			role: "operator",
			input: None,
			guard: async (context) => (!context.actor.isServer || (await pinMoved(context, context.record.data)) ? null : "the pin has not changed"),
			event: "loops.waiver.revoked",
		}),
	},
	sweep: {
		everySeconds: 30,
		run: (context) =>
			eachRecord<WaiverData>(context, WAIVER, { state: ["requested", "granted"] }, async (record) => {
				const expired = await context.features.act(WAIVER, record.key, "expire", {});
				if (!expired.ok && record.state === "granted") await context.features.act(WAIVER, record.key, "revoke", {});
			}),
	},
});

/* CF-LOOPS-16 */

export type DriftData = LoopTableDrift & { readonly contractId: string; readonly judgedPinDigest: string; readonly dismissReason?: string };

/** Loop vocabulary mappings of the contract, per state. */
async function mappingsOf(context: ServerContext, contractId: string): Promise<Map<string, string[]>> {
	const index = context.deps.substrate.index;
	if (index === null) throw new Error("the index is not configured");
	const mapped = new Map<string, string[]>();
	for (const row of (await index.contractRegistry().snapshot(contractId)).mappings) mapped.set(row.from_state, [...(mapped.get(row.from_state) ?? []), row.to_state]);
	return mapped;
}

interface Verdict {
	readonly direct: boolean;
	readonly mapped: boolean;
}

function judge(transitions: readonly FsmTableTransition[], mappings: ReadonlyMap<string, readonly string[]>, from: string, to: string): Verdict {
	const has = (a: string, b: string): boolean => transitions.some((entry) => entry.from === a && entry.to.includes(b));
	const direct = has(from, to);
	return { direct, mapped: !direct && [from, ...(mappings.get(from) ?? [])].some((a) => [to, ...(mappings.get(to) ?? [])].some((b) => has(a, b))) };
}

/** The pinned table of a bound repository, or null when it is unpinned or unreadable: then there is no verdict. */
async function pinnedTable(context: ServerContext, project: string, tableName: string, contractId: string): Promise<{ digest: string; major: number; transitions: FsmTableTransition[]; passing: boolean } | null> {
	try {
		const pinned = await pinnedOf(context, project, tableName, contractId);
		if (pinned === null || pinned.submission === null) return null;
		const verdicts = await verdictsOf(context, pinned.submission.id);
		return { digest: pinned.digest, major: pinned.contractMajor, transitions: parseFsmTable(pinned.submission.body).transitions, passing: verdicts[0]?.outcome === "pass" };
	} catch {
		return null;
	}
}

export interface DriftScan {
	readonly checked: number;
	/** Transitions with no verdict: the repository is unbound or its table cannot be read. */
	readonly unchecked: number;
}

/** Checks one graph's transitions against the table its repository is bound to. */
export async function scanDrift(context: ServerContext, graphId: string, only?: Move): Promise<DriftScan> {
	const graph = await graphOf(context, graphId);
	const repo = graph?.repo ?? null;
	const binding = repo === null ? undefined : context.deps.config.fsmContractBindings.get(repo.toLowerCase());
	if (binding === undefined) return { checked: 0, unchecked: 0 };
	const moves = only === undefined ? await movesOf(context, graphId) : [only];
	const table = await pinnedTable(context, binding.project, binding.table_name, binding.contract_id);
	if (table === null) return { checked: 0, unchecked: moves.length };
	const mappings = await mappingsOf(context, binding.contract_id);
	for (const move of moves) {
		if (judge(table.transitions, mappings, move.from, move.to).direct) continue;
		await context.features.create(DRIFT, { graphId, repo, project: binding.project, tableName: binding.table_name, contractId: binding.contract_id, pinDigest: table.digest, transitionEventId: move.eventId, fromState: move.from, toState: move.to });
	}
	return { checked: moves.length, unchecked: 0 };
}

const sighting = z.strictObject({ graphId: GraphId, repo: RepoInput, project: z.string().max(128), tableName: z.string().max(128), contractId: z.string().max(128), pinDigest: z.string().length(64), transitionEventId: z.string().max(200), fromState: z.string().max(100), toState: z.string().max(100) });

/** The record's step judged against the table pinned now. Throws when there is none to judge by. */
async function recheck(context: ServerContext, data: DriftData): Promise<Verdict & { digest: string; passing: boolean }> {
	const table = await pinnedTable(context, data.project, data.tableName, data.contractId);
	if (table === null) throw new Error("the pinned table cannot be read");
	return { ...judge(table.transitions, await mappingsOf(context, data.contractId), data.fromState, data.toState), digest: table.digest, passing: table.passing };
}
const judgedNow = async (context: ServerContext & { record: FeatureRecord<DriftData> }): Promise<DriftData> => ({ ...context.record.data, judgedPinDigest: (await recheck(context, context.record.data)).digest });

export const driftModule = feature<DriftData>({
	id: DRIFT,
	read: "surface",
	create: creation<DriftData, z.output<typeof sighting>>({
		role: "server",
		input: sighting,
		// The pin is part of the identity, so one step is recorded once per pinned artefact.
		key: (input) => `${input.graphId}|${sha(input.transitionEventId, input.pinDigest)}`,
		repo: (input) => input.repo,
		data: ({ input: { repo: _repo, ...data } }) => ({ ...data, judgedPinDigest: data.pinDigest }),
		event: "loops.table_drift.detected",
	}),
	actions: {
		confirm: action<DriftData, z.output<typeof None>>({
			from: ["detected"],
			to: "confirmed",
			role: "server",
			input: None,
			guard: async (context) => {
				const verdict = await recheck(context, context.record.data);
				return verdict.direct || verdict.mapped ? "the pinned table now allows the step" : null;
			},
			data: judgedNow,
			event: "loops.table_drift.confirmed",
		}),
		dismissMapped: action<DriftData, z.output<typeof None>>({
			from: ["detected"],
			to: "dismissed",
			role: "server",
			input: None,
			guard: async (context) => {
				const verdict = await recheck(context, context.record.data);
				return verdict.direct || verdict.mapped ? null : "no state mapping makes the step legal";
			},
			data: judgedNow,
			event: "loops.table_drift.dismissed",
		}),
		tableUpdated: action<DriftData, z.output<typeof None>>({
			from: ["confirmed"],
			to: "table_updated",
			role: "server",
			input: None,
			guard: async (context) => {
				const verdict = await recheck(context, context.record.data);
				return verdict.digest !== context.record.data.judgedPinDigest && verdict.passing && (verdict.direct || verdict.mapped) ? null : "no newer passing pin allows the step";
			},
			data: judgedNow,
			event: "loops.table_drift.resolved",
		}),
		dismiss: action<DriftData, { reason: string }>({
			from: ["confirmed"],
			to: "dismissed",
			role: "operator",
			input: z.strictObject({ reason: Reason }),
			data: ({ record, input }) => ({ ...record.data, dismissReason: input.reason }),
			event: "loops.table_drift.dismissed",
		}),
	},
	observe: {
		wants: (event) => event.graph_id !== null && actionOf(event) === "loop.transition",
		handle: async (event, context) => {
			const move = moveOf(event);
			if (move !== null && event.graph_id !== null) await scanDrift(context, event.graph_id, move);
		},
	},
	sweep: {
		everySeconds: 120,
		run: (context) =>
			eachRecord<DriftData>(context, DRIFT, { state: ["detected", "confirmed"] }, async (record) => {
				if (record.state === "confirmed") await context.features.act(DRIFT, record.key, "tableUpdated", {});
				else if (!(await context.features.act(DRIFT, record.key, "confirm", {})).ok) await context.features.act(DRIFT, record.key, "dismissMapped", {});
			}),
	},
});

/** Every drift of a graph, for a reader of its replay. */
export const driftsOf = (context: ServerContext, graphId: string): Promise<FeatureRecord<DriftData>[]> => recordsOf<DriftData>(context, DRIFT, { keyPrefix: `${graphId}|` });
