import { z } from "zod";
import type { SubstrateEvent } from "../../../types.ts";
import { action, creation, feature, query, writerOf, type FeatureRecord, type ServerContext } from "../../engine/types.ts";
import { activeConfinement } from "./policy-epochs.ts";
import { isoIn, keyOf, observations, passed, sessionIdSchema, sweepDue, textSchema } from "./shared.ts";

/** A lease names a secret; the value stays with the daemon and never reaches a record or an event. */
export interface SecretLeaseData {
	readonly sessionId: string;
	readonly secretName: string;
	readonly audience: string;
	readonly maxUses: number;
	readonly ttlSeconds: number;
	readonly expiresAt: string | null;
	readonly why: string | null;
}

const ID = "CF-REALM-05";
const USED = "realm.secret.used";

async function refusalFor(context: ServerContext, data: SecretLeaseData): Promise<string | null> {
	const declared = (await activeConfinement(context))?.secrets.find((s) => s.name === data.secretName);
	if (declared === undefined) return `no active policy epoch declares the secret ${data.secretName}`;
	if (!declared.audiences.includes(data.audience)) return `policy does not permit the audience ${data.audience}`;
	if (data.maxUses > declared.maxUses) return `policy allows at most ${String(declared.maxUses)} uses`;
	return data.ttlSeconds > declared.maxTtlSeconds ? `policy allows at most ${String(declared.maxTtlSeconds)} seconds` : null;
}

/** Distinct earlier uses the holding daemon recorded, not counting `exceptUse`. */
async function usesOf(context: ServerContext, record: FeatureRecord<SecretLeaseData>, exceptUse?: string): Promise<number> {
	const events = await observations(context.deps, { session_id: record.data.sessionId, actions: [USED], writer: record.owner, since: record.createdAt });
	const uses = new Set<string>();
	for (const event of events) {
		const useId = event.payload["useId"];
		if (event.payload["lease"] === record.key && typeof useId === "string" && useId !== exceptUse) uses.add(useId);
	}
	return uses.size;
}

export const secretLeases = feature<SecretLeaseData>({
	id: ID,
	create: creation({
		role: "surface",
		input: z.strictObject({
			sessionId: sessionIdSchema,
			secretName: z.string().regex(/^[A-Za-z0-9_.-]{1,128}$/),
			audience: z.string().min(1).max(512),
			maxUses: z.number().int().min(1).max(100).default(1),
			ttlSeconds: z.number().int().min(1).max(3600).default(300),
			ordinal: z.number().int().min(1),
		}),
		key: (input) => keyOf(input.sessionId, input.secretName, input.ordinal),
		data: ({ input }) => ({
			sessionId: input.sessionId,
			secretName: input.secretName,
			audience: input.audience,
			maxUses: input.maxUses,
			ttlSeconds: input.ttlSeconds,
			expiresAt: null,
			why: null,
		}),
	}),
	actions: {
		issue: action<SecretLeaseData, Record<string, never>>({
			from: ["requested"],
			to: "issued",
			role: "owner",
			input: z.strictObject({}),
			guard: (context) => refusalFor(context, context.record.data),
			data: ({ record, deps }) => ({ ...record.data, expiresAt: isoIn(deps.now(), record.data.ttlSeconds) }),
			event: "realm.secret.issued",
		}),
		refuse: action<SecretLeaseData, Record<string, never>>({
			from: ["requested"],
			to: "revoked",
			role: "owner",
			input: z.strictObject({}),
			guard: async (context) => ((await refusalFor(context, context.record.data)) === null ? "policy permits this lease" : null),
			data: async (context) => ({ ...context.record.data, why: await refusalFor(context, context.record.data) }),
			event: "realm.secret.revoked",
		}),
		/** The last permitted use. Earlier uses are `realm.secret.used` observations; concurrent last uses race the swap and one wins. */
		redeem: action<SecretLeaseData, { useId: string }>({
			from: ["issued"],
			to: "exhausted",
			role: "owner",
			input: z.strictObject({ useId: z.string().min(1).max(128) }),
			guard: async (context) => {
				const { record, input, deps } = context;
				if (record.data.expiresAt === null || passed(record.data.expiresAt, deps.now())) return "the lease has expired";
				return (await usesOf(context, record, input.useId)) >= record.data.maxUses - 1 ? null : "uses remain: record this one as an observation";
			},
		}),
		revoke: action<SecretLeaseData, { why: string }>({
			from: ["issued"],
			to: "revoked",
			role: "owner",
			input: z.strictObject({ why: textSchema }),
			data: ({ record, input }) => ({ ...record.data, why: input.why }),
			event: "realm.secret.revoked",
		}),
		expire: action<SecretLeaseData, Record<string, never>>({
			from: ["issued"],
			to: "expired",
			role: "server",
			input: z.strictObject({}),
			guard: ({ record, deps }) => (record.data.expiresAt !== null && passed(record.data.expiresAt, deps.now()) ? null : "the lifetime has not passed"),
		}),
	},
	queries: {
		usable: query<{ key: string }>({
			role: "surface",
			input: z.strictObject({ key: z.string().min(1).max(256) }),
			run: async (context) => {
				const record = await context.features.get<SecretLeaseData>(ID, context.input.key);
				if (record === null || record.state !== "issued" || record.data.expiresAt === null || passed(record.data.expiresAt, context.deps.now())) {
					return { usable: false, remaining: 0 };
				}
				const remaining = Math.max(0, record.data.maxUses - (await usesOf(context, record)));
				return { usable: remaining > 0, remaining };
			},
		}),
	},
	observe: {
		wants: (event: SubstrateEvent) => event.kind === "session.end",
		handle: async (event, context) => {
			if (event.session_id === null) return;
			for (const record of await context.features.list<SecretLeaseData>(ID, { state: "issued", keyPrefix: `${event.session_id}:`, limit: 500 })) {
				if (record.data.sessionId === event.session_id && writerOf(event) === record.owner) {
					await context.features.act(ID, record.key, "revoke", { why: "the session stopped" });
				}
			}
		},
	},
	sweep: {
		everySeconds: 10,
		run: (context) => sweepDue<SecretLeaseData>(context, ID, "issued", "expire", (data, now) => data.expiresAt !== null && passed(data.expiresAt, now)),
	},
});
