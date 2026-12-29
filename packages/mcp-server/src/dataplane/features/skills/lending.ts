/** CF-SKILLS-13 durable lending grants, 14 recall of lent skills. */
import { z } from "zod";
import { forgetIdOfMarker } from "../../../memory-forget.ts";
import { lendAllowed, LEND_ANY_SKILL } from "../../../skill-lending.ts";
import { type SubstrateEvent, type Surface, SURFACES } from "../../../types.ts";
import type { SkillLendPolicy, SkillLendRevocation, SkillLoan, SkillLoanRecall } from "../../catalogue/skills.ts";
import { action, creation, feature, type FeatureDeps, type FeatureModule, type FeatureRecord, type ServerContext, walkRecords, writerOf } from "../../engine/types.ts";
import { DAY_MS, NONE, type None, Note, SkillName, Slug, text, written } from "./shared.ts";

export const GRANT = "CF-SKILLS-13";
export const LOAN = "CF-SKILLS-14";
export const LOAN_RETENTION_MS = 90 * DAY_MS;

export interface GrantData extends SkillLendPolicy {
	readonly revocation: SkillLendRevocation | null;
}

const SurfaceName = z.enum(SURFACES);
const Expiry = z.strictObject({ expiresAt: z.iso.datetime().nullable().default(null) });
const lockName = (borrower: string): string => `skills:lend:${borrower}`;

const live = (deps: FeatureDeps, data: GrantData): boolean => data.expiresAt === null || Date.parse(data.expiresAt) > deps.now().getTime();

/**
 * Runs `deliver` with the skills (`*` for all) `borrower` holds an active grant for from `owner`, under the lock a
 * revocation takes: once a revoke has committed, no later delivery sees the grant. A store that cannot be read grants
 * nothing, which leaves only the boot seed grants the caller adds.
 */
export function withLendGrants<T>(context: ServerContext, borrower: Surface, owner: Surface, deliver: (skills: ReadonlySet<string>) => Promise<T>): Promise<T> {
	return context.lock(lockName(borrower), async () => {
		const skills = new Set<string>();
		try {
			for await (const record of walkRecords<GrantData>(context, GRANT, { state: "active", keyPrefix: `${owner}|${borrower}|` })) {
				if (live(context.deps, record.data)) skills.add(record.data.skill);
			}
		} catch {
			skills.clear();
		}
		return deliver(skills);
	});
}

/** An active grant record in the shape the lending tools answer. */
export const lendGrantOf = (record: Pick<FeatureRecord<GrantData>, "data" | "updatedAt">) => ({ owner: record.data.owner as Surface, borrower: record.data.borrower as Surface, skill: record.data.skill, granted_by: record.data.grantedBy as Surface, granted_at: record.updatedAt });

/** Every grant in force, for the operator's status read. */
export async function activeLendGrants(context: Pick<ServerContext, "features" | "deps">): Promise<ReturnType<typeof lendGrantOf>[]> {
	const grants: ReturnType<typeof lendGrantOf>[] = [];
	for await (const record of walkRecords<GrantData>(context, GRANT, { state: "active" })) if (live(context.deps, record.data)) grants.push(lendGrantOf(record));
	return grants;
}

interface Ask {
	owner: Surface;
	borrower: Surface;
	skill: string;
}

const grantModule: FeatureModule = feature<GrantData>({
	id: GRANT,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.owner || actor.surface === record.data.borrower,
	create: creation<GrantData, Ask>({
		role: "surface",
		input: z.strictObject({ owner: SurfaceName, borrower: SurfaceName, skill: z.union([z.literal(LEND_ANY_SKILL), SkillName]) }),
		key: (input) => `${input.owner}|${input.borrower}|${input.skill}`,
		guard: ({ input, actor }) => {
			if (input.owner === input.borrower) return "a surface does not lend to itself";
			return actor.isServer || actor.isOperator || actor.surface === input.borrower ? null : "only the borrower requests a grant";
		},
		data: ({ input }) => ({ ...input, grantedBy: "", expiresAt: null, revocation: null }),
		event: "skills.lend.requested",
	}),
	actions: (() => {
		const granting = (from: "requested" | "revoked" | "expired") =>
			action<GrantData, { expiresAt: string | null }>({
				from: [from],
				to: "active",
				role: "operator",
				input: Expiry,
				lock: ({ record }) => lockName(record.data.borrower),
				guard: ({ input, deps, actor }) => {
					if (actor.isServer) return "only an operator grants";
					return input.expiresAt !== null && Date.parse(input.expiresAt) <= deps.now().getTime() ? "the expiry has already passed" : null;
				},
				data: ({ record, input, actor }) => ({ ...record.data, grantedBy: actor.surface, expiresAt: input.expiresAt, revocation: null }),
				event: "skills.lend.granted",
			});
		return {
			grant: granting("requested"),
			regrant: granting("revoked"),
			renew: granting("expired"),
			refuse: action<GrantData, None>({ from: ["requested"], to: "refused", role: "operator", input: NONE }),
			revoke: action<GrantData, { reason: string }>({
				from: ["active"],
				to: "revoked",
				role: "surface",
				input: z.strictObject({ reason: Note }),
				lock: ({ record }) => lockName(record.data.borrower),
				guard: ({ record, actor }) => (actor.isOperator || actor.surface === record.data.owner ? null : "only the owner or an operator revokes"),
				data: ({ record, input, actor, deps }) => ({ ...record.data, revocation: { revokedBy: actor.surface, reason: input.reason, at: deps.now().toISOString() } }),
				event: "skills.lend.revoked",
			}),
			expire: action<GrantData, None>({
				from: ["active"],
				to: "expired",
				role: "server",
				input: NONE,
				lock: ({ record }) => lockName(record.data.borrower),
				guard: ({ record, deps }) => (live(deps, record.data) ? "the grant has not expired" : null),
				event: "skills.lend.expired",
			}),
		};
	})(),
	sweep: {
		everySeconds: 60,
		run: async (context) => {
			for await (const record of walkRecords(context, GRANT, { state: "active" })) await context.features.act(GRANT, record.key, "expire");
		},
	},
});

