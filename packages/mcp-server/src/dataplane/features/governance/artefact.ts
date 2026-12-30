/** CF-GOVERNANCE-14 artefact retention and reclaim. */
import { z } from "zod";
import type { GovernanceArtefactHold, GovernanceArtefactReclaim } from "../../catalogue/governance.ts";
import type { Surface } from "../../../types.ts";
import { action, creation, feature, type Actor, type FeatureDeps, type FeatureModule, type ServerContext } from "../../engine/types.ts";
import { after, attempt, events, past, records, Scope, scopeAllows, service, stash, type ArtefactRow } from "./common.ts";

const HOLD = "CF-GOVERNANCE-14";
export const RETENTION_SECONDS = 90 * 86_400;
export const NOTICE_SECONDS = 7 * 86_400;
const WATERMARK = 0.8;
const none = z.strictObject({});

export interface HoldData extends GovernanceArtefactHold {
	readonly owner: Surface;
	readonly createdAt: string;
	readonly noticeEnds: string | null;
	readonly reclaim?: GovernanceArtefactReclaim;
}

async function manifests(context: ServerContext, scope: string): Promise<readonly ArtefactRow[]> {
	const port = service(context).artefactManifests?.bind(service(context));
	if (port === undefined) throw new Error("the artefact store cannot be listed in full");
	return port(scope);
}

/** Scope totals for the watermark, read once per scope per minute: a sweep asks for every retained record of a scope. */
const totals = new WeakMap<FeatureDeps, Map<string, { readonly at: number; readonly bytes: number }>>();
async function scopeBytes(context: ServerContext, scope: string): Promise<number> {
	const cache = totals.get(context.deps) ?? new Map<string, { readonly at: number; readonly bytes: number }>();
	totals.set(context.deps, cache);
	const now = context.deps.now().getTime();
	const held = cache.get(scope);
	if (held !== undefined && now - held.at < 60_000) return held.bytes;
	const bytes = (await manifests(context, scope)).reduce((sum, item) => sum + item.bytes, 0);
	cache.set(scope, { at: now, bytes });
	return bytes;
}

/** Everything that names the digest. Throws when any source cannot be read: then nothing is reclaimed. */
async function references(context: ServerContext, { scope, digest }: HoldData): Promise<string[]> {
	const port = service(context).artefactReferences?.bind(service(context));
	if (port === undefined) throw new Error("feature record and ledger references cannot be checked");
	const found = [...(await port(scope, digest))];
	// The table itself, not a search as one surface: an entry nobody else may read still keeps the bytes.
	const { sql } = context.deps;
	if (sql === null) throw new Error("memory cannot be searched");
	const rows = (await sql`select id from memory_entries where superseded_by is null and (position(${digest} in body) > 0 or position(${digest} in coalesce(subject, '')) > 0) limit 20`) as { id: string }[];
	found.push(...rows.map((row) => `memory:${row.id}`));
	return found.slice(0, 20);
}

const HoldInput = z.strictObject({ scope: Scope, digest: z.string().regex(/^[0-9a-f]{64}$/), createdAt: z.string().max(40) });
type HoldInput = z.infer<typeof HoldInput>;
const Extend = z.strictObject({ until: z.string().datetime() });
type Extend = z.infer<typeof Extend>;
const freed = stash<number>();
const listed = stash<ArtefactRow>();
const digestLock = ({ record }: { record: { data: HoldData } }) => `artefact|${record.data.digest}`;
const mayHold = (context: ServerContext, data: HoldData, actor: Actor): boolean => actor.isOperator || actor.surface === data.owner || scopeAllows(context, actor.surface, data.scope, "read");

