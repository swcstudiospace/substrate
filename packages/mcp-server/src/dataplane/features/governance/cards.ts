/** CF-GOVERNANCE-16 reviewed agent card revisions. */
import { z } from "zod";
import type { GovernanceCardRevision, GovernanceCardSkillReview } from "../../catalogue/governance.ts";
import { buildAgentCard, type AgentSkill } from "../../../agent-card.ts";
import { signHandoff, type HandoffSignature } from "../../../handoff.ts";
import type { MemoryEntry, Surface } from "../../../types.ts";
import { action, creation, feature, query, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { attempt, events, Id, Reason, records, sha256, stash, SurfaceName } from "./common.ts";

const CARD = "CF-GOVERNANCE-16";
const none = z.strictObject({});

export interface CardData extends GovernanceCardSkillReview {
	readonly declineReason?: string;
	/** The card revision this record's publication or withdrawal stored. */
	readonly revision?: GovernanceCardRevision;
}
export interface ReviewedCard {
	readonly revision: GovernanceCardRevision | null;
	readonly skills: readonly AgentSkill[];
	/** True when review records could not be read and the last signed revision is served. */
	readonly stale: boolean;
}

const teachables = (context: ServerContext, surface: string): Promise<MemoryEntry[]> => context.deps.substrate.teachablesForSurface(surface);
async function live(context: ServerContext, data: Pick<CardData, "surface" | "memoryId" | "contentDigest">): Promise<boolean> {
	return (await teachables(context, data.surface)).some((entry) => entry.id === data.memoryId && sha256(entry.text) === data.contentDigest);
}

const latest = (list: readonly { readonly data: CardData }[]): GovernanceCardRevision | null =>
	list.reduce<GovernanceCardRevision | null>((best, record) => (record.data.revision !== undefined && record.data.revision.revision > (best?.revision ?? 0) ? record.data.revision : best), null);

/** The next revision of a surface's card: every published, live skill, with `add` or without `drop`. Call under the card lock. */
async function nextRevision(context: ServerContext, surface: string, add: string | null, drop: string | null): Promise<GovernanceCardRevision> {
	const all = await records<CardData>(context, CARD, undefined, `${surface}|`);
	const current = new Set((await teachables(context, surface)).map((entry) => entry.id));
	const ids = new Set(all.filter((record) => record.state === "published").map((record) => record.data.memoryId));
	if (add !== null) ids.add(add);
	if (drop !== null) ids.delete(drop);
	const skillIds = [...ids].filter((id) => current.has(id)).sort();
	const revision = (latest(all)?.revision ?? 0) + 1;
	const digest = sha256(JSON.stringify([surface, revision, skillIds]));
	const keyId = context.deps.config.handoffKeyId;
	const key = keyId === null ? undefined : context.deps.config.handoffKeys.get(keyId);
	const signed = keyId === null || key === undefined ? null : signHandoff<Record<string, unknown> & { signature: HandoffSignature | null }>({ surface, revision, skillIds, digest, signature: null }, { key_id: keyId, key }, context.deps.now()).signature;
	// Key id and signing time are part of what the value covers, so they travel with it.
	const signature = signed === null ? null : `${signed.key_id}|${signed.signed_at}|${signed.value}`;
	return { surface, revision, skillIds, digest, signature };
}

const served = new Map<string, ReviewedCard>();
/** What the agent card route serves as endorsed: the newest signed revision's skills that are still live. */
export async function reviewedCard(context: ServerContext, surface: Surface): Promise<ReviewedCard> {
	try {
		const revision = latest(await records<CardData>(context, CARD, undefined, `${surface}|`));
		const card = buildAgentCard(surface, await teachables(context, surface));
		const result: ReviewedCard = { revision, skills: card.skills.filter((skill) => revision?.skillIds.includes(skill.id) === true), stale: false };
		served.set(surface, result);
		return result;
	} catch {
		const last = served.get(surface);
		return last === undefined ? { revision: null, skills: [], stale: true } : { ...last, stale: true };
	}
}

const ProposeInput = z.strictObject({ surface: SurfaceName, memoryId: Id, contentDigest: z.string().regex(/^[0-9a-f]{64}$/) });
type ProposeInput = z.infer<typeof ProposeInput>;
const Endorse = z.strictObject({ contentDigest: z.string().regex(/^[0-9a-f]{64}$/) });
type Endorse = z.infer<typeof Endorse>;
const Decline = z.strictObject({ reason: Reason });
type Decline = z.infer<typeof Decline>;
const cardLock = ({ record }: { record: { data: CardData } }) => `card|${record.data.surface}`;
const built = stash<GovernanceCardRevision>();

const card = feature<CardData>({
	id: CARD,
	read: "surface",
	create: creation<CardData, ProposeInput>({
		role: "surface",
		input: ProposeInput,
		key: (input) => `${input.surface}|${input.memoryId}|${input.contentDigest}`,
		async guard(context) {
			const { input, actor } = context;
			if (!actor.isServer && !actor.isOperator && actor.surface !== input.surface) return "authors propose their own teachables";
			return (await live(context, input)) ? null : "no such live teachable with that content";
		},
		data: ({ input }) => ({ surface: input.surface, memoryId: input.memoryId, contentDigest: input.contentDigest, reviewer: null }),
		event: "governance.card_skill.proposed",
	}),
	actions: {
		endorse: action<CardData, Endorse>({
			from: ["proposed"],
			to: "endorsed",
			role: "surface",
			input: Endorse,
			async guard(context) {
				const { record, actor, input } = context;
				if (actor.surface === record.data.surface) return "an author does not endorse its own teachable";
				if (input.contentDigest !== record.data.contentDigest) return "the review names other content";
				return (await live(context, record.data)) ? null : "the teachable is superseded or forgotten";
			},
			data: ({ record, actor }) => ({ ...record.data, reviewer: actor.surface }),
			async effect(context) {
				await context.features.act(CARD, context.record.key, "publish", {});
			},
			event: "governance.card_skill.endorsed",
		}),
		decline: action<CardData, Decline>({
			from: ["proposed"],
			to: "declined",
			role: "surface",
			input: Decline,
			guard: ({ record, actor }) => (actor.surface === record.data.surface ? "an author does not review its own teachable" : null),
			data: ({ record, actor, input }) => ({ ...record.data, reviewer: actor.surface, declineReason: input.reason }),
			event: "governance.card_skill.declined",
		}),
		publish: action<CardData, Record<string, never>>({
			from: ["endorsed"],
			to: "published",
			role: "server",
			input: none,
			lock: cardLock,
			async guard(context) {
				const { data } = context.record;
				if (!(await live(context, data))) return "the teachable is superseded or forgotten";
				const revision = await nextRevision(context, data.surface, data.memoryId, null);
				return revision.signature === null ? "no card signing key is configured" : built.put(context, revision);
			},
			data(context) {
				const revision = built.take(context);
				return revision === undefined ? context.record.data : { ...context.record.data, revision };
			},
			event: "governance.card_skill.published",
		}),
		withdraw: action<CardData, Record<string, never>>({
			from: ["proposed", "endorsed", "published"],
			to: "withdrawn",
			role: "operator",
			input: none,
			lock: cardLock,
			async guard(context) {
				const { record, actor } = context;
				// An operator may pull a published skill; otherwise only a superseded or forgotten teachable is withdrawn.
				if (!actor.isServer && record.state === "published") return null;
				return (await live(context, record.data)) ? "the teachable is still live" : null;
			},
			async data(context) {
				const { record } = context;
				return record.state === "published" ? { ...record.data, revision: await nextRevision(context, record.data.surface, null, record.data.memoryId) } : record.data;
			},
			event: "governance.card_skill.withdrawn",
		}),
	},
	queries: {
		card: query<{ surface: Surface }>({ role: "surface", input: z.strictObject({ surface: SurfaceName }), run: (context) => reviewedCard(context, context.input.surface) }),
	},
	sweep: {
		everySeconds: 300,
		async run(context) {
			for (const event of await events(context, { action: "teachable" })) {
				const memoryId = event.payload["memory_id"];
				const entry = typeof memoryId === "string" ? (await teachables(context, event.surface)).find((item) => item.id === memoryId) : undefined;
				if (entry !== undefined) await context.features.create(CARD, { surface: event.surface, memoryId, contentDigest: sha256(entry.text) });
			}
			for (const record of await records<CardData>(context, CARD, ["proposed", "endorsed", "published"])) await attempt(context, CARD, record.key, record.state === "endorsed" ? ["withdraw", "publish"] : ["withdraw"]);
		},
	},
});

export const cardModules: readonly FeatureModule[] = [card];