// ── CF-SKILLS-14 ────────────────────────────────────────────────────────────

export interface LoanData extends SkillLoan {
	readonly recall: SkillLoanRecall | null;
}

/** Why a loan no longer stands, or null. Throws when the index cannot be read. */
async function recallCause(context: ServerContext, data: LoanData): Promise<Pick<SkillLoanRecall, "cause" | "replacementId"> | null> {
	const index = context.deps.substrate.index;
	if (!index) throw new Error("the index is unreadable");
	const entry = await index.readEntry(data.memoryId);
	if (!entry) return { cause: "forgotten", replacementId: null };
	if (entry.superseded_by !== undefined) {
		return forgetIdOfMarker(entry.superseded_by) === null ? { cause: "superseded", replacementId: entry.superseded_by } : { cause: "forgotten", replacementId: null };
	}
	if (entry.expired === true) return { cause: "expired", replacementId: null };
	if (entry.needs_reverification) return { cause: "needs_reverification", replacementId: null };
	const owner = data.owner as Surface;
	const borrower = data.borrower as Surface;
	if (lendAllowed(context.deps.config.skillLending.seed, borrower, owner, data.skill)) return null;
	let revoked = false;
	for (const skill of [data.skill, LEND_ANY_SKILL]) {
		const grant = await context.features.get<GrantData>(GRANT, `${owner}|${borrower}|${skill}`);
		if (grant?.state === "active" && live(context.deps, grant.data)) return null;
		revoked ||= grant?.state === "revoked" || grant?.state === "expired" || grant?.state === "active";
	}
	return revoked ? { cause: "grant_revoked", replacementId: null } : null;
}

/** The lines a borrower's brief carries for skills recalled from it. */
export async function recalledLoanLines(context: Pick<ServerContext, "features" | "deps">, borrower: Surface): Promise<string[]> {
	const lines: string[] = [];
	for await (const record of walkRecords<LoanData>(context, LOAN, { state: "recalled", keyPrefix: `${borrower}|` }, 20)) {
		const { owner, skill, recall } = record.data;
		lines.push(`recalled skill ${owner}/${skill} (${recall?.cause}): ${recall?.replacementId ? `borrow it again for the replacement ${recall.replacementId}` : "no replacement"}`);
	}
	return lines;
}

interface Lent {
	owner: Surface;
	borrower: Surface;
	skill: string;
	memoryId: string;
	contentSha256: string;
}

/** Opens, or renews, the loan a server-written `skill.lent` event records. */
async function lent(context: ServerContext, event: SubstrateEvent): Promise<void> {
	if (writerOf(event) !== "server") return;
	const owner = text(event, "owner");
	const borrower = text(event, "borrower");
	const skill = text(event, "skill");
	const memoryId = text(event, "memory_id");
	const contentSha256 = text(event, "content_sha256");
	if (!owner || !borrower || !skill || !memoryId || !contentSha256) return;
	for await (const record of walkRecords<LoanData>(context, LOAN, { state: ["recalled", "acknowledged"], keyPrefix: `${borrower}|` })) {
		if (record.data.owner === owner && record.data.recall?.replacementId === memoryId) {
			await context.features.act(LOAN, record.key, "reborrow", { memoryId, contentSha256 });
			return;
		}
	}
	const made = await context.features.create(LOAN, { owner, borrower, skill, memoryId, contentSha256 });
	// The same content borrowed again replays its loan. The sweep re-reads older deliveries, so only a later one reopens it.
	if (made.ok && made.replayed && made.record.state !== "current" && Date.parse(event.ts) > Date.parse(made.record.updatedAt)) {
		await context.features.act(LOAN, made.record.key, "reborrow", { memoryId, contentSha256 });
	}
}

