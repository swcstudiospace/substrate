/** CF-SKILLS-12: which transcripts were mined, under a lease, so none is dropped or mined twice. */
import { z } from "zod";
import type { SkillMiningResult, SkillTranscriptClaim } from "../../catalogue/skills.ts";
import { action, creation, feature, type FeatureModule, walkRecords } from "../../engine/types.ts";
import { HOUR_MS, type LibraryPort, NONE, type None, PrNumber, Slug } from "./shared.ts";

export const MINING = "CF-SKILLS-12";
export const CLAIM_LEASE_MS = 2 * HOUR_MS;

export interface MiningData extends SkillTranscriptClaim {
	readonly result: SkillMiningResult | null;
}

const Hash = z.string().regex(/^[0-9a-f]{64}$/);

export function miningModule(library: LibraryPort): FeatureModule {
	const free = { claimedBy: "", leaseUntil: "" };
	return feature<MiningData>({
		id: MINING,
		create: creation<MiningData, { transcriptId: string; contentSha256: string }>({
			role: "surface",
			input: z.strictObject({ transcriptId: Slug, contentSha256: Hash }),
			key: (input, actor) => `${actor.surface}|${input.transcriptId}`,
			data: ({ input, actor }) => ({ surface: actor.surface, ...input, ...free, result: null }),
		}),
		actions: {
			claim: action<MiningData, { session: string }>({
				from: ["available"],
				to: "claimed",
				role: "owner",
				input: z.strictObject({ session: Slug }),
				data: ({ record, input, deps }) => ({ ...record.data, claimedBy: input.session, leaseUntil: new Date(deps.now().getTime() + CLAIM_LEASE_MS).toISOString() }),
				event: "skills.mining.claimed",
			}),
			release: action<MiningData, None>({
				from: ["claimed"],
				to: "available",
				role: "surface",
				input: NONE,
				guard: ({ record, actor, deps }) => {
					if (actor.isOperator) return null;
					return actor.isServer && Date.parse(record.data.leaseUntil) <= deps.now().getTime() ? null : "the lease is live; only an operator releases it";
				},
				data: ({ record }) => ({ ...record.data, ...free }),
			}),
			mine: action<MiningData, { prNumbers: number[] }>({
				from: ["claimed"],
				to: "mined",
				role: "owner",
				input: z.strictObject({ prNumbers: z.array(PrNumber).max(20).default([]) }),
				// A claimed pull request that cannot be read throws, so nothing is recorded as mined on its word.
				guard: async ({ input, deps }) => {
					for (const number of input.prNumbers) await library(deps).pr(number);
					return null;
				},
				data: ({ record, input }) => ({ ...record.data, leaseUntil: "", result: { outcome: "skill_proposed", prNumbers: input.prNumbers } }),
				event: "skills.mining.completed",
			}),
			skip: action<MiningData, { reason: "nothing_reusable" | "unreadable" }>({
				from: ["claimed"],
				to: "skipped",
				role: "owner",
				input: z.strictObject({ reason: z.enum(["nothing_reusable", "unreadable"]) }),
				data: ({ record, input }) => ({ ...record.data, leaseUntil: "", result: { outcome: input.reason, prNumbers: [] } }),
				event: "skills.mining.completed",
			}),
			changed: action<MiningData, { contentSha256: string }>({
				from: ["mined", "skipped"],
				to: "available",
				role: "owner",
				input: z.strictObject({ contentSha256: Hash }),
				guard: ({ record, input }) => (input.contentSha256 === record.data.contentSha256 ? "the transcript has not changed" : null),
				data: ({ record, input }) => ({ ...record.data, ...free, contentSha256: input.contentSha256, result: null }),
			}),
		},
		sweep: {
			everySeconds: 300,
			run: async (context) => {
				for await (const record of walkRecords(context, MINING, { state: "claimed" })) await context.features.act(MINING, record.key, "release");
			},
		},
	});
}