const hold = feature<HoldData>({
	id: HOLD,
	read: (actor, record) => actor.isOperator || actor.surface === record.data.owner,
	create: creation<HoldData, HoldInput>({
		role: "surface",
		input: HoldInput,
		key: (input) => `${input.scope}|${input.digest}|${input.createdAt}`,
		async guard(context) {
			const { input, actor } = context;
			if (!actor.isServer && !scopeAllows(context, actor.surface, input.scope, "read")) return "no read grant for the scope";
			const item = (await manifests(context, input.scope)).find((entry) => entry.digest === input.digest && entry.created_at === input.createdAt);
			return item === undefined ? "the scope holds no such artefact" : listed.put(context, item);
		},
		data(context) {
			const { scope, digest, createdAt } = context.input;
			const item = listed.take(context);
			if (item === undefined) throw new Error("the manifest is gone");
			return { scope, digest, bytes: item.bytes, owner: item.owner as Surface, createdAt, retainUntil: null, referencedBy: [], noticeEnds: null };
		},
	}),
	actions: {
		expire: action<HoldData, Record<string, never>>({
			from: ["retained"],
			to: "expiring",
			role: "server",
			input: none,
			async guard(context) {
				const { data } = context.record;
				let due = past(context, new Date(Date.parse(data.createdAt) + RETENTION_SECONDS * 1000).toISOString());
				const quota = context.deps.config.artefacts.quotaBytes;
				if (!due && quota !== null) due = (await scopeBytes(context, data.scope)) > quota * WATERMARK;
				if (!due) return "within retention";
				return (await references(context, data)).length === 0 ? null : "the digest is referenced";
			},
			data: (context) => ({ ...context.record.data, noticeEnds: after(context, NOTICE_SECONDS) }),
			event: "governance.artefact_retention.expiring",
		}),
		extend: action<HoldData, Extend>({
			from: ["expiring"],
			to: "held",
			role: "surface",
			input: Extend,
			guard(context) {
				if (!mayHold(context, context.record.data, context.actor)) return "only the owner or a scope reader extends";
				return past(context, context.input.until) ? "the hold date has passed" : null;
			},
			data: ({ record, input }) => ({ ...record.data, retainUntil: input.until }),
			event: "governance.artefact_retention.held",
		}),
		lapse: action<HoldData, Record<string, never>>({
			from: ["held"],
			to: "expiring",
			role: "server",
			input: none,
			guard: (context) => (context.record.data.retainUntil !== null && past(context, context.record.data.retainUntil) ? null : "the hold is live"),
			data: (context) => ({ ...context.record.data, retainUntil: null, noticeEnds: after(context, NOTICE_SECONDS) }),
			event: "governance.artefact_retention.expiring",
		}),
		approve: action<HoldData, Record<string, never>>({
			from: ["expiring"],
			to: "approved",
			role: "operator",
			input: none,
			async guard(context) {
				const { data } = context.record;
				if (data.noticeEnds === null || !past(context, data.noticeEnds)) return "the notice window is open";
				return (await references(context, data)).length === 0 ? null : "the digest is referenced";
			},
			data: (context) => ({ ...context.record.data, reclaim: { scope: context.record.data.scope, digest: context.record.data.digest, approvedBy: context.actor.surface, bytesFreed: 0 } }),
			async effect(context) {
				await attempt(context, HOLD, context.record.key, ["restore", "reclaim"]);
			},
			event: "governance.artefact_retention.approved",
		}),
		restore: action<HoldData, Record<string, never>>({
			from: ["expiring", "approved"],
			to: "retained",
			role: "server",
			input: none,
			async guard(context) {
				const found = await references(context, context.record.data);
				return found.length > 0 ? null : "nothing references the digest";
			},
			data: async (context) => ({ ...context.record.data, referencedBy: await references(context, context.record.data), noticeEnds: null }),
		}),
		reclaim: action<HoldData, Record<string, never>>({
			from: ["approved"],
			to: "reclaimed",
			role: "server",
			input: none,
			lock: digestLock,
			async guard(context) {
				const { data } = context.record;
				if ((await references(context, data)).length > 0) return "the digest is referenced again";
				const result = await service(context).artefactReclaim?.(data.scope, data.digest);
				return result === undefined || result === null ? "the store did not reclaim it" : freed.put(context, result.bytesFreed);
			},
			data(context) {
				const { data } = context.record;
				return data.reclaim === undefined ? data : { ...data, reclaim: { ...data.reclaim, bytesFreed: freed.take(context) ?? 0 } };
			},
			event: "governance.artefact_retention.reclaimed",
		}),
	},
	sweep: {
		everySeconds: 3600,
		async run(context) {
			const stored = new Map<string, Set<string>>();
			for (const event of await events(context, { action: "artefact.stored" })) {
				const { scope, digest } = event.payload;
				if (typeof scope !== "string" || typeof digest !== "string") continue;
				const digests = stored.get(scope);
				if (digests === undefined) stored.set(scope, new Set([digest]));
				else digests.add(digest);
			}
			for (const [scope, digests] of stored) {
				for (const item of await manifests(context, scope)) if (digests.has(item.digest)) await context.features.create(HOLD, { scope, digest: item.digest, createdAt: item.created_at });
			}
			for (const record of await records<HoldData>(context, HOLD, ["retained", "expiring", "held", "approved"])) {
				const actions = record.state === "retained" ? ["expire"] : record.state === "expiring" ? ["restore"] : record.state === "held" ? ["lapse"] : ["restore", "reclaim"];
				await attempt(context, HOLD, record.key, actions);
			}
		},
	},
});

export const artefactModules: readonly FeatureModule[] = [hold];
