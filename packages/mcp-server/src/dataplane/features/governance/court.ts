/** CF-GOVERNANCE-01 court ruling follow-through and CF-GOVERNANCE-02 appeal and rehearing. */
import { z } from "zod";
import type { GovernanceLosingClaim, GovernanceRehearing, GovernanceRulingAppeal, GovernanceRulingFollowThrough } from "../../catalogue/governance.ts";
import { caseSubject, decodeCase, parseOutcome, parseRef, PRECEDENT_SUBJECT_PREFIX, precedentText, CASE_SUBJECT_PREFIX, type CaseRecord } from "../../../court.ts";
import type { MemoryEntry, MemoryWriteRequest, MemoryWriteResult, Surface } from "../../../types.ts";
import { action, creation, feature, query, writerOf, type Actor, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { after, attempt, events, Id, memoryEntries, nodeOf, past, readerOf, Reason, records, Scope, scopeAllows, service, sha256 } from "./common.ts";

const FOLLOW = "CF-GOVERNANCE-01";
const APPEAL = "CF-GOVERNANCE-02";
const WINDOW_SECONDS = 7 * 86_400;

export interface FollowData extends Omit<GovernanceRulingFollowThrough, "precedentEntryId"> {
	readonly precedentEntryId: string | null;
	readonly rulingDigest: string;
	readonly ruledAt: string;
	readonly ruledBy: Surface;
	readonly claims: readonly (GovernanceLosingClaim & { readonly reason?: string })[];
	readonly windowEnds: string | null;
}
export interface AppealData extends GovernanceRulingAppeal {
	readonly ruledAt: string;
	readonly ruledOutcome: string;
	readonly rehearing?: GovernanceRehearing & { readonly reason: string };
}

/** Subjects only `court_file` and `court_rule` (and the follow-through's own repair) may write; the memory gate calls this. */
export function reservedCourtSubject(subject: string | undefined): boolean {
	const clean = subject?.trim().toLowerCase() ?? "";
	return clean.startsWith(CASE_SUBJECT_PREFIX) || clean.startsWith(PRECEDENT_SUBJECT_PREFIX);
}

export const rulingDigestOf = (ruling: NonNullable<CaseRecord["ruling"]>): string => sha256(JSON.stringify([ruling.outcome, ruling.reason, ruling.ruled_by, ruling.ruled_at]));

/** The reserved server write: the memory gate admits `court:` subjects only with `reservedCourt`. */
const writeCourt = (context: ServerContext, writer: Surface, request: MemoryWriteRequest): Promise<MemoryWriteResult> =>
	service(context).writeMemory(request, writer, { reservedCourt: true });

async function readCase(context: ServerContext, scope: string, caseId: string, surface: Surface): Promise<CaseRecord | null> {
	const entry = (await memoryEntries(context, surface, scope, { subjectPrefix: caseSubject(caseId) })).find((found) => found.subject === caseSubject(caseId) && found.superseded_by === undefined);
	return entry === undefined ? null : decodeCase(entry.text);
}

async function precedentOf(context: ServerContext, scope: string, caseId: string, surface: Surface): Promise<MemoryEntry | null> {
	const subject = `${PRECEDENT_SUBJECT_PREFIX}${caseId}`;
	const found = await memoryEntries(context, surface, scope, { subjectPrefix: subject });
	return found.find((entry) => entry.kind === "decision" && entry.subject === subject && entry.superseded_by === undefined) ?? null;
}

/** Trusted: the server stamped the `court.ruled` note of this very ruling, or an operator confirmed its digest. */
async function trusted(context: ServerContext, data: FollowData, actor: Actor, confirm: string | undefined): Promise<boolean> {
	if (actor.isOperator && confirm === data.rulingDigest) return true;
	const notes = await events(context, { action: "court.ruled", since: data.ruledAt });
	return notes.some((note) => writerOf(note) === "server" && note.payload["case_id"] === data.caseId && note.payload["scope"] === data.scope && note.payload["ruling_digest"] === data.rulingDigest);
}

/** Each losing claim with its disposition as memory and the graph show it now. */
async function dispositions(context: ServerContext, data: FollowData, retained: readonly { ref: string; reason: string }[]): Promise<FollowData["claims"]> {
	const entries = await memoryEntries(context, data.ruledBy, data.scope, { superseded: true });
	const claims: FollowData["claims"][number][] = [];
	for (const claim of data.claims) {
		const ref = parseRef(claim.ref);
		if (claim.disposition !== "pending" || !ref.ok) {
			claims.push(claim);
			continue;
		}
		const kept = retained.find((item) => item.ref === claim.ref);
		if (ref.value.kind === "memory") {
			const id = ref.value.entry_id;
			const entry = entries.find((found) => found.id === id);
			if (entry?.superseded_by !== undefined) claims.push({ ...claim, disposition: "superseded", evidenceId: entry.superseded_by });
			else if (kept !== undefined) claims.push({ ...claim, disposition: "retained_with_reason", reason: kept.reason });
			else claims.push(claim);
			continue;
		}
		const node = await nodeOf(context, ref.value.graph_id, ref.value.node_id);
		const corrected = node !== null && node.state !== ref.value.state;
		claims.push(corrected ? { ...claim, disposition: "node_corrected" } : claim);
	}
	return claims;
}

/** Memory entries a ruling overruled and nobody has dispositioned, entry id to case id: what search marks. */
export async function overruledEntries(context: ServerContext, scope: string): Promise<Map<string, string>> {
	const marks = new Map<string, string>();
	for (const record of await records<FollowData>(context, FOLLOW, ["precedent_missing", "applying", "overdue"], `${scope}|`)) {
		for (const claim of record.data.claims) {
			const ref = parseRef(claim.ref);
			if (claim.disposition === "pending" && ref.ok && ref.value.kind === "memory") marks.set(ref.value.entry_id, record.data.caseId);
		}
	}
	return marks;
}

const Confirm = z.strictObject({ confirmDigest: z.string().max(64).optional() });
type Confirm = z.infer<typeof Confirm>;
const Retain = z.strictObject({ retained: z.array(z.strictObject({ ref: Id, reason: Reason })).max(4).default([]) });
type Retain = z.infer<typeof Retain>;
const FollowInput = z.strictObject({ scope: Scope, caseId: Id, rulingDigest: z.string().regex(/^[0-9a-f]{64}$/) });
type FollowInput = z.infer<typeof FollowInput>;

const follow = feature<FollowData>({
	// Claims and retention reasons quote scoped memory: the creator and operators read a record, grant holders query.
	id: FOLLOW,
	create: creation<FollowData, FollowInput>({
		role: "surface",
		input: FollowInput,
		key: (input) => `${input.scope}|${input.caseId}|${input.rulingDigest}`,
		async guard(context) {
			const { input, actor } = context;
			if (!actor.isServer && !scopeAllows(context, actor.surface, input.scope, "read")) return "no read grant for the scope";
			const found = await readCase(context, input.scope, input.caseId, actor.isServer ? readerOf(context, input.scope) : actor.surface);
			if (found?.ruling === undefined || found.status !== "ruled") return "the case is not ruled";
			return rulingDigestOf(found.ruling) === input.rulingDigest ? null : "the digest does not name the case's ruling";
		},
		async data(context) {
			const { input, actor } = context;
			const found = await readCase(context, input.scope, input.caseId, actor.isServer ? readerOf(context, input.scope) : actor.surface);
			const ruling = found?.ruling;
			if (found === null || ruling === undefined) throw new Error("the case is not ruled");
			const outcome = parseOutcome(ruling.outcome, found.refs.length);
			const upheld = outcome.ok && outcome.value.kind === "uphold" ? outcome.value.ref_index : null;
			const losing = upheld === null ? [] : found.refs.filter((_, index) => index !== upheld);
			return {
				scope: input.scope,
				caseId: input.caseId,
				outcome: ruling.outcome,
				precedentEntryId: null,
				losingRefs: losing,
				contradictedNodes: losing.flatMap((ref) => {
					const parsed = parseRef(ref);
					return parsed.ok && parsed.value.kind === "loop" ? [`${parsed.value.graph_id}#${parsed.value.node_id}`] : [];
				}),
				rulingDigest: input.rulingDigest,
				ruledAt: ruling.ruled_at,
				ruledBy: ruling.ruled_by as Surface,
				claims: losing.map((ref) => ({ ref, disposition: "pending" as const, evidenceId: null })),
				windowEnds: null,
			};
		},
		async effect(context) {
			await attempt(context, FOLLOW, context.record.key, ["apply", "flagMissing"]);
		},
		event: "governance.ruling.tracked",
	}),
	actions: {
		apply: action<FollowData, Confirm>({
			from: ["ruled"],
			to: "applying",
			role: "surface",
			input: Confirm,
			async guard(context) {
				const { record, actor, input } = context;
				if (!(await trusted(context, record.data, actor, input.confirmDigest))) return "the ruling is not from court_rule; an operator confirms its digest";
				return (await precedentOf(context, record.data.scope, record.data.caseId, record.data.ruledBy)) === null ? "no precedent decision exists" : null;
			},
			async data(context) {
				const { data } = context.record;
				const entry = await precedentOf(context, data.scope, data.caseId, data.ruledBy);
				return { ...data, precedentEntryId: entry?.id ?? null, windowEnds: after(context, WINDOW_SECONDS) };
			},
		}),
		flagMissing: action<FollowData, Confirm>({
			from: ["ruled"],
			to: "precedent_missing",
			role: "surface",
			input: Confirm,
			async guard(context) {
				const { record, actor, input } = context;
				if (context.deps.config.memoryCourt !== "enforce") return "no precedent is written outside enforce mode";
				if (!(await trusted(context, record.data, actor, input.confirmDigest))) return "the ruling is not from court_rule; an operator confirms its digest";
				return (await precedentOf(context, record.data.scope, record.data.caseId, record.data.ruledBy)) === null ? null : "the precedent decision exists";
			},
		}),
		repairPrecedent: action<FollowData, Record<string, never>>({
			from: ["precedent_missing"],
			to: "applying",
			role: "server",
			input: z.strictObject({}),
			lock: ({ record }) => `court|${record.data.scope}|${record.data.caseId}`,
			async guard(context) {
				const { data } = context.record;
				if ((await precedentOf(context, data.scope, data.caseId, data.ruledBy)) !== null) return null;
				const found = await readCase(context, data.scope, data.caseId, data.ruledBy);
				const outcome = found === null ? null : parseOutcome(data.outcome, found.refs.length);
				if (found?.ruling === undefined || outcome === null || !outcome.ok) return "the ruled case cannot be read";
				const written = await writeCourt(context, data.ruledBy, {
					scope: data.scope,
					kind: "decision",
					subject: `${PRECEDENT_SUBJECT_PREFIX}${data.caseId}`,
					text: precedentText(data.caseId, found, outcome.value, found.ruling.reason),
					writer: data.ruledBy,
					idempotency_key: `court-precedent:${data.scope}:${data.caseId}`,
				});
				if (written.outcome !== "accepted" || !written.verified_persisted) return `the precedent was refused: ${written.reason}`;
				return (await precedentOf(context, data.scope, data.caseId, data.ruledBy)) === null ? "the precedent was not read back" : null;
			},
			async data(context) {
				const { data } = context.record;
				const entry = await precedentOf(context, data.scope, data.caseId, data.ruledBy);
				return { ...data, precedentEntryId: entry?.id ?? null, windowEnds: after(context, WINDOW_SECONDS) };
			},
			event: "governance.ruling.precedent_repaired",
		}),
		settle: action<FollowData, Retain>({
			from: ["applying", "overdue"],
			to: "settled",
			role: "surface",
			input: Retain,
			async guard(context) {
				const { record, actor, input } = context;
				if (!actor.isServer && !actor.isOperator && !scopeAllows(context, actor.surface, record.data.scope, "write")) return "no write grant for the scope";
				if (input.retained.length > 0 && !actor.isOperator) return "only an operator retains a losing claim in force";
				const claims = await dispositions(context, record.data, input.retained);
				const open = claims.filter((claim) => claim.disposition === "pending");
				return open.length === 0 ? null : `still pending: ${open.map((claim) => claim.ref).join(", ")}`;
			},
			data: async (context) => ({ ...context.record.data, claims: await dispositions(context, context.record.data, context.input.retained) }),
			event: "governance.ruling.settled",
		}),
		overdue: action<FollowData, Record<string, never>>({
			from: ["applying"],
			to: "overdue",
			role: "server",
			input: z.strictObject({}),
			async guard(context) {
				const { data } = context.record;
				if (data.windowEnds === null || !past(context, data.windowEnds)) return "the follow-through window has not passed";
				return (await dispositions(context, data, [])).some((claim) => claim.disposition === "pending") ? null : "no losing claim is pending";
			},
			data: async (context) => ({ ...context.record.data, claims: await dispositions(context, context.record.data, []) }),
			event: "governance.ruling.overdue",
		}),
	},
	queries: {
		followThrough: query<{ scope: string }>({
			role: "surface",
			input: z.strictObject({ scope: Scope }),
			async run(context) {
				const { actor, input } = context;
				const found = await records<FollowData>(context, FOLLOW, undefined, `${input.scope}|`);
				// An unregistered scope has no grant holders: there a surface lists only the records it created.
				if (actor.isOperator || (context.deps.config.memoryScope.registry.has(input.scope) && scopeAllows(context, actor.surface, input.scope, "read"))) return { records: found };
				return { records: found.filter((record) => record.owner === actor.surface) };
			},
		}),
		overruled: query<{ scope: string }>({
			role: "surface",
			input: z.strictObject({ scope: Scope }),
			async run(context) {
				if (!context.actor.isOperator && !scopeAllows(context, context.actor.surface, context.input.scope, "read")) return { marks: {} };
				return { marks: Object.fromEntries(await overruledEntries(context, context.input.scope)) };
			},
		}),
	},
	observe: {
		wants: (event) => event.payload["action"] === "court.ruled",
		async handle(event, context) {
			const { scope, case_id: caseId } = event.payload;
			if (typeof scope !== "string" || typeof caseId !== "string") return;
			const found = await readCase(context, scope, caseId, event.surface);
			if (found?.ruling !== undefined) await context.features.create(FOLLOW, { scope, caseId, rulingDigest: rulingDigestOf(found.ruling) });
		},
	},
	sweep: {
		everySeconds: 60,
		async run(context) {
			for (const record of await records<FollowData>(context, FOLLOW, ["ruled", "precedent_missing", "applying", "overdue"])) {
				const actions = record.state === "ruled" ? ["apply", "flagMissing"] : record.state === "precedent_missing" ? ["repairPrecedent"] : record.state === "applying" ? ["settle", "overdue"] : ["settle"];
				await attempt(context, FOLLOW, record.key, actions);
			}
		},
	},
});

/** Cases at a scope with an accepted appeal not yet reheard: their old ruling is served as under appeal. */
export async function underAppeal(context: ServerContext, scope: string): Promise<string[]> {
	return (await records<AppealData>(context, APPEAL, "accepted", `${scope}|`)).map((record) => record.data.caseId);
}

/** Whether any cited entry was created by the index after the ruling. */
async function newEvidence(context: ServerContext, data: AppealData, surface: Surface): Promise<boolean> {
	const entries = await memoryEntries(context, surface, data.scope, { superseded: true });
	return data.newEvidenceIds.some((id) => entries.some((entry) => entry.id === id && Date.parse(entry.created) > Date.parse(data.ruledAt)));
}

const LodgeInput = z.strictObject({ scope: Scope, caseId: Id, rulingDigest: z.string().regex(/^[0-9a-f]{64}$/), grounds: Reason, newEvidenceIds: z.array(Id).min(1).max(16) });
type LodgeInput = z.infer<typeof LodgeInput>;
const Ruling = z.strictObject({ reason: Reason });
type Ruling = z.infer<typeof Ruling>;
const Overturn = z.strictObject({ reason: Reason, outcome: z.string().max(16) });
type Overturn = z.infer<typeof Overturn>;
const appealLock = ({ record }: { record: { key: string } }) => `appeal|${record.key}`;

const appeal = feature<AppealData>({
	// Grounds quote scoped memory, so only the appellant and operators read an appeal.
	id: APPEAL,
	create: creation<AppealData, LodgeInput>({
		role: "surface",
		input: LodgeInput,
		key: (input, actor) => `${input.scope}|${input.caseId}|${input.rulingDigest}|${actor.surface}`,
		async guard(context) {
			const { input, actor } = context;
			if (!scopeAllows(context, actor.surface, input.scope, "write")) return "no write grant for the scope";
			const record = await context.features.get<FollowData>(FOLLOW, `${input.scope}|${input.caseId}|${input.rulingDigest}`);
			return record === null || record.state === "ruled" ? "the ruling has no follow-through past ruled" : null;
		},
		async data(context) {
			const { input, actor } = context;
			const record = await context.features.get<FollowData>(FOLLOW, `${input.scope}|${input.caseId}|${input.rulingDigest}`);
			if (record === null) throw new Error("the follow-through record is gone");
			return { ...input, appellant: actor.surface, ruledAt: record.data.ruledAt, ruledOutcome: record.data.outcome };
		},
		async effect(context) {
			if (!(await newEvidence(context, context.record.data, context.actor.surface))) await context.features.act(APPEAL, context.record.key, "reject", {});
		},
		event: "governance.appeal.lodged",
	}),
	actions: {
		admit: action<AppealData, Record<string, never>>({
			from: ["lodged"],
			to: "accepted",
			role: "operator",
			input: z.strictObject({}),
			async guard(context) {
				const { record, actor } = context;
				if (actor.surface === record.data.appellant) return "the appellant does not admit its own appeal";
				return (await newEvidence(context, record.data, actor.surface)) ? null : "no cited memory entry postdates the ruling";
			},
			event: "governance.appeal.accepted",
		}),
		reject: action<AppealData, Record<string, never>>({
			from: ["lodged"],
			to: "rejected",
			role: "operator",
			input: z.strictObject({}),
			async guard(context) {
				const { record, actor } = context;
				if (!actor.isServer) return null;
				return (await newEvidence(context, record.data, record.data.appellant as Surface)) ? "cited evidence postdates the ruling; an operator decides" : null;
			},
			event: "governance.appeal.rejected",
		}),
		affirm: action<AppealData, Ruling>({
			from: ["accepted"],
			to: "affirmed",
			role: "operator",
			input: Ruling,
			lock: appealLock,
			guard: ({ record, actor }) => (actor.surface === record.data.appellant ? "the appellant does not rehear its own appeal" : null),
			data: ({ record, actor, input }) => ({ ...record.data, rehearing: { appealId: record.key, ruledBy: actor.surface, outcome: "affirmed", replacementPrecedentId: null, reason: input.reason } }),
			event: "governance.appeal.affirmed",
		}),
		overturn: action<AppealData, Overturn>({
			from: ["accepted"],
			to: "overturned",
			role: "operator",
			input: Overturn,
			lock: appealLock,
			async guard(context) {
				const { record, actor, input } = context;
				const { data } = record;
				if (actor.surface === data.appellant) return "the appellant does not rehear its own appeal";
				const found = await readCase(context, data.scope, data.caseId, actor.surface);
				const outcome = found === null ? null : parseOutcome(input.outcome, found.refs.length);
				if (found === null || outcome === null || !outcome.ok) return "the outcome does not fit the case";
				if (input.outcome === data.ruledOutcome) return "an overturn rules a different outcome; affirm the same one";
				const before = await precedentOf(context, data.scope, data.caseId, actor.surface);
				const written = await writeCourt(context, actor.surface, {
					scope: data.scope,
					kind: "decision",
					subject: `${PRECEDENT_SUBJECT_PREFIX}${data.caseId}`,
					text: precedentText(data.caseId, found, outcome.value, input.reason),
					writer: actor.surface,
					...(before === null ? {} : { expected_version: before.version }),
					idempotency_key: `court-appeal:${record.key}:${input.outcome}`,
				});
				if (written.outcome !== "accepted" || !written.verified_persisted) return `the precedent could not be superseded: ${written.reason}`;
				const standing = await precedentOf(context, data.scope, data.caseId, actor.surface);
				return standing === null || standing.id === before?.id ? "the replacement decision did not supersede the precedent" : null;
			},
			async data(context) {
				const { record, actor, input } = context;
				const entry = await precedentOf(context, record.data.scope, record.data.caseId, actor.surface);
				return { ...record.data, rehearing: { appealId: record.key, ruledBy: actor.surface, outcome: "overturned", replacementPrecedentId: entry?.id ?? null, reason: input.reason } };
			},
			event: "governance.appeal.overturned",
		}),
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for (const record of await records<AppealData>(context, APPEAL, "lodged")) await context.features.act(APPEAL, record.key, "reject", {});
		},
	},
});

export const courtModules: readonly FeatureModule[] = [follow, appeal];
