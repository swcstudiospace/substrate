/**
 * CF-IDENTITY-04: who holds each configured credential and when it was last accepted. Use is sampled in memory and
 * flushed as append-only samples, each flush followed by a coverage beat so a gap never reads as disuse.
 */
import { z } from "zod";
import type { Surface } from "../../../types.ts";
import type { IdentityCredentialHolder, IdentityCredentialUse } from "../../catalogue/identity.ts";
import { action, creation, feature, query, walkRecords, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { beat, BEAT, BEAT_MS, configuredSurface, covered, DIGEST, digestOf, keyOfBeat, message, NO_INPUT, note, ownOrOperator, SHORT, WHEN } from "./shared.ts";

export const HOLDERS = "CF-IDENTITY-04";
export const DORMANCY_MS = 14 * 24 * 60 * 60_000;

export interface CredentialData {
	readonly kind: "credential";
	readonly surface: string;
	readonly credentialDigest: string;
	readonly observedAt: string;
	readonly holder?: IdentityCredentialHolder["holder"];
	readonly host?: IdentityCredentialHolder["host"];
	readonly registeredBy?: IdentityCredentialHolder["registeredBy"];
	readonly dormantSince?: string;
}
export interface UseData extends IdentityCredentialUse {
	readonly kind: "use";
	readonly surface: string;
}
type Data = CredentialData | UseData | z.infer<typeof BEAT>;

const INPUT = z.discriminatedUnion("kind", [
	z.object({ kind: z.literal("credential"), surface: SHORT, credentialDigest: DIGEST }),
	z.object({ kind: z.literal("use"), surface: SHORT, credentialDigest: DIGEST, lastAcceptedAt: WHEN, routes: z.array(SHORT).max(20), calls: z.number().int().min(1), sample: SHORT }),
	BEAT,
]);

const credentialKey = (surface: string, digest: string): string => `cred:${surface}:${digest}`;

/** The newest flushed use of a credential, or null when none was recorded. */
export async function lastUse(context: Pick<ServerContext, "features">, digest: string): Promise<string | null> {
	const [latest] = await context.features.list<UseData>(HOLDERS, { keyPrefix: `use:${digest}:`, limit: 1 });
	return latest?.data.lastAcceptedAt ?? null;
}

interface Sample {
	readonly surface: Surface;
	calls: number;
	last: string;
	readonly routes: Set<string>;
}

export class CredentialUses {
	private pending = new Map<string, Sample>();

	/** An accepted bearer. Synchronous and in memory: authentication never waits for storage. */
	accepted(surface: Surface, token: string, route: string, now: Date): void {
		const digest = digestOf(token);
		let sample = this.pending.get(digest);
		if (sample === undefined) {
			sample = { surface, calls: 0, last: "", routes: new Set() };
			this.pending.set(digest, sample);
		}
		sample.calls += 1;
		sample.last = now.toISOString();
		if (sample.routes.size < 20) sample.routes.add(route.slice(0, 128));
	}

	async flush(context: ServerContext): Promise<boolean> {
		const taken = this.pending;
		this.pending = new Map();
		try {
			for (const [digest, sample] of taken) {
				const observed = await context.features.create(HOLDERS, { kind: "credential", surface: sample.surface, credentialDigest: digest });
				if (!observed.ok) throw new Error(observed.error);
				const stored = await context.features.create(HOLDERS, { kind: "use", surface: sample.surface, credentialDigest: digest, lastAcceptedAt: sample.last, routes: [...sample.routes], calls: sample.calls, sample: crypto.randomUUID() });
				if (!stored.ok) throw new Error(stored.error);
				taken.delete(digest);
			}
			await beat(context, HOLDERS);
			return true;
		} catch (cause) {
			// What was not stored is kept for the next flush; no beat marks the window as a gap.
			for (const [digest, sample] of taken) {
				const newer = this.pending.get(digest);
				if (newer === undefined) this.pending.set(digest, sample);
				else newer.calls += sample.calls;
			}
			process.stderr.write(`[substrate] credential use not recorded: ${message(cause)}\n`);
			return false;
		}
	}
}

export function holderModule(uses: CredentialUses): FeatureModule {
	const usedSince = async (context: ServerContext, digest: string, since: number): Promise<boolean> => {
		const last = await lastUse(context, digest);
		return last !== null && Date.parse(last) >= since;
	};
	const gone = async (context: ServerContext, data: CredentialData): Promise<boolean> => {
		if (configuredSurface(context.deps.config, data.credentialDigest) !== data.surface) return true;
		const revoked = await context.features.list("CF-IDENTITY-02", { keyPrefix: `${data.credentialDigest}:`, state: "active", limit: 1 });
		return revoked.length > 0;
	};
	const notCredential = (data: Data): string | null => (data.kind === "credential" ? null : "only a credential row moves");

	return feature<Data>({
		id: HOLDERS,
		read: (actor, record) => record.data.kind !== "beat" && ownOrOperator(actor, record.data.surface),
		create: creation<Data, z.infer<typeof INPUT>>({
			role: "server",
			input: INPUT,
			key: (input) => (input.kind === "beat" ? keyOfBeat(input) : input.kind === "use" ? `use:${input.credentialDigest}:${input.sample}` : credentialKey(input.surface, input.credentialDigest)),
			data: ({ input, deps }) => {
				if (input.kind === "credential") return { ...input, observedAt: deps.now().toISOString() };
				if (input.kind === "beat") return input;
				const { sample: _sample, ...data } = input;
				return data;
			},
			effect: async (context) => {
				const data = context.record.data;
				if (data.kind === "credential") await note(context, "identity.holder.observed", "a configured credential was accepted for the first time", { surface: data.surface, credentialDigest: data.credentialDigest });
			},
		}),
		actions: {
			register: action<Data, { holder: string; host: string }>({
				from: ["unregistered"],
				to: "registered",
				role: "operator",
				input: z.object({ holder: z.string().min(1).max(100), host: z.string().min(1).max(100) }),
				guard: ({ deps, record }) => {
					const data = record.data;
					if (data.kind !== "credential") return notCredential(data);
					return configuredSurface(deps.config, data.credentialDigest) === data.surface ? null : "the digest is not configured for that surface";
				},
				data: ({ record, input, actor }) => ({ ...(record.data as CredentialData), ...input, registeredBy: actor.surface }),
				event: "identity.holder.registered",
			}),
			dormant: action<Data, unknown>({
				from: ["registered"],
				to: "dormant",
				role: "server",
				input: NO_INPUT,
				guard: async (context) => {
					const data = context.record.data;
					if (data.kind !== "credential") return notCredential(data);
					const since = context.deps.now().getTime() - DORMANCY_MS;
					if (Date.parse(data.observedAt) > since) return "the credential is newer than the dormancy window";
					if (await usedSince(context, data.credentialDigest, since)) return "the credential was accepted inside the dormancy window";
					return (await covered(context, HOLDERS, since)) ? null : "use was not recorded for the whole window";
				},
				data: ({ record, deps }) => ({ ...(record.data as CredentialData), dormantSince: deps.now().toISOString() }),
				event: "identity.holder.dormant",
			}),
			revive: action<Data, unknown>({
				from: ["dormant"],
				to: "registered",
				role: "server",
				input: NO_INPUT,
				guard: async (context) => {
					const data = context.record.data;
					if (data.kind !== "credential") return notCredential(data);
					return (await usedSince(context, data.credentialDigest, Date.parse(data.dormantSince ?? data.observedAt))) ? null : "no accepted call since it went dormant";
				},
				event: "identity.holder.registered",
			}),
			retire: action<Data, unknown>({
				from: ["registered", "dormant"],
				to: "retired",
				role: "surface",
				input: NO_INPUT,
				guard: async (context) => {
					const data = context.record.data;
					if (!context.actor.isServer && !context.actor.isOperator) return "only an operator retires a credential";
					if (data.kind !== "credential") return notCredential(data);
					return (await gone(context, data)) ? null : "the digest is still configured and not revoked";
				},
				event: "identity.holder.retired",
			}),
		},
		queries: {
			register: query<unknown>({
				role: "surface",
				input: NO_INPUT,
				run: async (context) => {
					const rows = [];
					for await (const record of walkRecords<CredentialData>(context, HOLDERS, { keyPrefix: "cred:" })) {
						if (!ownOrOperator(context.actor, record.data.surface)) continue;
						const { kind: _kind, ...data } = record.data;
						rows.push({ ...data, state: record.state, lastAcceptedAt: await lastUse(context, data.credentialDigest) });
					}
					return { holders: rows };
				},
			}),
		},
		sweep: {
			everySeconds: BEAT_MS / 2000,
			run: async (context) => {
				const recording = await uses.flush(context);
				for await (const record of walkRecords<CredentialData>(context, HOLDERS, { keyPrefix: "cred:", state: ["registered", "dormant"] })) {
					if (await gone(context, record.data)) await context.features.act(HOLDERS, record.key, "retire");
					else if (record.state === "dormant") await context.features.act(HOLDERS, record.key, "revive");
					else if (recording) await context.features.act(HOLDERS, record.key, "dormant");
				}
			},
		},
	});
}