const loanModule: FeatureModule = (() => {
	const causes = new WeakMap<object, Pick<SkillLoanRecall, "cause" | "replacementId">>();
	const retention = (from: readonly string[]) => (createdAt: string, deps: FeatureDeps) => (deps.now().getTime() - Date.parse(createdAt) >= LOAN_RETENTION_MS ? null : `the retention window of a ${from.join("/")} loan has not passed`);
	const standing = retention(["current", "recalled"]);
	return feature<LoanData>({
		id: LOAN,
		read: (actor, record) => actor.isOperator || actor.surface === record.data.owner || actor.surface === record.data.borrower,
		create: creation<LoanData, Lent>({
			role: "server",
			input: z.strictObject({ owner: SurfaceName, borrower: SurfaceName, skill: SkillName, memoryId: Slug, contentSha256: z.string().regex(/^[0-9a-f]{64}$/) }),
			key: (input) => `${input.borrower}|${input.memoryId}|${input.contentSha256}`,
			data: ({ input, deps }) => ({ ...input, lentAt: deps.now().toISOString(), recall: null }),
			// The entry may have changed between the delivery and this record.
			effect: async ({ features, record }) => {
				await features.act(LOAN, record.key, "recall");
			},
			event: "skills.loan.opened",
		}),
		actions: {
			recall: action<LoanData, None>({
				from: ["current"],
				to: "recalled",
				role: "server",
				input: NONE,
				guard: async (context) => {
					const cause = await recallCause(context, context.record.data);
					if (!cause) return "the lent entry and its grant still stand";
					causes.set(context, cause);
					return null;
				},
				data: (context) => {
					const found = causes.get(context);
					return { ...context.record.data, recall: found ? { ...found, acknowledgedAt: null } : null };
				},
				event: "skills.loan.recalled",
			}),
			acknowledge: action<LoanData, None>({
				from: ["recalled"],
				to: "acknowledged",
				role: "surface",
				input: NONE,
				guard: ({ record, actor }) => (!actor.isServer && actor.surface === record.data.borrower ? null : "only the borrower acknowledges"),
				data: ({ record, deps }) => ({ ...record.data, recall: record.data.recall && { ...record.data.recall, acknowledgedAt: deps.now().toISOString() } }),
				event: "skills.loan.acknowledged",
			}),
			reborrow: action<LoanData, { memoryId: string; contentSha256: string }>({
				from: ["acknowledged", "recalled", "closed"],
				to: "current",
				role: "server",
				input: z.strictObject({ memoryId: Slug, contentSha256: z.string().regex(/^[0-9a-f]{64}$/) }),
				guard: ({ record, input }) => {
					if (record.data.memoryId === input.memoryId && record.data.contentSha256 === input.contentSha256) return null;
					return record.state !== "closed" && record.data.recall?.replacementId === input.memoryId ? null : "that is neither the lent entry nor its replacement";
				},
				data: ({ record, input, deps }) => ({ ...record.data, ...input, lentAt: deps.now().toISOString(), recall: null }),
				effect: async ({ features, moved }) => {
					await features.act(LOAN, moved.key, "recall");
				},
			}),
			expire_retention: action<LoanData, None>({
				from: ["current", "recalled"],
				to: "closed",
				role: "server",
				input: NONE,
				guard: ({ record, deps }) => standing(record.data.lentAt, deps),
			}),
			close_without_replacement: action<LoanData, None>({
				from: ["acknowledged"],
				to: "closed",
				role: "server",
				input: NONE,
				guard: ({ record }) => (record.data.recall?.replacementId ? "a replacement can still be borrowed" : null),
			}),
		},
		observe: { wants: (event) => event.payload["action"] === "skill.lent", handle: (event, context) => lent(context, event) },
		sweep: {
			everySeconds: 120,
			run: async (context) => {
				// Deliveries whose observation was lost: opening a known loan replays it.
				for (const event of await written(context.deps, "skill.lent", "server", new Date(context.deps.now().getTime() - DAY_MS).toISOString())) await lent(context, event);
				for await (const record of walkRecords(context, LOAN, { state: ["current", "recalled", "acknowledged"] })) {
					const { features } = context;
					if (record.state === "acknowledged") await features.act(LOAN, record.key, "close_without_replacement");
					else if (!(await features.act(LOAN, record.key, "expire_retention")).ok && record.state === "current") await features.act(LOAN, record.key, "recall");
				}
			},
		},
	});
})();

export const lendingModules: readonly FeatureModule[] = [grantModule, loanModule];
