import { z } from "zod";
import { action, creation, feature, query, walkRecords } from "../../engine/types.ts";
import { digestSchema, keyOf, sessionIdSchema, sha256, textSchema } from "./shared.ts";

export interface EffectUndoData {
	readonly sessionId: string;
	readonly callSeq: number;
	readonly effect: string;
	readonly effectDigest: string;
	readonly compensator: string | null;
	/** What the compensator dedupes on: the same for every attempt at this effect. */
	readonly token: string;
	readonly attempt: number;
	readonly why: string | null;
}

const ID = "CF-REALM-09";
const token = z.string().length(64);

export const effects = feature<EffectUndoData>({
	id: ID,
	create: creation({
		role: "surface",
		input: z.strictObject({
			sessionId: sessionIdSchema,
			callSeq: z.number().int().min(0),
			effect: textSchema,
			effectDigest: digestSchema,
			compensator: z.string().min(1).max(128).nullable(),
		}),
		key: (input) => keyOf(input.sessionId, input.callSeq, input.effectDigest),
		data: ({ input }) => ({
			...input,
			token: sha256(JSON.stringify([input.sessionId, input.callSeq, input.effectDigest])),
			attempt: 0,
			why: null,
		}),
		effect: async ({ record, features }) => {
			if (record.data.compensator === null) await features.act(ID, record.key, "seal");
		},
		event: "realm.effect.recorded",
	}),
	actions: {
		seal: action<EffectUndoData, Record<string, never>>({
			from: ["recorded"],
			to: "irreversible",
			role: "owner",
			input: z.strictObject({}),
			guard: ({ record }) => (record.data.compensator === null ? null : `${record.data.compensator} can undo this effect`),
			data: ({ record }) => ({ ...record.data, why: "no compensator is registered" }),
		}),
		reach: action<EffectUndoData, { toSeq: number }>({
			from: ["recorded"],
			to: "pending_undo",
			role: "owner",
			input: z.strictObject({ toSeq: z.number().int().min(0) }),
			guard: ({ record, input }) => {
				if (record.data.compensator === null) return "no compensator is registered";
				return record.data.callSeq > input.toSeq ? null : "the rollback does not reach this call";
			},
		}),
		/** The journalled call changed nothing, so there is nothing to undo. */
		void: action<EffectUndoData, { why: string }>({
			from: ["recorded", "irreversible"],
			to: "undone",
			role: "owner",
			input: z.strictObject({ why: textSchema }),
			data: ({ record, input }) => ({ ...record.data, why: input.why }),
		}),
		approve: action<EffectUndoData, Record<string, never>>({
			from: ["pending_undo"],
			to: "undoing",
			role: "owner",
			input: z.strictObject({}),
			data: ({ record }) => ({ ...record.data, attempt: record.data.attempt + 1 }),
		}),
		confirm: action<EffectUndoData, { token: string }>({
			from: ["undoing"],
			to: "undone",
			role: "owner",
			input: z.strictObject({ token }),
			guard: ({ record, input }) => (input.token === record.data.token ? null : "the confirmation is for another effect"),
			event: "realm.effect.undone",
		}),
		fail: action<EffectUndoData, { token: string; why: string }>({
			from: ["undoing"],
			to: "undo_failed",
			role: "owner",
			input: z.strictObject({ token, why: textSchema }),
			guard: ({ record, input }) => (input.token === record.data.token ? null : "the failure is for another effect"),
			data: ({ record, input }) => ({ ...record.data, why: input.why }),
		}),
		retry: action<EffectUndoData, { attempt: number }>({
			from: ["undo_failed"],
			to: "undoing",
			role: "operator",
			input: z.strictObject({ attempt: z.number().int().min(1) }),
			guard: ({ record, input }) => (input.attempt === record.data.attempt + 1 ? null : "not the next attempt"),
			data: ({ record, input }) => ({ ...record.data, attempt: input.attempt, why: null }),
		}),
	},
	queries: {
		/** What a rollback to `toSeq` would meet, newest first. It stops at the first effect that cannot be undone. */
		plan: query<{ sessionId: string; toSeq: number }>({
			role: "surface",
			input: z.strictObject({ sessionId: sessionIdSchema, toSeq: z.number().int().min(0) }),
			run: async (context) => {
				const { input } = context;
				const records = await Array.fromAsync(walkRecords<EffectUndoData>(context, ID, { keyPrefix: `${input.sessionId}:` }));
				const inRange = records
					.filter((r) => r.data.sessionId === input.sessionId && r.data.callSeq > input.toSeq && r.state !== "undone")
					.sort((a, b) => b.data.callSeq - a.data.callSeq)
					.map((r) => ({ key: r.key, callSeq: r.data.callSeq, effect: r.data.effect, state: r.state, compensator: r.data.compensator }));
				const irreversible = inRange.filter((e) => e.compensator === null);
				return { irreversible, stopsAt: irreversible[0]?.callSeq ?? null, effects: inRange };
			},
		}),
	},
});
